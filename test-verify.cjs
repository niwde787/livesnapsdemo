const admin = require('firebase-admin');
try {
  admin.auth().verifyIdToken(undefined);
} catch (e) {
  console.log(e.toString());
}
