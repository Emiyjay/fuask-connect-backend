const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const RoleChangeJob = require('../models/RoleChangeJob')
const User = require('../models/User')
const { syncStaffGroups } = require('./groupSync')
const { replacePrimaryRole } = require('./roleAssignment')
const { recordAudit } = require('./audit')

const STALE_PROCESSING_MS = 5 * 60 * 1000

function sameRoleState(user, job) {
  const roles = Array.isArray(user.roles) ? user.roles : []
  return user.role === job.role &&
    roles.length === 1 &&
    roles[0] === job.role &&
    (user.deptCode || null) === (job.deptCode || null) &&
    (user.facultyCode || null) === (job.facultyCode || null) &&
    (user.department || null) === (job.department || null) &&
    (user.faculty || null) === (job.faculty || null)
}

function leaseLostError() {
  const error = new Error('Role-change job lease was lost to another worker')
  error.code = 'ROLE_CHANGE_JOB_LEASE_LOST'
  return error
}

async function assertLease(Job, jobId, leaseToken) {
  const owned = await Job.exists({
    _id: jobId,
    status: 'processing',
    leaseToken
  })
  if (!owned) throw leaseLostError()
}

async function executeRoleChangeJob(jobId, dependencies = {}) {
  if (!mongoose.isValidObjectId(jobId)) {
    const error = new Error('Invalid role-change job ID')
    error.code = 'INVALID_ROLE_CHANGE_JOB_ID'
    throw error
  }

  const Job = dependencies.RoleChangeJob || RoleChangeJob
  const UserModel = dependencies.User || User
  const syncGroups = dependencies.syncStaffGroups || syncStaffGroups
  const audit = dependencies.recordAudit || recordAudit
  const startSession = dependencies.startSession || (() => mongoose.startSession())
  const now = dependencies.now ? dependencies.now() : new Date()
  const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS)
  const leaseToken = (dependencies.createLeaseToken || randomUUID)()

  const job = await Job.findOneAndUpdate(
    {
      _id: jobId,
      $or: [
        { status: { $in: ['pending', 'failed'] } },
        { status: 'processing', lockedAt: { $lte: staleBefore } }
      ]
    },
    {
      $set: { status: 'processing', lockedAt: now, lastError: null, leaseToken },
      $inc: { attempts: 1 }
    },
    { new: true }
  )

  if (!job) {
    const error = new Error('Role-change job is unavailable, already completed, or currently being processed')
    error.code = 'ROLE_CHANGE_JOB_NOT_CLAIMABLE'
    throw error
  }

  let session
  let committedResult

  try {
    session = await startSession()
    await session.withTransaction(async () => {
      // This conditional write is the fencing point. A competing worker that
      // reclaims the lease must write the same job document and will conflict
      // with this transaction. If it already reclaimed, this update matches 0.
      const fence = await Job.updateOne(
        { _id: job._id, status: 'processing', leaseToken },
        { $set: { lockedAt: new Date() } },
        { session }
      )
      if (!fence.matchedCount) throw leaseLostError()

      const userQuery = UserModel.findById(job.userId)
      const user = await (userQuery && typeof userQuery.session === 'function'
        ? userQuery.session(session)
        : userQuery)
      if (!user) {
        const error = new Error('Target user no longer exists')
        error.code = 'ROLE_CHANGE_TARGET_MISSING'
        throw error
      }
      if (user.role === 'student') {
        const error = new Error('Student accounts cannot be promoted through this workflow')
        error.code = 'ROLE_CHANGE_TARGET_INVALID'
        throw error
      }

      const alreadyApplied = sameRoleState(user, job)
      user.deptCode = job.deptCode
      user.facultyCode = job.facultyCode
      user.department = job.department
      user.faculty = job.faculty
      replacePrimaryRole(user, job.role)
      if (!alreadyApplied) user.tokenVersion += 1

      await syncGroups(user, { session })
      await user.save({ session })

      await audit({
        actor: job.requestedBy,
        action: 'user.role.updated',
        targetType: 'User',
        targetId: user._id,
        metadata: {
          role: job.role,
          deptCode: job.deptCode,
          facultyCode: job.facultyCode,
          roleChangeJobId: String(job._id)
        }
      }, { session })

      const completedAt = new Date()
      const completion = await Job.updateOne(
        { _id: job._id, status: 'processing', leaseToken },
        {
          $set: {
            status: 'completed',
            completedAt,
            lockedAt: null,
            lastError: null
          },
          $unset: { activeUserId: 1, leaseToken: 1 }
        },
        { session }
      )
      if (!completion.matchedCount) throw leaseLostError()

      committedResult = { user, completedAt }
    })

    job.status = 'completed'
    job.activeUserId = undefined
    job.leaseToken = undefined
    job.completedAt = committedResult.completedAt
    job.lockedAt = null
    job.lastError = null
    return { job, user: committedResult.user }
  } catch (error) {
    // Transaction rollback leaves account, memberships and audit unchanged.
    // Only the worker still holding this exact lease may mark the job failed.
    await Job.updateOne(
      { _id: job._id, status: 'processing', leaseToken },
      {
        $set: {
          status: 'failed',
          lockedAt: null,
          lastError: String(error.message || 'Role-change processing failed').slice(0, 1000)
        },
        $unset: { leaseToken: 1 }
      }
    )
    throw error
  } finally {
    if (session) {
      try {
        await session.endSession()
      } catch (cleanupError) {
        console.error('Failed to close role-change MongoDB session', cleanupError)
      }
    }
  }
}

module.exports = { executeRoleChangeJob, sameRoleState, STALE_PROCESSING_MS, assertLease }
