import { apiClient } from '../services/apiClient'
import { getServiceWorkerRegistration } from './serviceWorker'

declare global { interface Window { firebase?: any } }

let foregroundListenerAttached = false;



export type PushState = 'unsupported' | 'unavailable' | 'granted' | 'denied' | 'default'

// The device's own answer to "should an alert make a noise here". It lives on the
// server next to the subscription it describes, and in local storage only so the
// switch on the settings page can show the truth before the network answers.
const QUIET_KEY = 'radar.push.quiet'

export function quietStoredLocally(): boolean {
  try {
    const stored = localStorage.getItem(QUIET_KEY)
    return stored === null ? true : stored === '1'
  } catch {
    return false
  }
}

function rememberQuiet(quiet: boolean): void {
  try {
    localStorage.setItem(QUIET_KEY, quiet ? '1' : '0')
  } catch {
    // A private window that will not store a preference is not a reason to fail
    // the request that was actually made.
  }
}

/** The endpoint of this device's subscription, or null when it never subscribed. */
export async function pushEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null
  const registration = await getServiceWorkerRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  return subscription?.endpoint ?? null
}

async function postQuiet(endpoint: string, quiet: boolean): Promise<void> {
  await apiClient.post('/push/quiet', { endpoint, quiet })
}

/**
 * Tell this device to receive its alerts without a sound.
 *
 * The story still arrives; what is switched off is the beep and the vibration.
 * It is deliberately not an account setting - the phone on a desk at work and the
 * same phone on a bedside table want opposite things, and only one of them can be
 * configured from wherever the reader happens to be signed in.
 */
export async function setQuietAlerts(quiet: boolean): Promise<void> {
  if (window.firebase && Notification.permission === 'granted') {
    const registration = await getServiceWorkerRegistration()
    const messaging = window.firebase.messaging()
    const token = await messaging.getToken({
      vapidKey: 'BA0shOEWfeMiVDlK8AqAEnqzuqMGkjInbS0DSKzEp7kQFcaNNHxCFk1Kfr78EiGKRXhQGNUe8QrBB3k_HHTa8EY',
      serviceWorkerRegistration: registration || undefined,
    })
    if (token) {
      await apiClient.post('/fcm/quiet', { token, quiet })
      rememberQuiet(quiet)
      return
    }
  }
  const endpoint = await pushEndpoint()
  if (!endpoint) throw new Error('This device is not subscribed to alerts yet.')
  await postQuiet(endpoint, quiet)
  rememberQuiet(quiet)
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (!pushSupported()) return 'unsupported'
  return Notification.permission
}

/**
 * Subscribes this device to news notifications. Call it from a user gesture;
 * both the permission prompt and the install banner are ignored otherwise.
 */
export async function enablePushNotifications(): Promise<PushSubscription> {
  if (!pushSupported()) throw new Error('This browser does not support notifications.')
  const registration = await getServiceWorkerRegistration()
  if (!registration) throw new Error('The background service could not start.')
  await navigator.serviceWorker.ready
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notification permission was not granted.')
  if (!window.firebase) throw new Error('Firebase messaging SDK did not load. Refresh the page and try again.')
  if (!window.firebase.apps.length) window.firebase.initializeApp({
    apiKey: 'AIzaSyBI6-lIHmWvIofDW9XCQjg4BzLXu-gMwuM',
    authDomain: 'ijwi-ry--ukuri.firebaseapp.com',
    projectId: 'ijwi-ry--ukuri',
    storageBucket: 'ijwi-ry--ukuri.firebasestorage.app',
    messagingSenderId: '423361172120',
    appId: '1:423361172120:web:edd7350421f2dd3c88b6ed',
    measurementId: 'G-ZYZRQWS4NK',
  })
  const messaging = window.firebase.messaging()
  if (!foregroundListenerAttached) {
    messaging.onMessage(async (payload: any) => {
      const title = payload?.notification?.title || payload?.data?.title || 'RADAR'
      const body = payload?.notification?.body || payload?.data?.body || ''
      const worker = await navigator.serviceWorker.ready
      await worker.showNotification(title, {
        body,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        data: { url: payload?.data?.url || '/' },
        tag: payload?.data?.tag || 'radar-news',
        silent: payload?.data?.silent === 'true' || payload?.notification?.silent === true,
        renotify: false,
      })
    })
    foregroundListenerAttached = true
  }
  const token = await messaging.getToken({
    vapidKey: 'BA0shOEWfeMiVDlK8AqAEnqzuqMGkjInbS0DSKzEp7kQFcaNNHxCFk1Kfr78EiGKRXhQGNUe8QrBB3k_HHTa8EY',
    serviceWorkerRegistration: registration,
  })
  if (!token) throw new Error('Firebase did not issue a device token. Check the Firebase Web Push certificate and authorized domain.')
  rememberQuiet(true)
  await apiClient.post('/fcm/token', { token, quiet: true })
  return { endpoint: token } as unknown as PushSubscription
}

// A device that subscribed while signed out has no user attached, so it would
// miss the stories its owner follows. Re-posting the same endpoint on sign-in
// links it to the account.
export async function syncPushSubscription(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted' || !window.firebase) return
  try {
    if (!window.firebase.apps.length) window.firebase.initializeApp({
      apiKey: 'AIzaSyBI6-lIHmWvIofDW9XCQjg4BzLXu-gMwuM',
      authDomain: 'ijwi-ry--ukuri.firebaseapp.com',
      projectId: 'ijwi-ry--ukuri',
      storageBucket: 'ijwi-ry--ukuri.firebasestorage.app',
      messagingSenderId: '423361172120',
      appId: '1:423361172120:web:edd7350421f2dd3c88b6ed',
      measurementId: 'G-ZYZRQWS4NK',
    })
    const registration = await getServiceWorkerRegistration()
    const token = await window.firebase.messaging().getToken({
      vapidKey: 'BA0shOEWfeMiVDlK8AqAEnqzuqMGkjInbS0DSKzEp7kQFcaNNHxCFk1Kfr78EiGKRXhQGNUe8QrBB3k_HHTa8EY',
      serviceWorkerRegistration: registration || undefined,
    })
    if (token) await apiClient.post('/fcm/token', { token, quiet: quietStoredLocally() })
  } catch (error) { console.warn('Could not sync Firebase notification token:', error) }
}

export async function disablePushNotifications(): Promise<void> {
  const registration = await getServiceWorkerRegistration()
  if (window.firebase && Notification.permission === 'granted') {
    try {
      const messaging = window.firebase.messaging()
      const token = await messaging.getToken({
        vapidKey: 'BA0shOEWfeMiVDlK8AqAEnqzuqMGkjInbS0DSKzEp7kQFcaNNHxCFk1Kfr78EiGKRXhQGNUe8QrBB3k_HHTa8EY',
        serviceWorkerRegistration: registration || undefined,
      })
      if (token) await apiClient.post('/fcm/remove', { token }).catch(() => undefined)
      await messaging.deleteToken()
    } catch { /* A device without an FCM token is already unsubscribed. */ }
  }
  const subscription = await registration?.pushManager.getSubscription()
  if (subscription) {
    await apiClient.post('/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => undefined)
    await subscription.unsubscribe()
  }
}

export async function isSubscribedToPush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted' || !window.firebase) return false
  try {
    const registration = await getServiceWorkerRegistration()
    const messaging = window.firebase.messaging()
    const token = await messaging.getToken({
      vapidKey: 'BA0shOEWfeMiVDlK8AqAEnqzuqMGkjInbS0DSKzEp7kQFcaNNHxCFk1Kfr78EiGKRXhQGNUe8QrBB3k_HHTa8EY',
      serviceWorkerRegistration: registration || undefined,
    })
    return Boolean(token)
  } catch { return false }
}
