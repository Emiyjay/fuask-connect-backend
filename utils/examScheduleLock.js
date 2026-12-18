const ExamScheduleLock = require('../models/ExamScheduleLock')

function examScheduleLockScope({ deptCode, level, examDay }) {
  if (typeof deptCode !== 'string' || !deptCode.trim() ||
      typeof level !== 'string' || !level.trim() ||
      !(examDay instanceof Date) || Number.isNaN(examDay.getTime())) {
    throw new TypeError('A valid department, level and exam date are required')
  }
  return { deptCode, level, examDay }
}

async function ensureExamScheduleLock(scope) {
  const normalized = examScheduleLockScope(scope)
  try {
    await ExamScheduleLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: true })
  } catch (error) {
    if (error.code !== 11000) throw error
    await ExamScheduleLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: false })
  }
}

async function acquireExamScheduleLock(session, scope) {
  const normalized = examScheduleLockScope(scope)
  const result = await ExamScheduleLock.updateOne(
    normalized,
    { $inc: { revision: 1 } },
    { session, upsert: false }
  )
  if (result.matchedCount !== 1) {
    const error = new Error('Exam schedule lock is unavailable; retry the operation')
    error.status = 503
    throw error
  }
}

module.exports = { examScheduleLockScope, ensureExamScheduleLock, acquireExamScheduleLock }
