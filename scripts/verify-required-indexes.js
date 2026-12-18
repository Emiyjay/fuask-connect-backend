require('dotenv').config()
const mongoose = require('mongoose')

const TimetableScheduleLock = require('../models/TimetableScheduleLock')
const ExamScheduleLock = require('../models/ExamScheduleLock')
const VenueExamLock = require('../models/VenueExamLock')
const RoleChangeJob = require('../models/RoleChangeJob')

const REQUIRED_INDEXES = [
  {
    model: TimetableScheduleLock,
    name: 'unique_timetable_schedule_lock',
    key: { deptCode: 1, level: 1, dayOfWeek: 1 },
    unique: true
  },
  {
    model: ExamScheduleLock,
    name: 'unique_exam_schedule_lock',
    key: { deptCode: 1, level: 1, examDay: 1 },
    unique: true
  },
  {
    model: VenueExamLock,
    name: 'unique_venue_exam_lock',
    key: { venueKey: 1, examDay: 1 },
    unique: true
  },
  {
    model: RoleChangeJob,
    name: 'activeUserId_1',
    key: { activeUserId: 1 },
    unique: true,
    sparse: true
  }
]

function sameKey(actual, expected) {
  const actualEntries = Object.entries(actual || {})
  const expectedEntries = Object.entries(expected)
  return actualEntries.length === expectedEntries.length &&
    expectedEntries.every(([field, direction], index) =>
      actualEntries[index]?.[0] === field && actualEntries[index]?.[1] === direction
    )
}

async function verifyIndexes() {
  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('MONGODB_URI is required')

  await mongoose.connect(uri)
  let failed = false

  for (const required of REQUIRED_INDEXES) {
    const indexes = await required.model.collection.listIndexes().toArray()
    const found = indexes.find(index =>
      index.name === required.name ||
      (sameKey(index.key, required.key) &&
        Boolean(index.unique) === Boolean(required.unique) &&
        Boolean(index.sparse) === Boolean(required.sparse))
    )

    if (!found || !sameKey(found.key, required.key) ||
        Boolean(found.unique) !== Boolean(required.unique) ||
        Boolean(found.sparse) !== Boolean(required.sparse)) {
      failed = true
      process.stderr.write(
        'MISSING OR INCORRECT INDEX: ' + required.model.collection.name +
        ' / ' + required.name + '\\n'
      )
      continue
    }

    process.stdout.write(
      'OK: ' + required.model.collection.name + ' / ' + found.name + '\\n'
    )
  }

  if (failed) {
    throw new Error('One or more required indexes are missing or incorrectly configured. No indexes were created or modified.')
  }

  process.stdout.write('All required indexes are present. No database changes were made.\\n')
}

verifyIndexes()
  .catch(error => {
    process.stderr.write(error.message + '\\n')
    process.exitCode = 1
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
  })
