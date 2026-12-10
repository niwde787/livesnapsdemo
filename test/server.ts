import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import admin from 'firebase-admin';
import { AI_OPERATIONS, AiOperation, AiOperationData, TEXT_OPERATIONS, GAME_INSIGHTS_SCHEMA, buildGameInsightsPrompt, buildQuarterInsightsPrompt, buildPlayerAnalysisPrompt } from './shared/aiOperations';

// ---------------------------------------------------------------------------
// Wave 0 security hardening (see livesnaps/relay in the Apps Dev project):
//  - Admin rights come ONLY from a Firebase Auth custom claim (`admin: true`)
//    set by the server or scripts/admin-claims.mjs. The `role` field in
//    users/{uid} is display/routing data and is never trusted for admin. (SEC-01/02)
//  - The Gemini proxy only allows the app's own models and config shapes,
//    limits prompt size, rate-limits per user, and returns `text`. (SEC-05, AI-01)
//  - The unauthenticated /api/log-error route was removed. (SEC-07)
//  - Auth failures return 401/403 instead of 400. (SEC-11, partial)
// ---------------------------------------------------------------------------

try {
  // Uses default credentials (Cloud Run service account, or GOOGLE_APPLICATION_CREDENTIALS locally).
  if (admin.apps.length === 0) {
    admin.initializeApp();
  }
} catch (error) {
  console.log("Firebase Admin could not be initialized. Endpoints using it will fail without proper credentials");
}

let aiClient: GoogleGenAI | null = null;
function getAiClient() {
  if (!aiClient) {
    if (process.env.GEMINI_API_KEY) {
      aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    } else {
      console.warn("No GEMINI_API_KEY found.");
    }
  }
  return aiClient;
}

// --- Gemini: named operations only (Wave 1 / SEC-05) ---------------------------
// The client sends { op, data }. The server validates `data` and builds the prompt and
// model settings itself (shared/aiOperations.ts), so the endpoint can't be used as a
// general-purpose AI by sending your own prompt.
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
const TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.1-flash-tts-preview';
const TTS_VOICE = 'Zephyr';

// Simple per-user, per-instance sliding-window rate limits.
const RATE_LIMITS = {
  text: { max: 60, windowMs: 10 * 60 * 1000 },  // coach AI summaries / analysis (per user)
  tts: { max: 150, windowMs: 10 * 60 * 1000 },  // Gamecast narration, one per play (per user)
};
// Ceiling across ALL users on this server instance, so throwaway accounts can't
// multiply the per-user limits. Pair with Cloud Run max-instances and a budget cap on the key.
const GLOBAL_LIMITS = {
  text: { max: 60, windowMs: 60 * 1000 },
  tts: { max: 600, windowMs: 60 * 1000 },
};
const rateBuckets = new Map<string, number[]>();
function isRateLimited(key: string, limit: { max: number; windowMs: number }) {
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter(t => now - t < limit.windowMs);
  if (hits.length >= limit.max) {
    rateBuckets.set(key, hits);
    return true;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return false;
}
// Keep the map from growing without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of rateBuckets) {
    if (hits.every(t => now - t > 15 * 60 * 1000)) rateBuckets.delete(key);
  }
}, 5 * 60 * 1000).unref();

class BadRequest extends Error {}

/** Build the Gemini request for a named operation from validated data. */
function buildAiRequest(op: AiOperation, rawData: unknown): { model: string; contents: any; config?: Record<string, unknown>; kind: 'text' | 'tts' } {
  const schema = AI_OPERATIONS[op];
  const parsed = schema.safeParse(rawData);
  if (!parsed.success) throw new BadRequest('Invalid data for this AI request.');
  switch (op) {
    case 'gameInsights':
      return {
        kind: 'text', model: TEXT_MODEL,
        contents: buildGameInsightsPrompt(parsed.data as AiOperationData<'gameInsights'>),
        config: { responseMimeType: 'application/json', responseSchema: GAME_INSIGHTS_SCHEMA },
      };
    case 'quarterInsights':
      return { kind: 'text', model: TEXT_MODEL, contents: buildQuarterInsightsPrompt(parsed.data as AiOperationData<'quarterInsights'>) };
    case 'playerAnalysis':
      return { kind: 'text', model: TEXT_MODEL, contents: buildPlayerAnalysisPrompt(parsed.data as AiOperationData<'playerAnalysis'>) };
    case 'narrate':
      return {
        kind: 'tts', model: TTS_MODEL,
        contents: [{ parts: [{ text: (parsed.data as AiOperationData<'narrate'>).text }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: TTS_VOICE } } },
        },
      };
  }
}

// Cache of users/{uid}.role lookups (5 min) for the Gemini text gate.
const roleCache = new Map<string, { role: string | undefined; at: number }>();
async function getDocRole(uid: string): Promise<string | undefined> {
  const hit = roleCache.get(uid);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.role;
  const snap = await admin.firestore().collection('users').doc(uid).get();
  const role = snap.exists ? snap.data()?.role : undefined;
  roleCache.set(uid, { role, at: Date.now() });
  return role;
}

// --- Admin input validation ----------------------------------------------------
const VALID_ROLES = new Set(['coach', 'viewer', 'admin']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function validateUserInput(body: any, { requireCredentials }: { requireCredentials: boolean }) {
  const { email, password, role } = body || {};
  if (requireCredentials || email !== undefined) {
    if (typeof email !== 'string' || !EMAIL_RE.test(email) || email.length > 254) throw new BadRequest('A valid email is required.');
  }
  if (requireCredentials || password !== undefined) {
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) throw new BadRequest('Password must be 6-128 characters.');
  }
  if (role !== undefined && (typeof role !== 'string' || !VALID_ROLES.has(role))) {
    throw new BadRequest('Role must be coach, viewer or admin.');
  }
  return { email, password, role } as { email?: string; password?: string; role?: string };
}

// Map Firebase Admin errors to safe client messages; log the details server-side. (SEC-11)
const ADMIN_ERROR_MAP: Record<string, [number, string]> = {
  'auth/user-not-found': [404, 'User not found.'],
  'auth/email-already-exists': [409, 'That email is already in use.'],
  'auth/invalid-email': [400, 'A valid email is required.'],
  'auth/invalid-password': [400, 'Password must be 6-128 characters.'],
};
function sendAdminError(res: express.Response, err: any, fallback: string) {
  if (err instanceof BadRequest) return res.status(400).json({ error: err.message });
  const mapped = ADMIN_ERROR_MAP[err?.code || err?.errorInfo?.code];
  if (mapped) return res.status(mapped[0]).json({ error: mapped[1] });
  console.error(err);
  return res.status(500).json({ error: fallback });
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '512kb' }));

  const authenticate = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: "Missing or invalid authorization header." });
    }
    const idToken = authHeader.slice('Bearer '.length);
    if (admin.apps.length === 0) {
      return res.status(503).json({ error: "Server sign-in checks are not configured." });
    }
    try {
      // checkRevoked: deleted/disabled/demoted users lose access immediately.
      const decodedToken = await admin.auth().verifyIdToken(idToken, true);
      (req as any).user = decodedToken;
      next();
    } catch (error) {
      console.error("Token verification failed:", error);
      res.status(401).json({ error: "Unauthorized." });
    }
  };

  // Admin = custom claim only. Never the Firestore `role` field (clients can write that doc).
  const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = (req as any).user;
    if (user?.admin === true) return next();
    return res.status(403).json({ error: "Admin privileges required." });
  };

  // Gemini endpoint: named operations only ({ op, data }); response is { text, candidates }.
  app.post("/api/gemini/generate", authenticate, async (req, res) => {
    const user = (req as any).user;
    try {
      const client = getAiClient();
      if (!client) {
        return res.status(503).json({ error: "AI is not configured on the server." });
      }

      const { op, data } = req.body || {};
      if (typeof op !== 'string' || !Object.prototype.hasOwnProperty.call(AI_OPERATIONS, op)) {
        return res.status(400).json({ error: "Unknown AI request." });
      }
      const request = buildAiRequest(op as AiOperation, data);

      if (TEXT_OPERATIONS.has(op as AiOperation) && user.admin !== true) {
        // Text analysis is a coach feature; viewers only use narration.
        // Admins pass through the claim above; never trust role === 'admin' from the doc.
        let role: string | undefined;
        try {
          role = await getDocRole(user.uid);
        } catch (err) {
          console.error('Role lookup failed:', err);
          return res.status(503).json({ error: "AI is temporarily unavailable. Please try again." }); // W1-R-11
        }
        if (role !== 'coach') {
          return res.status(403).json({ error: "AI analysis is available to coaches only." });
        }
      }

      if (isRateLimited(`${request.kind}:${user.uid}`, RATE_LIMITS[request.kind]) || isRateLimited(`global:${request.kind}`, GLOBAL_LIMITS[request.kind])) {
        return res.status(429).json({ error: "Too many AI requests. Please wait a few minutes and try again." });
      }

      const response = await client.models.generateContent({
        model: request.model,
        contents: request.contents,
        config: request.config as any,
      });

      // `text` is a getter on the SDK response and is dropped by JSON serialization,
      // so send it explicitly (AI-01). `candidates` carries the audio for narration.
      res.json({ text: response.text, candidates: response.candidates });
    } catch (error: any) {
      if (error instanceof BadRequest) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Gemini proxy error:", error);
      res.status(502).json({ error: "The AI service could not complete this request." });
    }
  });

  // Admin User Management Proxy Endpoints
  app.get("/api/admin/users", authenticate, requireAdmin, async (req, res) => {
    try {
      // Page through all Auth users (previously capped at 1000).
      const authUsers: admin.auth.UserRecord[] = [];
      let pageToken: string | undefined;
      do {
        const page = await admin.auth().listUsers(1000, pageToken);
        authUsers.push(...page.users);
        pageToken = page.pageToken;
      } while (pageToken);

      // Only the fields we need from Firestore (avoid pulling every roster).
      const userDocsResult = await admin.firestore().collection('users').select('role', 'createdAt').get();
      const userDocs = new Map(userDocsResult.docs.map(doc => [doc.id, doc.data()]));

      const usersList = authUsers.map(u => {
        const docData: any = userDocs.get(u.uid);
        const isAdmin = u.customClaims?.admin === true;
        const docRole = docData?.role || 'viewer';
        return {
          id: u.uid,
          email: u.email,
          displayName: u.displayName,
          // Admin is shown only for real (claim-backed) admins. A doc that says
          // "admin" without the claim is flagged so it can be reviewed.
          role: isAdmin ? 'admin' : (docRole === 'admin' ? 'unverified-admin' : docRole),
          createdAt: docData?.createdAt?.toDate ? docData.createdAt.toDate().toLocaleString() : 'N/A'
        };
      });

      res.json({ users: usersList });
    } catch (err: any) {
      sendAdminError(res, err, "Could not list users.");
    }
  });

  app.delete("/api/admin/users/:uid", authenticate, requireAdmin, async (req, res) => {
    try {
      const uid = req.params.uid as string;
      if (uid === (req as any).user.uid) {
        return res.status(400).json({ error: "You cannot delete your own account." });
      }
      await admin.auth().deleteUser(uid);
      await admin.firestore().collection('users').doc(uid).delete();
      roleCache.delete(uid);
      res.json({ success: true });
    } catch (err: any) {
      sendAdminError(res, err, "Could not delete user.");
    }
  });

  app.post("/api/admin/users", authenticate, requireAdmin, async (req, res) => {
    try {
      const { email, password, role } = validateUserInput(req.body, { requireCredentials: true });
      const finalRole = role || 'viewer';
      const userRecord = await admin.auth().createUser({ email, password });
      if (finalRole === 'admin') {
        await admin.auth().setCustomUserClaims(userRecord.uid, { admin: true });
      }
      await admin.firestore().collection('users').doc(userRecord.uid).set({
        email,
        role: finalRole,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      res.json({ success: true, uid: userRecord.uid });
    } catch (err: any) {
      sendAdminError(res, err, "Could not create user.");
    }
  });

  app.put("/api/admin/users/:uid", authenticate, requireAdmin, async (req, res) => {
    try {
      const uid = req.params.uid as string;
      const { email, password, role } = validateUserInput(req.body, { requireCredentials: false });

      if (uid === (req as any).user.uid && role !== undefined && role !== 'admin') {
        return res.status(400).json({ error: "You cannot remove your own admin role." });
      }

      const updates: { email?: string; password?: string } = {};
      if (email) updates.email = email;
      if (password) updates.password = password;
      if (Object.keys(updates).length > 0) {
        await admin.auth().updateUser(uid, updates);
      }

      if (role) {
        const existing = await admin.auth().getUser(uid);
        const wasAdmin = existing.customClaims?.admin === true;
        const claims = { ...(existing.customClaims || {}) } as Record<string, unknown>;
        if (role === 'admin') claims.admin = true; else delete claims.admin;
        await admin.auth().setCustomUserClaims(uid, claims);
        if (wasAdmin && role !== 'admin') {
          // Cut off an existing admin session immediately.
          await admin.auth().revokeRefreshTokens(uid);
        }
      }

      const docUpdates: Record<string, unknown> = {};
      if (role) docUpdates.role = role;
      if (email) docUpdates.email = email;
      if (Object.keys(docUpdates).length > 0) {
        await admin.firestore().collection('users').doc(uid).set(docUpdates, { merge: true });
        roleCache.delete(uid);
      }
      res.json({ success: true });
    } catch (err: any) {
      sendAdminError(res, err, "Could not update user.");
    }
  });


  // Dev middleware only when running the TypeScript source (`npm run dev`). The built bundle
  // always serves the production build, even if NODE_ENV was not set. SEC-10
  const runningFromSource = /server\.ts$/.test(process.argv[1] || '');
  const isDev = process.env.NODE_ENV !== "production" && runningFromSource;
  if (isDev) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // We only use `.cwd()` since this file's path changes in prod when bundled.
    const distPath = path.join(process.cwd(), "dist");
    // The server bundle is built to build/, outside the public folder (W3-R-02). As a second
    // line of defence, never serve server bundles or source maps from dist. SEC-10
    app.use((req, res, next) => {
      if (/^\/server\.c?js(\.map)?$/i.test(req.path) || /\.map$/i.test(req.path)) return res.status(404).end();
      next();
    });
    app.use(express.static(distPath));
    // A missing build file must be a 404, not the app page: an old tab after a deploy then fails
    // cleanly (the window shows "couldn't open") instead of running HTML as JavaScript. W3-R-01
    app.use('/assets', (req, res) => { res.status(404).end(); });
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
