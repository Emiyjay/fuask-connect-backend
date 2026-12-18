const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const Timetable = require('../models/Timetable')
const { ensureScheduleLock, acquireScheduleLock } = require('../utils/timetableScheduleLock')
const { runAuditedMutation } = require('../utils/runAuditedMutation')
const ExamSchedule = require('../models/ExamSchedule')
const { ensureExamScheduleLock, acquireExamScheduleLock } = require('../utils/examScheduleLock')
const { ensureVenueExamLock, acquireVenueExamLock } = require('../utils/venueExamLock')
const TimetableDocument = require('../models/TimetableDocument')
const cloudinary = require('../config/cloudinary')
const { protect, hasRole } = require('../middleware/auth')
const { uploadField } = require('../middleware/upload')
const { getDepartmentByCode } = require('../utils/validateMatric')
const { hasDepartmentScope, hasFacultyScope } = require('../utils/adminScope')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const LEVELS = ['100L', '200L', '300L', '400L', '500L', '600L']

function requireTimetableManager(req, res, next) {
  if (!hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin')) return res.status(403).json({ success: false, error: 'Not authorized to manage timetables' })
  if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && (!hasDepartmentScope(req.user) || !hasFacultyScope(req.user))) return res.status(403).json({ success: false, error: 'HOD department assignment is incomplete' })
  next()
}

function resolveDepartment(req, requestedDeptCode, res) {
  if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && requestedDeptCode && requestedDeptCode !== req.user.deptCode) {
    res.status(403).json({ success: false, error: 'HODs can only manage their assigned department' })
    return null
  }
  const code = hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') ? req.user.deptCode : requestedDeptCode
  const department = getDepartmentByCode(code)
  if (department && hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && department.facultyCode !== req.user.facultyCode) {
    res.status(403).json({ success: false, error: 'HOD department and faculty assignments do not match' })
    return null
  }
  if (!department) { res.status(400).json({ success: false, error: 'A valid department code is required' }); return null }
  return department
}

function canManageDepartment(req, deptCode) {
  return hasRole(req.user, 'super_admin') || (hasRole(req.user, 'hod') && hasDepartmentScope(req.user) && hasFacultyScope(req.user) && req.user.deptCode === deptCode && getDepartmentByCode(deptCode)?.facultyCode === req.user.facultyCode)
}

async function discardUploadedAsset(file) {
  if (!file?.publicId) return
  try {
    await cloudinary.uploader.destroy(file.publicId, { resource_type: file.resourceType || 'raw' })
  } catch (error) {
    console.error('Uncommitted timetable document cleanup failed', error)
  }
}

function validTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

function validLevel(value) {
  return LEVELS.includes(value)
}

function validateClassFields(body, res) {
  const { level, courseCode, courseTitle, dayOfWeek, startTime, endTime, venue } = body
  if (!level || !courseCode || !courseTitle || !dayOfWeek || !startTime || !endTime || !venue) {
    res.status(400).json({ success: false, error: 'Level, course code, course title, day, start time, end time and venue are required' })
    return false
  }
  if (!validLevel(level)) {
    res.status(400).json({ success: false, error: 'Invalid academic level' })
    return false
  }
  if (!DAYS.includes(dayOfWeek)) {
    res.status(400).json({ success: false, error: 'Invalid class day' })
    return false
  }
  if (!validTime(startTime) || !validTime(endTime) || startTime >= endTime) {
    res.status(400).json({ success: false, error: 'Invalid class time range. Use HH:mm and ensure end time is later.' })
    return false
  }
  if ([courseCode, courseTitle, venue].some(value => typeof value !== 'string' || !value.trim())) {
    res.status(400).json({ success: false, error: 'Course code, course title and venue must be valid text' })
    return false
  }
  return true
}

async function hasClassConflict({ deptCode, level, dayOfWeek, startTime, endTime, excludeId }) {
  const query = {
    deptCode,
    level,
    dayOfWeek,
    startTime: { $lt: endTime },
    endTime: { $gt: startTime }
  }
  if (excludeId) query._id = { $ne: excludeId }
  return Timetable.exists(query)
}

router.use(protect, requireTimetableManager)

router.get('/overview', async (req, res) => {
  try {
    const department = hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') ? resolveDepartment(req, req.user.deptCode, res) : (req.query.deptCode ? resolveDepartment(req, req.query.deptCode, res) : null)
    if (hasRole(req.user, 'hod') && !hasRole(req.user, 'super_admin') && !department) return
    const filter = department ? { deptCode: department.deptCode } : {}
    const [classes, exams, documents] = await Promise.all([
      Timetable.find(filter).sort({ level: 1, dayOfWeek: 1, startTime: 1 }),
      ExamSchedule.find(filter).sort({ level: 1, examDate: 1, startTime: 1 }),
      TimetableDocument.find(filter).sort({ updatedAt: -1 })
    ])
    res.json({ success: true, data: { classes, exams, documents } })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to load timetable management data' })
  }
})

router.post('/classes', async (req, res) => {
  try {
    if (!validateClassFields(req.body, res)) return
    const department = resolveDepartment(req, req.body.deptCode, res)
    if (!department) return
    const { level, courseCode, courseTitle, dayOfWeek, startTime, endTime, venue, lecturerName } = req.body

    await ensureScheduleLock({ deptCode: department.deptCode, level, dayOfWeek })

    const entry = await runAuditedMutation(async session => {
      await acquireScheduleLock(session, { deptCode: department.deptCode, level, dayOfWeek })
      const conflict = await Timetable.exists({
        deptCode: department.deptCode, level, dayOfWeek,
        startTime: { $lt: endTime }, endTime: { $gt: startTime }
      }).session(session)
      if (conflict) {
        const error = new Error('This class overlaps another class for the selected level.')
        error.status = 409
        throw error
      }
      const [created] = await Timetable.create([{
        deptCode: department.deptCode,
        facultyCode: department.facultyCode,
        level,
        courseCode: courseCode.trim().toUpperCase(),
        courseTitle: courseTitle.trim(),
        dayOfWeek,
        startTime,
        endTime,
        venue: venue.trim(),
        lecturerName: typeof lecturerName === 'string' ? lecturerName.trim() : '',
        createdBy: req.user._id
      }], { session })
      return {
        result: created,
        audit: { actor: req.user._id, action: 'timetable.class.created', targetType: 'Timetable', targetId: created._id, metadata: { deptCode: department.deptCode, level, courseCode: created.courseCode } }
      }
    })
    res.status(201).json({ success: true, message: 'Class published to the department timetable', data: entry })
  } catch (error) {
    console.error(error)
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to add class' })
  }
})

router.patch('/classes/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid timetable entry ID' })
    }
    const snapshot = await Timetable.findById(req.params.id)
    if (!snapshot || !canManageDepartment(req, snapshot.deptCode)) {
      return res.status(404).json({ success: false, error: 'Class not found in an authorized department' })
    }
    if ((req.body.level !== undefined && req.body.level !== snapshot.level) ||
        (req.body.dayOfWeek !== undefined && req.body.dayOfWeek !== snapshot.dayOfWeek)) {
      return res.status(400).json({ success: false, error: 'Changing a class level or day is not supported. Delete and recreate it in the intended schedule.' })
    }

    const scope = { deptCode: snapshot.deptCode, level: snapshot.level, dayOfWeek: snapshot.dayOfWeek }
    await ensureScheduleLock(scope)
    const updated = await runAuditedMutation(async session => {
      await acquireScheduleLock(session, scope)
      const entry = await Timetable.findById(req.params.id).session(session)
      if (!entry || entry.deptCode !== scope.deptCode || entry.level !== scope.level || entry.dayOfWeek !== scope.dayOfWeek) {
        const error = new Error('Class schedule changed while the update was being prepared')
        error.status = 409
        throw error
      }

      const allowed = ['courseCode', 'courseTitle', 'startTime', 'endTime', 'venue', 'lecturerName']
      for (const key of allowed) {
        if (req.body[key] !== undefined) entry[key] = req.body[key]
      }
      const department = getDepartmentByCode(entry.deptCode)
      if (!department) {
        const error = new Error('Invalid department assignment')
        error.status = 400
        throw error
      }
      entry.facultyCode = department.facultyCode
      if (!validateClassFields(entry, res)) {
        const error = new Error('Invalid timetable class fields')
        error.status = 400
        throw error
      }

      const conflict = await Timetable.exists({
        deptCode: entry.deptCode,
        level: entry.level,
        dayOfWeek: entry.dayOfWeek,
        startTime: { $lt: entry.endTime },
        endTime: { $gt: entry.startTime },
        _id: { $ne: entry._id }
      }).session(session)
      if (conflict) {
        const error = new Error('This update would overlap another class for the selected level.')
        error.status = 409
        throw error
      }

      entry.courseCode = entry.courseCode.trim().toUpperCase()
      entry.courseTitle = entry.courseTitle.trim()
      entry.venue = entry.venue.trim()
      if (typeof entry.lecturerName !== 'string') entry.lecturerName = ''
      await entry.save({ session })
      return {
        result: entry,
        audit: { actor: req.user._id, action: 'timetable.class.updated', targetType: 'Timetable', targetId: entry._id, metadata: { deptCode: entry.deptCode, level: entry.level, courseCode: entry.courseCode } }
      }
    })
    res.json({ success: true, data: updated })
  } catch (error) {
    console.error(error)
    if (res.headersSent) return
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to update class' })
  }
})

router.delete('/classes/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid timetable entry ID' })
    }
    const entry = await Timetable.findById(req.params.id)
    if (!entry || !canManageDepartment(req, entry.deptCode)) return res.status(404).json({ success: false, error: 'Class not found in an authorized department' })
    await runAuditedMutation(async session => {
      await Timetable.deleteOne({ _id: entry._id }, { session })
      return {
        result: true,
        audit: { actor: req.user._id, action: 'timetable.class.deleted', targetType: 'Timetable', targetId: entry._id, metadata: { deptCode: entry.deptCode, level: entry.level, courseCode: entry.courseCode } }
      }
    })
    res.json({ success: true, message: 'Class removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove class' })
  }
})

router.post('/exams', async (req, res) => {
  try {
    const department = resolveDepartment(req, req.body.deptCode, res)
    if (!department) return
    const { level, courseCode, courseTitle, examDate, startTime, endTime, venue } = req.body
    if (!level || !courseCode || !courseTitle || !examDate || !startTime || !endTime || !venue) {
      return res.status(400).json({ success: false, error: 'All exam fields are required' })
    }
    if (!validLevel(level)) return res.status(400).json({ success: false, error: 'Invalid academic level' })
    if (!validTime(startTime) || !validTime(endTime) || startTime >= endTime) {
      return res.status(400).json({ success: false, error: 'Invalid exam time range' })
    }
    if ([courseCode, courseTitle, venue].some(value => typeof value !== 'string' || !value.trim())) {
      return res.status(400).json({ success: false, error: 'Course code, course title and venue must be valid text' })
    }
    const parsedDate = new Date(examDate)
    if (Number.isNaN(parsedDate.getTime())) return res.status(400).json({ success: false, error: 'Invalid exam date' })
    const date = new Date(Date.UTC(parsedDate.getUTCFullYear(), parsedDate.getUTCMonth(), parsedDate.getUTCDate()))
    const examScope = { deptCode: department.deptCode, level, examDay: date }
    const venueScope = { venue, examDay: date }
    await Promise.all([ensureExamScheduleLock(examScope), ensureVenueExamLock(venueScope)])

    const exam = await runAuditedMutation(async session => {
      await acquireExamScheduleLock(session, examScope)
      await acquireVenueExamLock(session, venueScope)
      const nextDay = new Date(date.getTime() + 24 * 60 * 60 * 1000)
      const levelConflict = await ExamSchedule.exists({
        deptCode: department.deptCode,
        level,
        examDate: { $gte: date, $lt: nextDay },
        startTime: { $lt: endTime },
        endTime: { $gt: startTime }
      }).session(session)
      if (levelConflict) {
        const error = new Error('This examination overlaps another examination for the selected level and date.')
        error.status = 409
        throw error
      }

      const venuePattern = new RegExp('^' + venue.trim().replace(/[.*+?^\\{}()|[\]\\]/g, '\\    const examScope = { deptCode: department.deptCode, level, examDay: date }
    await ensureExamScheduleLock(examScope)

    const exam = await runAuditedMutation(async session => {
      await acquireExamScheduleLock(session, examScope)
      const nextDay = new Date(date.getTime() + 24 * 60 * 60 * 1000)
      const conflict = await ExamSchedule.exists({
        deptCode: department.deptCode,
        level,
        examDate: { $gte: date, $lt: nextDay },
        startTime: { $lt: endTime },
        endTime: { $gt: startTime }
      }).session(session)
      if (conflict) {
        const error = new Error('This examination overlaps another examination for the selected level and date.')
        error.status = 409
        throw error
      }
') + '      const [created] = await ExamSchedule.create([{
        deptCode: department.deptCode,
        facultyCode: department.facultyCode,
        level,
        courseCode: courseCode.trim().toUpperCase(),
        courseTitle: courseTitle.trim(),
        examDate: date,
        startTime,
        endTime,
        venue: venue.trim(),
        createdBy: req.user._id
      }], { session })
      return {
        result: created,
        audit: { actor: req.user._id, action: 'timetable.exam.created', targetType: 'ExamSchedule', targetId: created._id, metadata: { deptCode: department.deptCode, level, courseCode: created.courseCode, examDate: date.toISOString() } }
      }
    })
    res.status(201).json({ success: true, data: exam })
  } catch (error) {
    console.error(error)
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to schedule exam' })
  }
})

router.delete('/exams/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid exam ID' })
    }
    const exam = await ExamSchedule.findById(req.params.id)
    if (!exam || !canManageDepartment(req, exam.deptCode)) return res.status(404).json({ success: false, error: 'Exam not found in an authorized department' })
    await runAuditedMutation(async session => {
      await ExamSchedule.deleteOne({ _id: exam._id }, { session })
      return {
        result: true,
        audit: { actor: req.user._id, action: 'timetable.exam.deleted', targetType: 'ExamSchedule', targetId: exam._id, metadata: { deptCode: exam.deptCode, level: exam.level, courseCode: exam.courseCode } }
      }
    })
    res.json({ success: true, message: 'Exam removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove exam' })
  }
})

router.post('/document', uploadField('file', 'fuask-connect/timetables'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' })
    if (req.file.mimetype !== 'application/pdf') {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'Only PDF timetable documents are allowed' })
    }
    const department = resolveDepartment(req, req.body.deptCode, res)
    if (!department) {
      await discardUploadedAsset(req.file)
      return
    }
    const { level } = req.body
    if (!validLevel(level)) {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'A valid academic level is required' })
    }

    const previous = await TimetableDocument.findOne({ deptCode: department.deptCode, level })
    const doc = await runAuditedMutation(async session => {
      const updated = await TimetableDocument.findOneAndUpdate(
        { deptCode: department.deptCode, level },
        {
          deptCode: department.deptCode,
          facultyCode: department.facultyCode,
          level,
          fileUrl: req.file.path,
          publicId: req.file.publicId || null,
          resourceType: req.file.resourceType || 'raw',
          uploadedBy: req.user._id
        },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true, session }
      )
      return {
        result: updated,
        audit: { actor: req.user._id, action: 'timetable.document.uploaded', targetType: 'TimetableDocument', targetId: updated._id, metadata: { deptCode: department.deptCode, level, replacedDocument: Boolean(previous) } }
      }
    })

    if (previous?.publicId && previous.publicId !== req.file.publicId) {
      try {
        await cloudinary.uploader.destroy(previous.publicId, { resource_type: previous.resourceType || 'raw' })
      } catch (cleanupError) {
        console.error('Previous timetable document cleanup failed', cleanupError)
      }
    }
    res.json({ success: true, data: doc })
  } catch (error) {
    console.error(error)
    await discardUploadedAsset(req.file)
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to upload timetable document' })
  }
})

module.exports = router
, 'i')
      const venueConflict = await ExamSchedule.exists({
        examDate: { $gte: date, $lt: nextDay },
        venue: venuePattern,
        startTime: { $lt: endTime },
        endTime: { $gt: startTime }
      }).session(session)
      if (venueConflict) {
        const error = new Error('This venue is already assigned to an overlapping examination on the selected date.')
        error.status = 409
        throw error
      }
      const [created] = await ExamSchedule.create([{
        deptCode: department.deptCode,
        facultyCode: department.facultyCode,
        level,
        courseCode: courseCode.trim().toUpperCase(),
        courseTitle: courseTitle.trim(),
        examDate: date,
        startTime,
        endTime,
        venue: venue.trim(),
        createdBy: req.user._id
      }], { session })
      return {
        result: created,
        audit: { actor: req.user._id, action: 'timetable.exam.created', targetType: 'ExamSchedule', targetId: created._id, metadata: { deptCode: department.deptCode, level, courseCode: created.courseCode, examDate: date.toISOString() } }
      }
    })
    res.status(201).json({ success: true, data: exam })
  } catch (error) {
    console.error(error)
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to schedule exam' })
  }
})

router.delete('/exams/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid exam ID' })
    }
    const exam = await ExamSchedule.findById(req.params.id)
    if (!exam || !canManageDepartment(req, exam.deptCode)) return res.status(404).json({ success: false, error: 'Exam not found in an authorized department' })
    await runAuditedMutation(async session => {
      await ExamSchedule.deleteOne({ _id: exam._id }, { session })
      return {
        result: true,
        audit: { actor: req.user._id, action: 'timetable.exam.deleted', targetType: 'ExamSchedule', targetId: exam._id, metadata: { deptCode: exam.deptCode, level: exam.level, courseCode: exam.courseCode } }
      }
    })
    res.json({ success: true, message: 'Exam removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove exam' })
  }
})

router.post('/document', uploadField('file', 'fuask-connect/timetables'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' })
    if (req.file.mimetype !== 'application/pdf') {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'Only PDF timetable documents are allowed' })
    }
    const department = resolveDepartment(req, req.body.deptCode, res)
    if (!department) {
      await discardUploadedAsset(req.file)
      return
    }
    const { level } = req.body
    if (!validLevel(level)) {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'A valid academic level is required' })
    }

    const previous = await TimetableDocument.findOne({ deptCode: department.deptCode, level })
    const doc = await runAuditedMutation(async session => {
      const updated = await TimetableDocument.findOneAndUpdate(
        { deptCode: department.deptCode, level },
        {
          deptCode: department.deptCode,
          facultyCode: department.facultyCode,
          level,
          fileUrl: req.file.path,
          publicId: req.file.publicId || null,
          resourceType: req.file.resourceType || 'raw',
          uploadedBy: req.user._id
        },
        { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true, session }
      )
      return {
        result: updated,
        audit: { actor: req.user._id, action: 'timetable.document.uploaded', targetType: 'TimetableDocument', targetId: updated._id, metadata: { deptCode: department.deptCode, level, replacedDocument: Boolean(previous) } }
      }
    })

    if (previous?.publicId && previous.publicId !== req.file.publicId) {
      try {
        await cloudinary.uploader.destroy(previous.publicId, { resource_type: previous.resourceType || 'raw' })
      } catch (cleanupError) {
        console.error('Previous timetable document cleanup failed', cleanupError)
      }
    }
    res.json({ success: true, data: doc })
  } catch (error) {
    console.error(error)
    await discardUploadedAsset(req.file)
    if (error.status) return res.status(error.status).json({ success: false, error: error.message })
    res.status(500).json({ success: false, error: 'Failed to upload timetable document' })
  }
})

module.exports = router
