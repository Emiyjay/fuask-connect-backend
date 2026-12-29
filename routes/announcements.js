const express = require('express')
const router = express.Router()

const Announcement = require('../models/Announcement')
const { recordAudit } = require('../utils/audit')
const { protect } = require('../middleware/auth')
const { getDepartmentByCode, getFacultyByCode } = require('../utils/validateMatric')
const { getEnrollmentYearForLevel } = require('../utils/academicSession')
const { enqueueNotification } = require('../utils/notificationOutbox')
const mongoose = require('mongoose')

const STAFF_ROLES = ['hod', 'dean', 'dpr', 'super_admin']

function canManageAnnouncement(user, announcement) {
  if (['dpr', 'super_admin'].includes(user.role)) return true
  if (user.role === 'hod') return announcement.deptCode === user.deptCode
  if (user.role === 'dean') {
    if (announcement.facultyCode) return announcement.facultyCode === user.facultyCode
    if (announcement.deptCode) {
      const department = getDepartmentByCode(announcement.deptCode)
      return Boolean(department && department.facultyCode === user.facultyCode)
    }
  }
  return false
}

function canPublish(req, res, next) {
  if (!STAFF_ROLES.includes(req.user.role)) {
    return res.status(403).json({ success: false, error: 'Not authorized to publish announcements' })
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
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to load announcements' })
  }
})

router.get('/manage', protect, canPublish, async (req, res) => {
  try {
    let filter = {}
    if (req.user.role === 'hod') {
      filter = { deptCode: req.user.deptCode }
    } else if (req.user.role === 'dean') {
      filter = { facultyCode: req.user.facultyCode }
    }

    const announcements = await Announcement.find(filter)
      .populate('createdBy', 'displayName role')
      .sort({ createdAt: -1 })
      .limit(50)

    res.json({ success: true, data: announcements })
  } catch (error) {
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to load announcement management data' })
  }
})

router.post('/', protect, canPublish, async (req, res) => {
  let notificationStatus = 'queued'
  try {
    const { title, body, audience = 'all', facultyCode, deptCode, level, expiresAt } = req.body

    if (!title || !body) {
      return res.status(400).json({ success: false, error: 'Title and body are required' })
    }

    if (!['all', 'faculty', 'department', 'level'].includes(audience)) {
      return res.status(400).json({ success: false, error: 'Invalid audience' })
    }

    if (audience === 'all' && !['dpr', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Only DPR or super_admin can publish global announcements' })
    }

    const targetDept = audience === 'department' || audience === 'level'
      ? (req.user.role === 'hod' ? req.user.deptCode : deptCode)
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
      if (req.user.role === 'hod' && canonicalDepartment.deptCode !== req.user.deptCode) {
        return res.status(403).json({ success: false, error: 'HOD announcements are limited to their department' })
      }
      if (req.user.role === 'dean' && canonicalDepartment.facultyCode !== req.user.facultyCode) {
        return res.status(403).json({ success: false, error: 'Dean announcements are limited to their faculty' })
      }
    }

    let canonicalFacultyCode = null
    if (audience === 'faculty') {
      canonicalFacultyCode = typeof facultyCode === 'string' ? facultyCode.trim().toUpperCase() : ''
      if (!getFacultyByCode(canonicalFacultyCode)) {
        return res.status(400).json({ success: false, error: 'Unknown faculty code' })
      }
      if (['hod', 'dean'].includes(req.user.role) && canonicalFacultyCode !== req.user.facultyCode) {
        return res.status(403).json({ success: false, error: 'You can only publish faculty announcements within your own faculty' })
      }
    }

    if (audience === 'level' && !String(level || '').trim()) {
      return res.status(400).json({ success: false, error: 'level is required for level announcements' })
    }
    if (audience === 'level' && !getEnrollmentYearForLevel(String(level).trim())) {
      return res.status(400).json({ success: false, error: 'Unsupported academic level' })
    }

    const parsedExpiry = expiresAt ? new Date(expiresAt) : null
    if (parsedExpiry && Number.isNaN(parsedExpiry.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid expiry date' })
    }

    const announcement = await Announcement.create({
      title,
      body,
      audience,
      facultyCode: canonicalFacultyCode,
      deptCode: canonicalDepartment ? canonicalDepartment.deptCode : null,
      level: audience === 'level' ? String(level || '') : null,
      expiresAt: parsedExpiry,
      createdBy: req.user._id
    })

    await recordAudit({ actor: req.user._id, action: 'announcement.created', targetType: 'Announcement', targetId: announcement._id, metadata: { audience, deptCode: announcement.deptCode, facultyCode: announcement.facultyCode } })

    try {
      const eventKey = ['Announcement', announcement._id.toString(), announcement.createdAt.toISOString()].join(':')
      await enqueueNotification({ eventKey, type: 'announcement', payload: announcement.toObject() })
    } catch (notificationError) { notificationStatus = 'not_queued'; console.error('Announcement inbox enqueue failed:', { errorName: notificationError?.name || 'Error', errorCode: notificationError?.code || undefined }) }
    res.status(201).json({ success: true, notificationStatus, data: announcement })
  } catch (error) {
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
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

    const deleted = await Announcement.findByIdAndDelete(announcement._id)

    await recordAudit({ actor: req.user._id, action: 'announcement.deleted', targetType: 'Announcement', targetId: deleted._id, metadata: { deptCode: deleted.deptCode } })

    res.json({ success: true, message: 'Announcement removed' })
  } catch (error) {
    console.error('Request failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to remove announcement' })
  }
})

module.exports = router
