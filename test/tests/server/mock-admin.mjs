// Minimal firebase-admin stub for server tests.
const users = new Map([
  ['admin1', { uid: 'admin1', email: 'a@x.com', customClaims: { admin: true }, metadata: {} }],
  ['coach1', { uid: 'coach1', email: 'c@x.com', customClaims: {}, metadata: {} }],
  ['viewer1', { uid: 'viewer1', email: 'v@x.com', customClaims: {}, metadata: {} }],
  ['fakeadmin', { uid: 'fakeadmin', email: 'f@x.com', customClaims: {}, metadata: {} }],
]);
const docs = new Map([
  ['admin1', { role: 'admin' }], ['coach1', { role: 'coach' }], ['viewer1', { role: 'viewer' }], ['fakeadmin', { role: 'admin' }],
]);
globalThis.__calls = [];
const tokens = { 'tok-admin': 'admin1', 'tok-coach': 'coach1', 'tok-viewer': 'viewer1', 'tok-fakeadmin': 'fakeadmin' };
const auth = () => ({
  async verifyIdToken(t, checkRevoked) {
    globalThis.__calls.push(['verify', checkRevoked]);
    const uid = tokens[t]; if (!uid) throw new Error('bad token');
    return { uid, ...(users.get(uid).customClaims || {}) };
  },
  async listUsers() { return { users: [...users.values()], pageToken: undefined }; },
  async getUser(uid) { const u = users.get(uid); if (!u) { const e = new Error('There is no user record'); e.code = 'auth/user-not-found'; throw e; } return u; },
  async deleteUser(uid) { globalThis.__calls.push(['deleteUser', uid]); users.delete(uid); },
  async createUser({ email }) { const uid = 'new' + users.size; users.set(uid, { uid, email, customClaims: {} }); return { uid }; },
  async updateUser(uid, u) {
    if (globalThis.__failNextUpdate) { globalThis.__failNextUpdate = false; throw new Error('internal: projects/live-snaps/secret-detail'); }
    if (!users.has(uid)) { const e = new Error('There is no user record'); e.code = 'auth/user-not-found'; throw e; }
    globalThis.__calls.push(['updateUser', uid, u]);
  },
  async setCustomUserClaims(uid, c) { globalThis.__calls.push(['claims', uid, c]); users.get(uid).customClaims = c; },
  async revokeRefreshTokens(uid) { globalThis.__calls.push(['revoke', uid]); },
});
const docRef = (id) => ({
  async get() { return { exists: docs.has(id), data: () => docs.get(id) }; },
  async set(d) { globalThis.__calls.push(['docset', id, d]); docs.set(id, { ...(docs.get(id) || {}), ...d }); },
  async delete() { docs.delete(id); },
});
const firestore = () => ({
  collection() { return { doc: docRef, select() { return { async get() { return { docs: [...docs].map(([id, d]) => ({ id, data: () => d })) }; } }; } }; },
});
firestore.FieldValue = { serverTimestamp: () => 'TS' };
const admin = { apps: [], initializeApp() { admin.apps.push(1); }, auth, firestore };
export default admin;
