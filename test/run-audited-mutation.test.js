const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const auditPath = require.resolve('../utils/audit')
const helperPath = require.resolve('../utils/runAuditedMutation')

function loadHelper(recordAudit) {
  delete require.cache[helperPath]
  require.cache[auditPath] = {
    id: auditPath,
    filename: auditPath,
    loaded: true,
    exports: { recordAudit }
  }
  return require('../utils/runAuditedMutation')
}

test('runAuditedMutation binds the operation and audit event to one session', async () => {
  const originalStartSession = mongoose.startSession
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => { session.ended = true },
    ended: false
  }
  mongoose.startSession = async () => session
  const auditCalls = []

  try {
    const { runAuditedMutation } = loadHelper(async (event, options) => {
      auditCalls.push({ event, options })
    })
    const result = await runAuditedMutation(async suppliedSession => ({
      result: 'saved',
      audit: { actor: 'actor-id', action: 'timetable.class.created', targetType: 'Timetable' , targetId: 'record-id' }
    }))

    assert.equal(result, 'saved')
    assert.equal(auditCalls.length, 1)
    assert.equal(auditCalls[0].options.session, session)
    assert.equal(auditCalls[0].event.action, 'timetable.class.created')
    assert.equal(session.ended, true)
  } finally {
    mongoose.startSession = originalStartSession
    delete require.cache[helperPath]
    delete require.cache[auditPath]
  }
})

test('runAuditedMutation propagates audit persistence failure and closes the session', async () => {
  const originalStartSession = mongoose.startSession
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => { session.ended = true },
    ended: false
  }
  mongoose.startSession = async () => session

  try {
    const { runAuditedMutation } = loadHelper(async () => {
      const error = new Error('audit unavailable')
      error.code = 'AUDIT_PERSISTENCE_FAILED'
      throw error
    })
    await assert.rejects(
      runAuditedMutation(async () => ({
        result: 'must-not-be-returned',
        audit: { actor: 'actor-id', action: 'timetable.class.deleted', targetType: 'Timetable', targetId: 'record-id' }
      })),
      error => error.code === 'AUDIT_PERSISTENCE_FAILED'
    )
    assert.equal(session.ended, true)
  } finally {
    mongoose.startSession = originalStartSession
    delete require.cache[helperPath]
    delete require.cache[auditPath]
  }
})

test('runAuditedMutation rejects an operation without an audit event', async () => {
  const originalStartSession = mongoose.startSession
  const session = {
    withTransaction: async callback => callback(),
    endSession: async () => { session.ended = true }
  }
  mongoose.startSession = async () => session

  try {
    const { runAuditedMutation } = loadHelper(async () => {})
    await assert.rejects(runAuditedMutation(async () => ({ result: true })), /must return an audit event/)
  } finally {
    mongoose.startSession = originalStartSession
    delete require.cache[helperPath]
    delete require.cache[auditPath]
  }
})
