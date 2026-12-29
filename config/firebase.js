const { initializeApp, cert } = require('firebase-admin/app')
const { getMessaging } = require('firebase-admin/messaging')

let initialized = false
let messaging = null

// Firebase Admin credentials are supplied only through the server environment.
// Do not fall back to a credential file in the repository or application bundle.
const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT

if (rawServiceAccount) {
  try {
    const serviceAccount = JSON.parse(rawServiceAccount)
    if (!serviceAccount || typeof serviceAccount !== 'object' || !serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
      throw new Error('Invalid Firebase service-account configuration')
    }

    const app = initializeApp({ credential: cert(serviceAccount) })
    messaging = getMessaging(app)
    initialized = true
    console.info('Firebase Admin initialized')
  } catch (error) {
    // Do not print the raw parser/SDK error: it may contain credential material.
    console.error('Firebase Admin initialization failed', {
      errorName: error?.name || 'Error'
    })
  }
} else {
  console.info('Firebase Admin credentials are not configured; push delivery is disabled')
}

module.exports = { messaging, initialized }
