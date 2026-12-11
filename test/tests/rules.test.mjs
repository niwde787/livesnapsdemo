// Firestore rules tests for LiveSnaps Wave 0. Run inside `firebase emulators:exec`.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, collection, query, where, getDocs, serverTimestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-livesnaps',
  firestore: { rules: readFileSync(process.argv[2], 'utf8'), host: '127.0.0.1', port: 8080 },
});

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('PASS', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
}

// Seed: coach1 with a week and a play.
await env.withSecurityRulesDisabled(async ctx => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'users/coach1'), { role: 'coach', teamName: 'Eagles', email: 'c@x.com' });
  await setDoc(doc(db, 'users/coach1/weeks/WK1'), { ourScore: 7, players: [] });
  await setDoc(doc(db, 'users/coach1/weeks/WK1/plays/1'), { timestamp: 1 });
  await setDoc(doc(db, 'users/viewer1'), { role: 'viewer', email: 'v@x.com' });
  await setDoc(doc(db, 'users/norole'), { email: 'n@x.com', theme: 'dark' });
});

const coach = env.authenticatedContext('coach1').firestore();
const viewer = env.authenticatedContext('viewer1').firestore();
const newbie = env.authenticatedContext('newbie').firestore();
const norole = env.authenticatedContext('norole').firestore();
const anon = env.unauthenticatedContext().firestore();
const claimAdmin = env.authenticatedContext('admin1', { admin: true }).firestore();

// --- SEC-01: self-registration as admin
await t('new user cannot create own doc with role admin', () =>
  assertFails(setDoc(doc(newbie, 'users/newbie'), { role: 'admin', email: 'x', createdAt: serverTimestamp() }, { merge: true })));
await t('new user can create own doc as coach (app signup path)', () =>
  assertSucceeds(setDoc(doc(newbie, 'users/newbie'), { role: 'coach', email: 'x', createdAt: serverTimestamp() }, { merge: true })));
await t('new viewer signup works', async () => {
  const v2 = env.authenticatedContext('viewer2').firestore();
  await assertSucceeds(setDoc(doc(v2, 'users/viewer2'), { role: 'viewer', email: 'y', createdAt: serverTimestamp() }, { merge: true }));
});
await t('user without role can pick coach once (role selection screen)', () =>
  assertSucceeds(setDoc(doc(norole, 'users/norole'), { role: 'coach', email: 'n@x.com' }, { merge: true })));

await t('user without role cannot pick admin (role selection)', async () => {
  const nr2 = env.authenticatedContext('norole2').firestore();
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'users/norole2'), { email: 'z' }));
  await assertFails(setDoc(doc(nr2, 'users/norole2'), { role: 'admin' }, { merge: true }));
});

// --- SEC-02: self-promotion later
await t('coach cannot change own role to admin', () =>
  assertFails(updateDoc(doc(coach, 'users/coach1'), { role: 'admin' })));
await t('viewer cannot change own role to coach', () =>
  assertFails(updateDoc(doc(viewer, 'users/viewer1'), { role: 'coach' })));
await t('coach cannot delete own role field', async () => {
  const { deleteField } = await import('firebase/firestore');
  await assertFails(updateDoc(doc(coach, 'users/coach1'), { role: deleteField() }));
});
await t('setUserRoleInDb with the same role still works (merge, unchanged)', () =>
  assertSucceeds(setDoc(doc(coach, 'users/coach1'), { role: 'coach', email: 'c@x.com' }, { merge: true })));

// --- Normal coach writes keep working
await t('coach saves settings (theme, roster, formations)', () =>
  assertSucceeds(setDoc(doc(coach, 'users/coach1'), { theme: 'light', roster: [{ id: '1' }], formations: { offense: {} } }, { merge: true })));
await t('coach writes own week metadata', () =>
  assertSucceeds(setDoc(doc(coach, 'users/coach1/weeks/WK1'), { ourScore: 14 }, { merge: true })));
await t('coach writes and deletes own plays', async () => {
  await assertSucceeds(setDoc(doc(coach, 'users/coach1/weeks/WK1/plays/2'), { timestamp: 2 }));
  await assertSucceeds(deleteDoc(doc(coach, 'users/coach1/weeks/WK1/plays/2')));
});
await t('coach deletes own week (delete event)', async () => {
  await assertSucceeds(setDoc(doc(coach, 'users/coach1/weeks/WK9'), { x: 1 }));
  await assertSucceeds(deleteDoc(doc(coach, 'users/coach1/weeks/WK9')));
});

await t('demo data load/unload: batch writes and deletes of own weeks', async () => {
  const { writeBatch } = await import('firebase/firestore');
  const b = writeBatch(coach);
  b.set(doc(coach, 'users/coach1/weeks/DEMO1'), { playHistory: [{ timestamp: 5 }] });
  b.set(doc(coach, 'users/coach1'), { schedule: { weeks: ['DEMO1'] } }, { merge: true });
  await assertSucceeds(b.commit());
  const b2 = writeBatch(coach);
  b2.delete(doc(coach, 'users/coach1/weeks/DEMO1'));
  await assertSucceeds(b2.commit());
});
await t('coach runs the legacy playHistory migration on own week', async () => {
  const { writeBatch, deleteField } = await import('firebase/firestore');
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'users/coach1/weeks/OLD'), { playHistory: [{ timestamp: 7 }] }));
  const b = writeBatch(coach);
  b.set(doc(coach, 'users/coach1/weeks/OLD/plays/7'), { timestamp: 7 });
  b.update(doc(coach, 'users/coach1/weeks/OLD'), { playHistory: deleteField() });
  await assertSucceeds(b.commit());
});

// --- SEC-04: viewers cannot write coach data
await t('viewer cannot write coach week', () =>
  assertFails(setDoc(doc(viewer, 'users/coach1/weeks/WK1'), { players: [] }, { merge: true })));
await t('viewer cannot write coach plays', () =>
  assertFails(setDoc(doc(viewer, 'users/coach1/weeks/WK1/plays/99'), { timestamp: 99 })));
await t('viewer cannot write coach user doc (e.g. customIconSheet)', () =>
  assertFails(setDoc(doc(viewer, 'users/coach1'), { customIconSheet: '<svg/>' }, { merge: true })));
await t('viewer cannot create a doc for someone else', () =>
  assertFails(setDoc(doc(viewer, 'users/someoneelse'), { role: 'coach' })));
await t('nobody can delete a user doc from the client', () =>
  assertFails(deleteDoc(doc(coach, 'users/coach1'))));

// --- Gamecast reads keep working (SEC-03 deliberately unchanged)
await t('viewer team search query (role == coach) works', () =>
  assertSucceeds(getDocs(query(collection(viewer, 'users'), where('role', '==', 'coach')))));
await t('viewer reads coach week and plays', async () => {
  await assertSucceeds(getDoc(doc(viewer, 'users/coach1/weeks/WK1')));
  await assertSucceeds(getDocs(collection(viewer, 'users/coach1/weeks/WK1/plays')));
});
await t('admin (claim) can read all teams, weeks and plays (admin leaderboard)', async () => {
  await assertSucceeds(getDocs(collection(claimAdmin, 'users')));
  await assertSucceeds(getDocs(collection(claimAdmin, 'users/coach1/weeks')));
  await assertSucceeds(getDocs(collection(claimAdmin, 'users/coach1/weeks/WK1/plays')));
});
await t('signed-out users cannot read anything', () =>
  assertFails(getDoc(doc(anon, 'users/coach1'))));
await t('other collections are closed', () =>
  assertFails(setDoc(doc(coach, 'anything/else'), { a: 1 })));

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
