const mongoose = require('mongoose')
const { recordAudit } = require('./audit')

async function runAuditedMutation(operation) {
  if (typeof operation !== 'function') throw new TypeError('An operation callback is required')

  const session = await mongoose.startSession()
  try {
    let result
    await session.withTransaction(async () => {
      const outcome = await operation(session)
      if (!outcome || !outcome.audit) {
        throw new TypeError('Audited mutation must return an audit event')
      }
      await recordAudit(outcome.audit, { session })
      result = outcome.result
    })
    return result
  } finally {
    await session.endSession()
  }
}

module.exports = { runAuditedMutation }
