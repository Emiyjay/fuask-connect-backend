const test = require('node:test')
const assert = require('node:assert/strict')

const auditModelPath = require.resolve('../models/AuditLog')
const auditUtilityPath = require.resolve('../utils/audit')

function loadAuditWithCreate(create) {
  require.cache[auditModelPath] = {
    id: auditModelPath,
    filename: auditModelPath,
    loaded: true,
    exports: { create }
  }
  delete require.cache[auditUtilityPath]
  return require('../utils/audit')
}

test('recordAudit resolves with the persisted audit document', async () => {
  const document = { _id: 'audit-1' }
  const event = { actor: 'user-1', action: 'user.status.updated', targetType: 'User' }
  const { recordAudit } = loadAuditWithCreate(async value => ({ ...value, ...document }))

  assert.deepEqual(await recordAudit(event), { ...event, ...document })
})

test('recordAudit rejects invalid event envelopes before persistence', async () => {
  let called = false
  const { recordAudit } = loadAuditWithCreate(async () => { called = true })

  await assert.rejects(recordAudit({ actor: 'user-1' }), /requires actor, action, and targetType/)
  assert.equal(called, false)
})

test('recordAudit surfaces persistence failure instead of silently succeeding', async () => {
  const databaseError = new Error('database unavailable')
  const { recordAudit } = loadAuditWithCreate(async () => { throw databaseError })

  await assert.rejects(
    recordAudit({ actor: 'user-1', action: 'user.status.updated', targetType: 'User' }),
    error => error.code === 'AUDIT_PERSISTENCE_FAILED' && error.cause === databaseError
  )
})
