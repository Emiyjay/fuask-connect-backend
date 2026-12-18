const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const User = require('../models/User')
const Business = require('../models/Business')
const Timetable = require('../models/Timetable')
const Announcement = require('../models/Announcement')
const { protect, hasRole } = require('../middleware/auth')
const { recordAudit } = require('../utils/audit')
const { getDepartmentByCode, getFacultyByCode } = require('../utils/validateMatric')
const RoleChangeJob = require('../models/RoleChangeJob')
const { executeRoleChangeJob } = require('../utils/roleChangeJobs')


function canManageStatus(req, res, next) {
  if (!hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin')) {
    return res.status(403).json({ success: false, error: 'Not authorized to perform this action' })
  }
  next()
}

function onlySuperAdmin(req, res, next) {
  if (!hasRole(req.user, 'super_admin')) {
    return res.status(403).json({ success: false, error: 'Only super_admin can promote roles' })
  }
  next()
}

router.get('/audit', protect, async (req, res) => {
  try {
    if (!['hod', 'dpr', 'dean'].some(role => hasRole(req.user, role)) && !hasRole(req.user, 'super_admin')) {
      return res.status(403).json({ success: false, error: 'Not authorized to view audit logs' })
    }
    const AuditLog = require('../models/AuditLog')
    const isGlobalAdmin = hasRole(req.user, 'super_admin') || hasRole(req.user, 'dpr') || hasRole(req.user, 'dean')
    const filter = hasRole(req.user, 'hod') && !isGlobalAdmin ? { 'metadata.deptCode': req.user.deptCode } : {}
    const logs = await AuditLog.find(filter)
      .populate('actor', 'displayName role department')
      .sort({ createdAt: -1 })
      .limit(100)
    res.json({ success: true, data: logs })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load audit logs' })
  }
})

router.get('/overview', protect, async (req, res) => {
  try {
    if (!['hod', 'dpr', 'dean'].some(role => hasRole(req.user, role)) && !hasRole(req.user, 'super_admin')) {
      return res.status(403).json({ success: false, error: 'Not authorized to view administrative statistics' })
    }

    const isGlobalAdmin = hasRole(req.user, 'super_admin') || hasRole(req.user, 'dpr') || hasRole(req.user, 'dean')
    const base = hasRole(req.user, 'hod') && !isGlobalAdmin ? { deptCode: req.user.deptCode } : {}
    const [users, activeUsers, businesses, pendingBusinesses, timetableEntries, announcements] = await Promise.all([
      User.countDocuments({ ...base }),
      User.countDocuments({ ...base, accountStatus: 'active' }),
      Business.countDocuments(),
      Business.countDocuments({ status: 'pending' }),
      Timetable.countDocuments(base),
      Announcement.countDocuments(hasRole(req.user, 'hod') && !isGlobalAdmin ? { deptCode: req.user.deptCode } : {})
    ])

    res.json({
      success: true,
      data: {
        users,
        activeUsers,
        businesses,
        pendingBusinesses,
        timetableEntries,
        announcements
      }
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load administrative overview' })
  }
})

router.get('/role-changes', protect, onlySuperAdmin, async (req, res) => {
  try {
    const jobs = await RoleChangeJob.find({ status: { $in: ['pending', 'processing', 'failed'] } })
      .populate('userId', 'displayName email role deptCode facultyCode')
      .populate('requestedBy', 'displayName email')
      .sort({ createdAt: 1 })
      .limit(100)
    res.json({ success: true, data: jobs })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load role-change recovery queue' })
  }
})

router.patch('/role-changes/:jobId/retry', protect, onlySuperAdmin, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.jobId)) {
      return res.status(400).json({ success: false, error: 'Invalid role-change job ID' })
    }

    await recordAudit({
      actor: req.user._id,
      action: 'user.role.change.retry.requested',
      targetType: 'RoleChangeJob',
      targetId: req.params.jobId
    })

    const result = await executeRoleChangeJob(req.params.jobId)
    return res.json({
      success: true,
      message: 'Role change reconciled successfully',
      data: {
        jobId: result.job._id,
        userId: result.user._id,
        role: result.user.role,
        status: result.job.status
      }
    })
  } catch (error) {
    console.error(error)
    return res.status(503).json({
      success: false,
      error: 'Role-change recovery did not complete. Inspect the recovery queue before retrying.',
      code: error.code || 'ROLE_CHANGE_RECOVERY_FAILED'
    })
  }
})

router.patch('/users/:id/status', protect, canManageStatus, async (req, res) => {
  try {
    const { accountStatus } = req.body
    const allowedStatuses = ['active', 'withdrawn', 'expelled', 'suspended']

    if (!allowedStatuses.includes(accountStatus)) {
      return res.status(400).json({ success: false, error: 'Invalid status value' })
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' })
    }

    const targetUser = await User.findById(req.params.id)
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found' })
    }

    if (targetUser.role !== 'student') {
      return res.status(403).json({ success: false, error: 'Only student accounts can have their account status managed here' })
    }

    if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && targetUser.deptCode !== req.user.deptCode) {
      return res.status(403).json({ success: false, error: 'You can only manage students in your own department' })
    }

    // Persist the intent before changing account access; the completion event follows the save.
    await recordAudit({
      actor: req.user._id,
      action: 'user.status.change.requested',
      targetType: 'User',
      targetId: targetUser._id,
      metadata: { accountStatus, deptCode: targetUser.deptCode }
    })

    targetUser.accountStatus = accountStatus
    targetUser.tokenVersion += 1
    await targetUser.save()

    await recordAudit({ actor: req.user._id, action: 'user.status.updated', targetType: 'User', targetId: targetUser._id, metadata: { accountStatus, deptCode: targetUser.deptCode } })

    res.status(200).json({
      success: true,
      message: `Status updated to "${accountStatus}"`,
      data: { id: targetUser._id, displayName: targetUser.displayName, accountStatus: targetUser.accountStatus }
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to update status' })
  }
})

// SECURITY: this is the ONLY way a staff account can gain hod/dean/dpr/sug/super_admin authority
router.patch('/users/:id/promote', protect, onlySuperAdmin, async (req, res) => {
  let roleChangeJobId = null
  try {
    const { role, deptCode, facultyCode } = req.body
    const allowedRoles = ['lecturer', 'hod', 'dean', 'sug', 'dpr']

    if (role === 'super_admin') {
      return res.status(403).json({ success: false, error: 'Super-admin access can only be provisioned through the controlled owner bootstrap process' })
    }

    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ success: false, error: 'Invalid role' })
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' })
    }

    const targetUser = await User.findById(req.params.id)
    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'User not found' })
    }
    if (targetUser.role === 'student') {
      return res.status(400).json({ success: false, error: 'Students cannot be promoted directly - they must register as staff first' })
    }

    if (['lecturer', 'hod'].includes(role)) {
      if (typeof deptCode !== 'string' || !deptCode.trim()) {
        return res.status(400).json({ success: false, error: 'deptCode is required when assigning this role' })
      }

      const department = getDepartmentByCode(deptCode)
      if (!department) {
        return res.status(400).json({ success: false, error: 'Unknown department code' })
      }

      targetUser.deptCode = department.deptCode
      targetUser.facultyCode = department.facultyCode
      targetUser.department = department.department
      targetUser.faculty = department.faculty
    } else if (role === 'dean') {
      if (typeof facultyCode !== 'string' || !facultyCode.trim()) {
        return res.status(400).json({ success: false, error: 'facultyCode is required when assigning Dean role' })
      }

      const faculty = getFacultyByCode(facultyCode)
      if (!faculty) {
        return res.status(400).json({ success: false, error: 'Unknown faculty code' })
      }

      targetUser.facultyCode = faculty.facultyCode
      targetUser.faculty = faculty.faculty
      targetUser.department = null
      targetUser.deptCode = null
    } else {
      targetUser.department = null
      targetUser.faculty = null
      targetUser.deptCode = null
      targetUser.facultyCode = null
    }

    // Persist the request and durable recovery job before attempting synchronization.
    await recordAudit({
      actor: req.user._id,
      action: 'user.role.change.requested',
      targetType: 'User',
      targetId: targetUser._id,
      metadata: {
        requestedRole: role,
        deptCode: targetUser.deptCode,
        facultyCode: targetUser.facultyCode
      }
    })

    const job = await RoleChangeJob.create({
      userId: targetUser._id,
      activeUserId: targetUser._id,
      requestedBy: req.user._id,
      role,
      deptCode: targetUser.deptCode || null,
      facultyCode: targetUser.facultyCode || null,
      department: targetUser.department || null,
      faculty: targetUser.faculty || null,
      status: 'pending'
    })
    roleChangeJobId = String(job._id)

    const result = await executeRoleChangeJob(job._id)
    const committedUser = result.user

    res.status(200).json({
      success: true,
      message: `${committedUser.displayName} is now ${role}`,
      data: {
        id: committedUser._id,
        displayName: committedUser.displayName,
        role: committedUser.role,
        deptCode: committedUser.deptCode,
        facultyCode: committedUser.facultyCode,
        department: committedUser.department,
        faculty: committedUser.faculty
      }
    })
  } catch (error) {
    console.error(error)
    if (roleChangeJobId) {
      return res.status(503).json({
        success: false,
        jobId: roleChangeJobId,
        error: 'Role change requires reconciliation. The durable job has been retained; inspect the recovery queue before retrying.'
      })
    }
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        error: 'This account already has an active role-change job. Inspect and reconcile that job before creating another.'
      })
    }
    res.status(500).json({ success: false, error: 'Failed to create role-change recovery job' })
  }
})

module.exports = router
