const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const DeviceKeySet = require('../models/DeviceKeySet')
const {
  incrementDeviceKeySetRevision,
  acquireDeviceKeySetFence
} = require('../utils/deviceKeySetRevision')

const uri = process.env.MONGODB_TEST_URI

test('device key-set revision and message fence serialize concurrent transactions', { skip: !uri }, async () => {
  const dbName = `fuask_keyset_race_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  const userId = new mongoose.Types.ObjectId()

  try {
    await DeviceKeySet.init()
    await DeviceKeySet.create({ userId, revision: 1, fence: 0 })

    const sendTransaction = async () => {
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          await acquireDeviceKeySetFence(userId, 1, session)
        })
        return 'sent'
      } catch (error) {
        if (error.code === 'DEVICE_KEY_SET_STALE') return 'stale'
        throw error
      } finally {
        await session.endSession()
      }
    }

    const registrationTransaction = async () => {
      const session = await mongoose.startSession()
      try {
        return await session.withTransaction(async () => (
          incrementDeviceKeySetRevision(userId, session)
        ))
      } finally {
        await session.endSession()
      }
    }

    const [sendResult, registrationResult] = await Promise.all([
      sendTransaction(),
      registrationTransaction()
    ])

    assert.equal(registrationResult, 2)
    assert.ok(['sent', 'stale'].includes(sendResult))
    const state = await DeviceKeySet.findOne({ userId }).lean()
    assert.equal(state.revision, 2)
    assert.ok(state.fence >= 1)
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})

test('concurrent first device registrations create exactly one key-set state and advance twice', { skip: !uri }, async () => {
  const dbName = `fuask_keyset_init_race_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  const userId = new mongoose.Types.ObjectId()

  try {
    await DeviceKeySet.init()
    const register = async () => {
      const session = await mongoose.startSession()
      try {
        return await session.withTransaction(async () => (
          incrementDeviceKeySetRevision(userId, session)
        ))
      } finally {
        await session.endSession()
      }
    }

    const results = await Promise.all([register(), register()])
    assert.deepEqual(results.sort((a, b) => a - b), [1, 2])
    assert.equal(await DeviceKeySet.countDocuments({ userId }), 1)
    const state = await DeviceKeySet.findOne({ userId }).lean()
    assert.equal(state.revision, 2)
    assert.equal(state.fence, 2)
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
