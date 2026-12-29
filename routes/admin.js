const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const User = require('../models/User')
const Business = require('../models/Business')
const Timetable = require('../models/Timetable')
const Announcement = require('../models/Announcement')
const { protect } = require('../middleware/auth')
const { syncStaffGroups } = require('../utils/groupSync')
const { recordAudit } = require('../utils/audit')
const { getDepartmentByCode, getFacultyByCode } = require('../utils/validateMatric')
const { buildAdminScope } = require('../utils/adminScope')


function canManageStatus(req, res, next) {
  if (!['hod', 'super_admin'].includes(req.user.role)) {
    return res.status(403).json({ success: false, error: 'Not authorized to perform this action' })
  }
  next()
}

function onlySuperAdmin(req, res, next) {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ success: false, error: 'Only super_admin can promote roles' })
  }
  next()
}

router.get('/audit', protect, async (req, res) => {
  try {
    if (!['hod', 'dpr', 'dean', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Not authorized to view audit logs' })
    }
    const AuditLog = require('../models/AuditLog')
    let departmentCodes = []
    let actorIds = []
    if (req.user.role === 'dean') {
      ;[departmentCodes, actorIds] = await Promise.all([
        User.distinct('deptCode', { facultyCode: req.user.facultyCode }),
        User.distinct('_id', { facultyCode: req.user.facultyCode })
      ])
    }
    const { auditFilter } = buildAdminScope(req.user.role, req.user, { departmentCodes, actorIds })
    const logs = await AuditLog.find(auditFilter)
      .populate('actor', 'displayName role department')
      .sort({ createdAt: -1 })
      .limit(100)
    res.json({ success: true, data: logs })
  } catch (error) {
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to load audit logs' })
  }
})

router.get('/overview', protect, async (req, res) => {
  try {
    if (!['hod', 'dpr', 'dean', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Not authorized to view administrative statistics' })
    }

    let departmentCodes = []
    if (req.user.role === 'dean') {
      departmentCodes = await User.distinct('deptCode', { facultyCode: req.user.facultyCode })
    }
    const scope = buildAdminScope(req.user.role, req.user, { departmentCodes })
    const [users, activeUsers, businesses, pendingBusinesses, timetableEntries, announcements] = await Promise.all([
      User.countDocuments(scope.userFilter),
      User.countDocuments({ ...scope.userFilter, accountStatus: 'active' }),
      scope.hasGlobalMarketplaceAccess ? Business.countDocuments() : Promise.resolve(null),
      scope.hasGlobalMarketplaceAccess ? Business.countDocuments({ status: 'pending' }) : Promise.resolve(null),
      Timetable.countDocuments(scope.timetableFilter),
      Announcement.countDocuments(scope.announcementFilter)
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
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to load administrative overview' })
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

    if (req.user.role === 'hod' && targetUser.deptCode !== req.user.deptCode) {
      return res.status(403).json({ success: false, error: 'You can only manage students in your own department' })
    }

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
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to update status' })
  }
})

// SECURITY: this is the ONLY way a staff account can gain hod/dean/dpr/sug/super_admin authority
router.patch('/users/:id/promote', protect, onlySuperAdmin, async (req, res) => {
  try {
    const { role, deptCode, facultyCode } = req.body
    const allowedRoles = ['lecturer', 'hod', 'dean', 'sug', 'dpr', 'super_admin']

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

    targetUser.role = role
    targetUser.tokenVersion += 1
    await targetUser.save()

    await syncStaffGroups(targetUser)

    await recordAudit({
      actor: req.user._id,
      action: 'user.role.updated',
      targetType: 'User',
      targetId: targetUser._id,
      metadata: {
        role,
        deptCode: targetUser.deptCode,
        facultyCode: targetUser.facultyCode
      }
    })

    res.status(200).json({
      success: true,
      message: `${targetUser.displayName} is now ${role}`,
      data: {
        id: targetUser._id,
        displayName: targetUser.displayName,
        role: targetUser.role,
        deptCode: targetUser.deptCode,
        facultyCode: targetUser.facultyCode,
        department: targetUser.department,
        faculty: targetUser.faculty
      }
    })
  } catch (error) {
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to promote user' })
  }
})

module.exports = router
