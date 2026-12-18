const express = require('express')
const router = express.Router()

const Announcement = require('../models/Announcement')
const { runAuditedMutation } = require('../utils/runAuditedMutation')
const { protect, hasRole } = require('../middleware/auth')
const { getDepartmentByCode, getFacultyByCode } = require('../utils/validateMatric')
const { hasDepartmentScope, hasFacultyScope } = require('../utils/adminScope')
const mongoose = require('mongoose')

const STAFF_ROLES = ['hod', 'dean', 'dpr', 'super_admin']

function canManageAnnouncement(user, announcement) {
  if (hasRole(user, 'super_admin') || hasRole(user, 'dpr')) return true
  if (hasRole(user, 'hod')) return hasDepartmentScope(user) && Boolean(announcement.deptCode) && announcement.deptCode === user.deptCode
  if (hasRole(user, 'dean')) {
    if (!hasFacultyScope(user)) return false
    if (announcement.facultyCode) return announcement.facultyCode === user.facultyCode
    if (announcement.deptCode) {
      const department = getDepartmentByCode(announcement.deptCode)
      return Boolean(department && department.facultyCode === user.facultyCode)
    }
  }
  return false
}

function canPublish(req, res, next) {
  if (!STAFF_ROLES.some(role => hasRole(req.user, role))) {
    return res.status(403).json({ success: false, error: 'Not authorized to publish announcements' })
  }
  if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') && !hasDepartmentScope(req.user)) {
    return res.status(403).json({ success: false, error: 'A valid department scope is required to manage announcements' })
  }
  if (hasRole(req.user, 'dean') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') && !hasRole(req.user, 'hod') && !hasFacultyScope(req.user)) {
    return res.status(403).json({ success: false, error: 'A valid faculty scope is required to manage announcements' })
  }
  next()
}

function audienceFilter(user) {
  const now = new Date()
  return {
    published: true,
    $or: [
      { expiresAt: null },
      { expiresAt: { $gt: now } }
    ],
    $and: [{
      $or: [
        { audience: 'all' },
        { audience: 'faculty', facultyCode: user.facultyCode },
        { audience: 'department', deptCode: user.deptCode },
        { audience: 'level', deptCode: user.deptCode, level: String(user.level || '') }
      ]
    }]
  }
}

router.get('/', protect, async (req, res) => {
  try {
    const announcements = await Announcement.find(audienceFilter(req.user))
      .populate('createdBy', 'displayName role')
      .sort({ createdAt: -1 })
      .limit(30)

    res.json({ success: true, data: announcements })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load announcements' })
  }
})

router.get('/manage', protect, canPublish, async (req, res) => {
  try {
    let filter = {}
    if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr')) {
      filter = { deptCode: req.user.deptCode }
    } else if (hasRole(req.user, 'dean') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr')) {
      filter = { facultyCode: req.user.facultyCode }
    }

    const announcements = await Announcement.find(filter)
      .populate('createdBy', 'displayName role')
      .sort({ createdAt: -1 })
      .limit(50)

    res.json({ success: true, data: announcements })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load announcement management data' })
  }
})

router.post('/', protect, canPublish, async (req, res) => {
  try {
    const { title, body, audience = 'all', facultyCode, deptCode, level, expiresAt } = req.body

    if (!title || !body) {
      return res.status(400).json({ success: false, error: 'Title and body are required' })
    }

    if (!['all', 'faculty', 'department', 'level'].includes(audience)) {
      return res.status(400).json({ success: false, error: 'Invalid audience' })
    }

    if (audience === 'all' && !hasRole(req.user, 'dpr') && !hasRole(req.user, 'super_admin')) {
      return res.status(403).json({ success: false, error: 'Only DPR or super_admin can publish global announcements' })
    }

    const targetDept = audience === 'department' || audience === 'level'
      ? (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') ? req.user.deptCode : deptCode)
      : null

    if ((audience === 'department' || audience === 'level') && !targetDept) {
      return res.status(400).json({ success: false, error: 'deptCode is required for this audience' })
    }

    let canonicalDepartment = null
    if (targetDept) {
      canonicalDepartment = getDepartmentByCode(targetDept)
      if (!canonicalDepartment) {
        return res.status(400).json({ success: false, error: 'Unknown department code' })
      }
      if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') && canonicalDepartment.deptCode !== req.user.deptCode) {
        return res.status(403).json({ success: false, error: 'HOD announcements are limited to their department' })
      }
      if (hasRole(req.user, 'dean') && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') && canonicalDepartment.facultyCode !== req.user.facultyCode) {
        return res.status(403).json({ success: false, error: 'Dean announcements are limited to their faculty' })
      }
    }

    let canonicalFacultyCode = null
    if (audience === 'faculty') {
      canonicalFacultyCode = typeof facultyCode === 'string' ? facultyCode.trim().toUpperCase() : ''
      if (!getFacultyByCode(canonicalFacultyCode)) {
        return res.status(400).json({ success: false, error: 'Unknown faculty code' })
      }
      if ((hasRole(req.user, 'hod') || hasRole(req.user, 'dean')) && !hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr') && canonicalFacultyCode !== req.user.facultyCode) {
        return res.status(403).json({ success: false, error: 'You can only publish faculty announcements within your own faculty' })
      }
    }

    if (audience === 'level' && !String(level || '').trim()) {
      return res.status(400).json({ success: false, error: 'level is required for level announcements' })
    }

    const parsedExpiry = expiresAt ? new Date(expiresAt) : null
    if (parsedExpiry && Number.isNaN(parsedExpiry.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid expiry date' })
    }

    const announcement = await runAuditedMutation(async session => {
      const [created] = await Announcement.create([{
        title: String(title).trim(),
        body: String(body).trim(),
        audience,
        facultyCode: canonicalFacultyCode,
        deptCode: canonicalDepartment ? canonicalDepartment.deptCode : null,
        level: audience === 'level' ? String(level || '').trim() : null,
        expiresAt: parsedExpiry,
        createdBy: req.user._id
      }], { session })
      return {
        result: created,
        audit: {
          actor: req.user._id,
          action: 'announcement.created',
          targetType: 'Announcement',
          targetId: created._id,
          metadata: { audience, deptCode: created.deptCode, facultyCode: created.facultyCode }
        }
      }
    })

    res.status(201).json({ success: true, data: announcement })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to publish announcement' })
  }
})

router.delete('/:id', protect, canPublish, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid announcement ID' })
    }

    const announcement = await Announcement.findById(req.params.id)
    if (!announcement) return res.status(404).json({ success: false, error: 'Announcement not found' })
    if (!canManageAnnouncement(req.user, announcement)) {
      return res.status(403).json({ success: false, error: 'You can only manage announcements within your scope' })
    }

    await runAuditedMutation(async session => {
      const deleted = await Announcement.findOneAndDelete({ _id: announcement._id }, { session })
      if (!deleted) {
        const error = new Error('Announcement not found')
        error.status = 404
        throw error
      }
      return {
        result: true,
        audit: {
          actor: req.user._id,
          action: 'announcement.deleted',
          targetType: 'Announcement',
          targetId: deleted._id,
          metadata: { deptCode: deleted.deptCode, audience: deleted.audience }
        }
      }
    })

    res.json({ success: true, message: 'Announcement removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove announcement' })
  }
})

module.exports = router
