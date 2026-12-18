const mongoose = require('mongoose')
const User = require('../models/User')
const { recordAudit } = require('./audit')

function statusError(message, code, status) {
  const error = new Error(message)
  error.code = code
  error.status = status
  return error
}

async function updateStudentAccountStatus(input, dependencies = {}) {
  const UserModel = dependencies.User || User
  const audit = dependencies.recordAudit || recordAudit
  const startSession = dependencies.startSession || (() => mongoose.startSession())
  const session = await startSession()

  try {
    let result
    await session.withTransaction(async () => {
      const query = UserModel.findById(input.userId)
      const user = await (query && typeof query.session === 'function'
        ? query.session(session)
        : query)

      if (!user) throw statusError('User not found', 'USER_NOT_FOUND', 404)
      if (user.role !== 'student') {
        throw statusError(
          'Only student accounts can have their account status managed here',
          'STATUS_MANAGEMENT_STUDENT_ONLY',
          403
        )
      }

      if (typeof input.authorizeTarget === 'function' && !input.authorizeTarget(user)) {
        throw statusError(
          'You can only manage students in your own department',
          'STATUS_TARGET_OUT_OF_SCOPE',
          403
        )
      }

      const metadata = {
        accountStatus: input.accountStatus,
        deptCode: user.deptCode
      }
      await audit({
        actor: input.actorId,
        action: 'user.status.change.requested',
        targetType: 'User',
        targetId: user._id,
        metadata
      }, { session })

      if (user.accountStatus !== input.accountStatus) {
        user.accountStatus = input.accountStatus
        user.tokenVersion += 1
        await user.save({ session })
      }

      await audit({
        actor: input.actorId,
        action: 'user.status.updated',
        targetType: 'User',
        targetId: user._id,
        metadata
      }, { session })

      result = {
        id: user._id,
        displayName: user.displayName,
        accountStatus: user.accountStatus,
        tokenVersion: user.tokenVersion
      }
    })

    return result
  } finally {
    await session.endSession()
  }
}

module.exports = { updateStudentAccountStatus }
