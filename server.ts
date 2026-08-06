import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import admin from 'firebase-admin';
import fs from 'fs';

let appInstance = null;

// Initialize Firebase Admin (Only if not already initialized and credentials exist or mock it)
try {
  // Try to initialize with default credentials (works on Cloud Run/Functions if service account is tied to it)
  // For dev environment, we use a mock if credentials don't exist.
  if (admin.apps.length === 0) {
       appInstance = admin.initializeApp();
  }
} catch (error) {
  console.log("Firebase Admin could not be initialized. Endpoints using it might fail without proper credentials");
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


async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  app.post('/api/log-error', (req, res) => {
    console.error('CLIENT ERROR LOGGED:', req.body);
    fs.appendFileSync('client-errors.log', JSON.stringify(req.body) + '\n');
    res.json({ status: 'ok' });
  });

  const authenticate = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(400).json({ error: "Missing or invalid authorization header." });
    }
    const idToken = authHeader.split('Bearer ')[1];
    try {
      if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
      const decodedToken = await admin.auth().verifyIdToken(idToken);
      (req as any).user = decodedToken;
      next();
    } catch (error) {
      console.error("Token verification failed:", error);
      res.status(400).json({ error: "Unauthorized access." });
    }
  };

  const requireAdmin = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const user = (req as any).user;
    try {
      if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
      const userDoc = await admin.firestore().collection('users').doc(user.uid).get();
      if (!userDoc.exists || userDoc.data()?.role !== 'admin') {
         return res.status(400).json({ error: "Admin privileges required." });
      }
      next();
    } catch (error) {
      res.status(400).json({ error: "Failed to verify admin status." });
    }
  };

  // Gemini Proxy Endpoint
  app.post("/api/gemini/generate", authenticate, async (req, res) => {
    try {
      const client = getAiClient();
      if (!client) {
         return res.status(400).json({ error: "Gemini API key is not configured on the server." });
      }
      
      const { model, contents, config } = req.body;
      
      const response = await client.models.generateContent({
        model: model || 'gemini-2.5-flash',
        contents,
        config
      });
      
      res.json(response);
    } catch (error: any) {
      console.error("Gemini proxy error:", error);
      res.status(400).json({ error: error.message || "An error occurred with the AI." });
    }
  });

  // Admin User Management Proxy Endpoints
  app.get("/api/admin/users", authenticate, requireAdmin, async (req, res) => {
    try {
        if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
        const listUsersResult = await admin.auth().listUsers(1000);
        // We also need role and created at from Firestore
        const userDocsResult = await admin.firestore().collection('users').get();
        const userDocs = new Map(userDocsResult.docs.map(doc => [doc.id, doc.data()]));

        const usersList = listUsersResult.users.map(u => {
             const docData = userDocs.get(u.uid);
             return {
                 id: u.uid,
                 email: u.email,
                 displayName: u.displayName,
                 role: docData?.role || 'viewer',
                 createdAt: docData?.createdAt?.toDate ? docData.createdAt.toDate().toLocaleString() : 'N/A'
             };
        });

        res.json({ users: usersList });
    } catch(err: any) {
        console.error(err);
        res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/admin/users/:uid", authenticate, requireAdmin, async (req, res) => {
    try {
        if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
        const uid = req.params.uid as string;
        await admin.auth().deleteUser(uid);
        await admin.firestore().collection('users').doc(uid).delete();
        res.json({ success: true });
    } catch(err: any) {
         console.error(err);
         res.status(400).json({ error: err.message });
    }
  });

  app.post("/api/admin/users", authenticate, requireAdmin, async (req, res) => {
     try {
         if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
         const { email, password, role } = req.body;
         const userRecord = await admin.auth().createUser({ email, password });
         await admin.firestore().collection('users').doc(userRecord.uid).set({
             email,
             role: role || 'viewer',
             createdAt: admin.firestore.FieldValue.serverTimestamp()
         });
         res.json({ success: true, uid: userRecord.uid });
     } catch(err: any) {
         console.error(err);
         res.status(400).json({ error: err.message });
     }
  });

  app.put("/api/admin/users/:uid", authenticate, requireAdmin, async (req, res) => {
     try {
         if (admin.apps.length === 0) throw new Error("Firebase Admin not configured.");
         const uid = req.params.uid as string;
         const { email, password, role } = req.body;
         const updates: any = {};
         if (email) updates.email = email;
         if (password) updates.password = password;
         
         if (Object.keys(updates).length > 0) {
            await admin.auth().updateUser(uid, updates);
         }
         
         if (role) {
            await admin.firestore().collection('users').doc(uid).update({ role });
         }
         res.json({ success: true });
     } catch(err: any) {
         console.error(err);
         res.status(400).json({ error: err.message });
     }
  });


  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // We only use `.cwd()` since this file's path changes in prod when bundled.
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
