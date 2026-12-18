const mongoose = require('mongoose')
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
  const now = dependencies.now ? dependencies.now() : new Date()
  const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS)

  const job = await Job.findOneAndUpdate(
    {
      _id: jobId,
      $or: [
        { status: { $in: ['pending', 'failed'] } },
        { status: 'processing', lockedAt: { $lte: staleBefore } }
      ]
    },
    {
      $set: { status: 'processing', lockedAt: now, lastError: null },
      $inc: { attempts: 1 }
    },
    { new: true }
  )

  if (!job) {
    const error = new Error('Role-change job is unavailable, already completed, or currently being processed')
    error.code = 'ROLE_CHANGE_JOB_NOT_CLAIMABLE'
    throw error
  }

  try {
    const user = await UserModel.findById(job.userId)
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

    await syncGroups(user)
    await user.save()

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
    })

    job.status = 'completed'
    job.activeUserId = undefined
    job.completedAt = new Date()
    job.lockedAt = null
    job.lastError = null
    await job.save()
    return { job, user }
  } catch (error) {
    job.status = 'failed'
    job.lockedAt = null
    job.lastError = String(error.message || 'Role-change processing failed').slice(0, 1000)
    await job.save()
    throw error
  }
}

module.exports = { executeRoleChangeJob, sameRoleState, STALE_PROCESSING_MS }
