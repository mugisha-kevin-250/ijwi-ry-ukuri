const FcmToken = require('../models/FcmToken');
const { getMessaging } = require('./firebaseAdmin');

function configured() {
  try {
    const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || 'null');
    return Boolean(account && account.project_id === 'ijwi-ry--ukuri' && account.client_email && account.private_key);
  } catch { return false; }
}

async function sendToAll(payload) {
  const messaging = getMessaging();
  if (!messaging) return { sent: 0, failed: 0, expired: 0, total: 0, skipped: true, provider: 'fcm' };
  const devices = await FcmToken.find().lean();
  if (!devices.length) return { sent: 0, failed: 0, expired: 0, total: 0, provider: 'fcm' };

  let sent = 0;
  let failed = 0;
  let expired = 0;
  // FCM sends one notification configuration to an entire multicast batch.
  // Split devices by their own quiet preference so one quiet phone never
  // accidentally makes every other phone in the same batch silent (or vice versa).
  const groups = [
    { quiet: true, devices: devices.filter((device) => device.quiet === true) },
    { quiet: false, devices: devices.filter((device) => device.quiet !== true) },
  ];
  for (const group of groups) {
    for (let offset = 0; offset < group.devices.length; offset += 500) {
      const batch = group.devices.slice(offset, offset + 500);
      const response = await messaging.sendEachForMulticast({
        tokens: batch.map((device) => device.token),
        notification: {
          title: String(payload.title || 'RADAR').slice(0, 120),
          body: String(payload.body || '').slice(0, 400),
        },
        data: {
          url: String(payload.url || '/'),
          tag: String(payload.tag || 'radar-news'),
          silent: String(group.quiet || payload.silent === true),
        },
        android: {
          priority: 'high',
          notification: {
            channelId: group.quiet || payload.silent === true ? 'radar-news-silent' : 'radar-news',
            tag: String(payload.tag || 'radar-news'),
            ...(group.quiet || payload.silent === true ? {} : { sound: 'default' }),
          },
        },
        webpush: {
          headers: { Urgency: 'high', TTL: '43200' },
          notification: {
            icon: 'https://www.radartimes.2bd.net/icons/icon-192x192.png',
            badge: 'https://www.radartimes.2bd.net/icons/icon-192x192.png',
            tag: String(payload.tag || 'radar-news'),
            requireInteraction: payload.requireInteraction === true,
            silent: group.quiet || payload.silent === true,
          },
          fcmOptions: { link: new URL(String(payload.url || '/'), 'https://www.radartimes.2bd.net').toString() },
        },
      });
      response.responses.forEach((result, index) => {
        if (result.success) sent += 1;
        else {
          failed += 1;
          const code = result.error && result.error.code;
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
            expired += 1;
            FcmToken.deleteOne({ _id: batch[index]._id }).catch(() => undefined);
          }
        }
      });
    }
  }
  return { sent, failed, expired, total: devices.length, provider: 'fcm' };
}

module.exports = { configured, sendToAll };
