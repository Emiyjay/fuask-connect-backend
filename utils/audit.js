const AuditLog = require('../models/AuditLog')

async function recordAudit(event, options = {}) {
  if (!event || !event.actor || !event.action || !event.targetType) {
    throw new TypeError('Audit event requires actor, action, and targetType')
  }

  try {
    const audit = new AuditLog(event)
    return await audit.save(options.session ? { session: options.session } : undefined)
  } catch (cause) {
    // Do not silently convert an audit persistence failure into success.
    const error = new Error('Required audit event could not be persisted')
    error.code = 'AUDIT_PERSISTENCE_FAILED'
    error.cause = cause
    throw error
  }
}

module.exports = { recordAudit }
