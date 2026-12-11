#!/usr/bin/env node
// Manage LiveSnaps admin access (Firebase Auth custom claim `admin: true`).
//
// Needs Admin SDK credentials for the live-snaps project, e.g.:
//   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
//
// Usage:
//   node scripts/admin-claims.mjs list            # audit: docs with role 'admin' vs real claims
//   node scripts/admin-claims.mjs grant <email>   # make an existing account an admin
//   node scripts/admin-claims.mjs revoke <email>  # remove admin and sign them out everywhere
//
// Run `grant` once for your real admin account(s) right after deploying Wave 0;
// until then the Admin Portal shows "Admin access not activated".

import admin from 'firebase-admin';

admin.initializeApp();
const auth = admin.auth();
const db = admin.firestore();

const [, , command, email] = process.argv;

async function list() {
  const claimAdmins = new Map();
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const u of page.users) {
      if (u.customClaims?.admin === true) claimAdmins.set(u.uid, u.email);
    }
    pageToken = page.pageToken;
  } while (pageToken);

  const docAdmins = await db.collection('users').where('role', '==', 'admin').get();
  console.log('\nAccounts with the admin claim (real admins):');
  if (claimAdmins.size === 0) console.log('  (none)');
  for (const [uid, mail] of claimAdmins) console.log(`  ${mail}  ${uid}`);

  console.log("\nUser docs with role 'admin' but NO admin claim (review these; could be self-registered):");
  let suspicious = 0;
  for (const doc of docAdmins.docs) {
    if (!claimAdmins.has(doc.id)) {
      suspicious++;
      let created = 'unknown';
      try {
        const u = await auth.getUser(doc.id);
        created = u.metadata.creationTime;
        console.log(`  ${u.email}  ${doc.id}  created ${created}`);
      } catch {
        console.log(`  (no auth account)  ${doc.id}`);
      }
    }
  }
  if (suspicious === 0) console.log('  (none)');
  console.log('');
}

async function setAdmin(targetEmail, makeAdmin) {
  if (!targetEmail) throw new Error('Email is required.');
  const user = await auth.getUserByEmail(targetEmail);
  const claims = { ...(user.customClaims || {}) };
  if (makeAdmin) claims.admin = true; else delete claims.admin;
  await auth.setCustomUserClaims(user.uid, claims);
  await db.collection('users').doc(user.uid).set(
    { role: makeAdmin ? 'admin' : 'viewer', email: user.email },
    { merge: true }
  );
  if (!makeAdmin) await auth.revokeRefreshTokens(user.uid);
  console.log(`${makeAdmin ? 'Granted' : 'Revoked'} admin for ${user.email} (${user.uid}).`);
  if (makeAdmin) console.log('They must sign out and back in (or reload) to pick up the new access.');
}

try {
  if (command === 'list') await list();
  else if (command === 'grant') await setAdmin(email, true);
  else if (command === 'revoke') await setAdmin(email, false);
  else {
    console.log('Usage: node scripts/admin-claims.mjs list | grant <email> | revoke <email>');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err.message || err);
  process.exitCode = 1;
}
