const { initializeApp, cert } = require('firebase-admin/app')
const { getMessaging } = require('firebase-admin/messaging')

let initialized = false
let messaging = null

const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT

if (!serviceAccountJson) {
  console.warn('Firebase Admin is not configured; push notifications are disabled.')
} else {
  try {
    const serviceAccount = JSON.parse(serviceAccountJson)
    const app = initializeApp({ credential: cert(serviceAccount) })
    messaging = getMessaging(app)
    initialized = true
    console.info('Firebase Admin initialized; push notifications are active.')
  } catch {
    // Do not log credential material or provider error details.
    console.error('Firebase Admin initialization failed; check server-side configuration.')
  }
}

module.exports = { messaging, initialized }
