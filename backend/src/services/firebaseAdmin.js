const admin = require('firebase-admin');

function getMessaging() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return null;
  if (!admin.apps.length) {
    let serviceAccount;
    try {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } catch (error) {
      console.error('[fcm] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON');
      return null;
    }
    if (serviceAccount.project_id !== 'ijwi-ry--ukuri') {
      console.error('[fcm] Firebase service account project does not match RADAR');
      return null;
    }
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  }
  return admin.messaging();
}

module.exports = { getMessaging };
