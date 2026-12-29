const { messaging, initialized } = require('../config/firebase')

async function sendPushNotification(fcmToken, title, body, data = {}) {
  if (!initialized || !fcmToken) return null
  try {
    return await messaging.send({ token: fcmToken, notification: { title, body }, data })
  } catch (error) {
    console.error('Push notification failed:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    return null
  }
}

async function sendPushToMany(fcmTokens, title, body, data = {}) {
  const validTokens = [...new Set(fcmTokens.filter(Boolean))]
  if (!initialized || validTokens.length === 0) return null
  try {
    return await messaging.sendEachForMulticast({ tokens: validTokens, notification: { title, body }, data })
  } catch (error) {
    console.error('Bulk push notification failed:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    return null
  }
}

module.exports = { sendPushNotification, sendPushToMany }
