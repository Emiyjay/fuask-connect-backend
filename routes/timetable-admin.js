const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const Timetable = require('../models/Timetable')
const ExamSchedule = require('../models/ExamSchedule')
const TimetableDocument = require('../models/TimetableDocument')
const { protect } = require('../middleware/auth')
const { uploadField } = require('../middleware/upload')
const { getDepartmentByCode } = require('../utils/validateMatric')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const LEVELS = ['100L', '200L', '300L', '400L', '500L', '600L']

function requireTimetableManager(req, res, next) {
  if (!['hod', 'super_admin'].includes(req.user.role)) return res.status(403).json({ success: false, error: 'Not authorized to manage timetables' })
  if (req.user.role === 'hod' && (!req.user.deptCode || !req.user.facultyCode)) return res.status(403).json({ success: false, error: 'HOD department assignment is incomplete' })
  next()
}

function resolveDepartment(req, requestedDeptCode, res) {
  if (req.user.role === 'hod' && requestedDeptCode && requestedDeptCode !== req.user.deptCode) {
    res.status(403).json({ success: false, error: 'HODs can only manage their assigned department' })
    return null
  }
  const code = req.user.role === 'hod' ? req.user.deptCode : requestedDeptCode
  const department = getDepartmentByCode(code)
  if (!department) { res.status(400).json({ success: false, error: 'A valid department code is required' }); return null }
  return department
}

function canManageDepartment(req, deptCode) {
  return req.user.role === 'super_admin' || (req.user.role === 'hod' && req.user.deptCode === deptCode)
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
    const [classes, exams, documents] = await Promise.all([
      Timetable.find({ deptCode: req.user.deptCode }).sort({ level: 1, dayOfWeek: 1, startTime: 1 }),
      ExamSchedule.find({ deptCode: req.user.deptCode }).sort({ level: 1, examDate: 1, startTime: 1 }),
      TimetableDocument.find({ deptCode: req.user.deptCode }).sort({ updatedAt: -1 })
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
    const { level, courseCode, courseTitle, dayOfWeek, startTime, endTime, venue, lecturerName } = req.body

    if (await hasClassConflict({ deptCode: req.user.deptCode, level, dayOfWeek, startTime, endTime })) {
      return res.status(409).json({ success: false, error: 'This class overlaps another class for the selected level.' })
    }

    const entry = await Timetable.create({
      deptCode: req.user.deptCode,
      facultyCode: req.user.facultyCode,
      level,
      courseCode: courseCode.trim().toUpperCase(),
      courseTitle: courseTitle.trim(),
      dayOfWeek,
      startTime,
      endTime,
      venue: venue.trim(),
      lecturerName: typeof lecturerName === 'string' ? lecturerName.trim() : '',
      createdBy: req.user._id
    })
    res.status(201).json({ success: true, message: 'Class published to the department timetable', data: entry })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to add class' })
  }
})

router.patch('/classes/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid timetable entry ID' })
    }
    const entry = await Timetable.findOne({ _id: req.params.id, deptCode: req.user.deptCode })
    if (!entry) return res.status(404).json({ success: false, error: 'Class not found in your department' })

    const allowed = ['level', 'courseCode', 'courseTitle', 'dayOfWeek', 'startTime', 'endTime', 'venue', 'lecturerName']
    for (const key of allowed) {
      if (req.body[key] !== undefined) entry[key] = req.body[key]
    }
    entry.facultyCode = req.user.facultyCode

    if (!validateClassFields(entry, res)) return
    if (await hasClassConflict({
      deptCode: req.user.deptCode,
      level: entry.level,
      dayOfWeek: entry.dayOfWeek,
      startTime: entry.startTime,
      endTime: entry.endTime,
      excludeId: entry._id
    })) {
      return res.status(409).json({ success: false, error: 'This update would overlap another class for the selected level.' })
    }

    entry.courseCode = entry.courseCode.trim().toUpperCase()
    entry.courseTitle = entry.courseTitle.trim()
    entry.venue = entry.venue.trim()
    if (typeof entry.lecturerName !== 'string') entry.lecturerName = ''
    await entry.save()
    res.json({ success: true, data: entry })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to update class' })
  }
})

router.delete('/classes/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid timetable entry ID' })
    }
    const result = await Timetable.deleteOne({ _id: req.params.id, deptCode: req.user.deptCode })
    if (!result.deletedCount) return res.status(404).json({ success: false, error: 'Class not found in your department' })
    res.json({ success: true, message: 'Class removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove class' })
  }
})

router.post('/exams', async (req, res) => {
  try {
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
    const date = new Date(examDate)
    if (Number.isNaN(date.getTime())) return res.status(400).json({ success: false, error: 'Invalid exam date' })

    const exam = await ExamSchedule.create({
      deptCode: req.user.deptCode,
      facultyCode: req.user.facultyCode,
      level,
      courseCode: courseCode.trim().toUpperCase(),
      courseTitle: courseTitle.trim(),
      examDate: date,
      startTime,
      endTime,
      venue: venue.trim(),
      createdBy: req.user._id
    })
    res.status(201).json({ success: true, data: exam })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to schedule exam' })
  }
})

router.delete('/exams/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid exam ID' })
    }
    const result = await ExamSchedule.deleteOne({ _id: req.params.id, deptCode: req.user.deptCode })
    if (!result.deletedCount) return res.status(404).json({ success: false, error: 'Exam not found in your department' })
    res.json({ success: true, message: 'Exam removed' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to remove exam' })
  }
})

router.post('/document', uploadField('file', 'fuask-connect/timetables'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' })
    if (req.file.mimetype !== 'application/pdf') return res.status(400).json({ success: false, error: 'Only PDF timetable documents are allowed' })
    const { level } = req.body
    if (!validLevel(level)) return res.status(400).json({ success: false, error: 'A valid academic level is required' })

    const doc = await TimetableDocument.findOneAndUpdate(
      { deptCode: req.user.deptCode, level },
      {
        deptCode: req.user.deptCode,
        facultyCode: req.user.facultyCode,
        level,
        fileUrl: req.file.path,
        uploadedBy: req.user._id
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    )
    res.json({ success: true, data: doc })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to upload timetable document' })
  }
})

module.exports = router
