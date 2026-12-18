const DeviceKeySet = require('../models/DeviceKeySet')

async function incrementDeviceKeySetRevision(userId, session) {
  if (!userId || !session) {
    throw new TypeError('userId and an active MongoDB session are required')
  }

  await DeviceKeySet.updateOne(
    { userId },
    { $setOnInsert: { revision: 0, fence: 0 } },
    { upsert: true, session }
  )

  const result = await DeviceKeySet.updateOne(
    { userId },
    { $inc: { revision: 1, fence: 1 } },
    { session }
  )

  if (result.modifiedCount !== 1) {
    throw new Error('Device key-set revision could not be advanced')
  }

  const state = await DeviceKeySet.findOne({ userId }).session(session).lean()
  if (!state) throw new Error('Device key-set state disappeared during update')
  return state.revision
}

module.exports = { incrementDeviceKeySetRevision }
