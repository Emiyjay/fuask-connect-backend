require('dotenv').config()
const mongoose = require('mongoose')

const TimetableScheduleLock = require('../models/TimetableScheduleLock')
const ExamScheduleLock = require('../models/ExamScheduleLock')
const VenueExamLock = require('../models/VenueExamLock')
const RoleChangeJob = require('../models/RoleChangeJob')

const checks = [
  {
    label: 'timetable schedule lock',
    model: TimetableScheduleLock,
    fields: ['deptCode', 'level', 'dayOfWeek']
  },
  {
    label: 'exam schedule lock',
    model: ExamScheduleLock,
    fields: ['deptCode', 'level', 'examDay']
  },
  {
    label: 'venue exam lock',
    model: VenueExamLock,
    fields: ['venueKey', 'examDay']
  },
  {
    label: 'active role-change job',
    model: RoleChangeJob,
    fields: ['activeUserId']
  }
]

async function countDuplicateGroups(collection, fields) {
  const pipeline = [
    { $match: Object.fromEntries(fields.map(field => [field, { $exists: true }])) },
    {
      $group: {
        _id: Object.fromEntries(fields.map(field => [field, '$' + field])),
        documentCount: { $sum: 1 }
      }
    },
    { $match: { documentCount: { $gt: 1 } } },
    {
      $group: {
        _id: null,
        duplicateGroups: { $sum: 1 },
        affectedDocuments: { $sum: '$documentCount' }
      }
    }
  ]

  const [result] = await collection.aggregate(pipeline, { allowDiskUse: true }).toArray()
  return result || { duplicateGroups: 0, affectedDocuments: 0 }
}

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required. No database was contacted.')
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false
  })

  let hasDuplicates = false
  for (const check of checks) {
    let result
    try {
      result = await countDuplicateGroups(check.model.collection, check.fields)
    } catch (error) {
      if (error.codeName === 'NamespaceNotFound' || error.code === 26) {
        result = { duplicateGroups: 0, affectedDocuments: 0 }
      } else {
        throw error
      }
    }

    const status = result.duplicateGroups === 0 ? 'CLEAR' : 'DUPLICATES FOUND'
    console.log(
      '[' + status + '] ' + check.label +
      ': ' + result.duplicateGroups + ' duplicate key groups; ' +
      result.affectedDocuments + ' affected documents'
    )
    if (result.duplicateGroups > 0) hasDuplicates = true
  }

  if (hasDuplicates) {
    console.error('Resolve duplicate key groups before creating or relying on unique indexes.')
    process.exitCode = 1
  } else {
    console.log('Preflight complete. No duplicate key groups found. No database changes were made.')
  }
}

main()
  .catch(error => {
    console.error('Critical index preflight failed:', error.message)
    process.exitCode = 1
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect()
  })
