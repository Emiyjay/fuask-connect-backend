require('dotenv').config()
const mongoose = require('mongoose')

const TimetableScheduleLock = require('../models/TimetableScheduleLock')
const ExamScheduleLock = require('../models/ExamScheduleLock')
const VenueExamLock = require('../models/VenueExamLock')
const RoleChangeJob = require('../models/RoleChangeJob')
const DeviceKey = require('../models/DeviceKey')
const DeviceKeySet = require('../models/DeviceKeySet')
const { verifyIndexDefinitions } = require('../utils/indexVerification')

const criticalIndexes = [
  {
    collection: TimetableScheduleLock.collection.collectionName,
    name: 'unique_timetable_schedule_lock',
    key: { deptCode: 1, level: 1, dayOfWeek: 1 },
    unique: true
  },
  {
    collection: ExamScheduleLock.collection.collectionName,
    name: 'unique_exam_schedule_lock',
    key: { deptCode: 1, level: 1, examDay: 1 },
    unique: true
  },
  {
    collection: VenueExamLock.collection.collectionName,
    name: 'unique_venue_exam_lock',
    key: { venueKey: 1, examDay: 1 },
    unique: true
  },
  {
    collection: RoleChangeJob.collection.collectionName,
    name: 'activeUserId_1',
    key: { activeUserId: 1 },
    unique: true,
    sparse: true
  },
  {
    collection: DeviceKey.collection.collectionName,
    name: 'unique_user_device_key',
    key: { userId: 1, deviceId: 1 },
    unique: true
  },
  {
    collection: DeviceKeySet.collection.collectionName,
    name: 'unique_device_key_set_user',
    key: { userId: 1 },
    unique: true
  }
]

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required. No database was contacted.')
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false
  })

  let failed = false
  for (const collectionName of [...new Set(criticalIndexes.map(item => item.collection))]) {
    const expected = criticalIndexes.filter(item => item.collection === collectionName)
    let actual = []
    try {
      actual = await mongoose.connection.db.collection(collectionName).listIndexes().toArray()
    } catch (error) {
      if (error.codeName !== 'NamespaceNotFound' && error.code !== 26) throw error
    }
    const results = verifyIndexDefinitions(actual, expected)
    for (const result of results) {
      const status = result.ok ? 'PASS' : 'MISSING'
      console.log(`[${status}] ${result.collection} :: ${result.name}`)
      if (!result.ok) failed = true
    }
  }

  if (failed) {
    console.error('One or more required indexes are missing or have incompatible options.')
    process.exitCode = 1
  } else {
    console.log('All critical indexes are present with the expected key and uniqueness options.')
  }
}

main()
  .catch(error => {
    console.error('Critical index verification failed:', error.message)
    process.exitCode = 1
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
  })
