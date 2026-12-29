const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const Timetable = require('../models/Timetable')
const ExamSchedule = require('../models/ExamSchedule')
const TimetableDocument = require('../models/TimetableDocument')
const { protect } = require('../middleware/auth')
const { uploadField } = require('../middleware/upload')
const { enqueueAcademicNotification } = require('../utils/academicNotificationEvents')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const LEVELS = ['100L', '200L', '300L', '400L', '500L', '600L']

async function notifyAcademicEvent(payload) {
  try { await enqueueAcademicNotification(payload); return 'queued' }
  catch (error) { console.error('Academic notification enqueue failed:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined }); return 'not_queued' }
}

function requireHOD(req, res, next) {
  if (req.user.role !== 'hod') {
    return res.status(403).json({ success: false, error: 'Only an HOD can manage timetable publishing' })
  }
  if (!req.user.deptCode || !req.user.facultyCode) {
    return res.status(403).json({ success: false, error: 'Your HOD account is missing its department or faculty assignment' })
  }
  next()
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

router.use(protect, requireHOD)

router.get('/overview', async (req, res) => {
  try {
    const [classes, exams, documents] = await Promise.all([
      Timetable.find({ deptCode: req.user.deptCode }).sort({ level: 1, dayOfWeek: 1, startTime: 1 }),
      ExamSchedule.find({ deptCode: req.user.deptCode }).sort({ level: 1, examDate: 1, startTime: 1 }),
      TimetableDocument.find({ deptCode: req.user.deptCode }).sort({ updatedAt: -1 })
    ])
    res.json({ success: true, data: { classes, exams, documents } })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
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
    const notificationStatus = await notifyAcademicEvent({ source: entry, category: 'timetable', title: 'Class added to your timetable', body: `${entry.courseCode} · ${entry.dayOfWeek}, ${entry.startTime}–${entry.endTime} · ${entry.venue}` })
    res.status(201).json({ success: true, message: 'Class published to the department timetable', notificationStatus, data: entry })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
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
    const notificationStatus = await notifyAcademicEvent({ source: entry, category: 'timetable', title: 'Class timetable changed', body: `${entry.courseCode} · ${entry.dayOfWeek}, ${entry.startTime}–${entry.endTime} · ${entry.venue}` })
    res.json({ success: true, notificationStatus, data: entry })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to update class' })
  }
})

router.delete('/classes/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid timetable entry ID' })
    }
    const entry = await Timetable.findOne({ _id: req.params.id, deptCode: req.user.deptCode })
    if (!entry) return res.status(404).json({ success: false, error: 'Class not found in your department' })
    await Timetable.deleteOne({ _id: entry._id })
    const notificationStatus = await notifyAcademicEvent({ source: entry, category: 'timetable', title: 'Class removed from your timetable', body: `${entry.courseCode} · ${entry.dayOfWeek}, ${entry.startTime} · ${entry.venue}`, eventVersion: `deleted:${new Date().toISOString()}` })
    res.json({ success: true, message: 'Class removed', notificationStatus })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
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
    const notificationStatus = await notifyAcademicEvent({ source: exam, category: 'exam', title: 'New examination scheduled', body: `${exam.courseCode} · ${exam.examDate.toDateString()} · ${exam.startTime}–${exam.endTime} · ${exam.venue}` })
    res.status(201).json({ success: true, notificationStatus, data: exam })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to schedule exam' })
  }
})

router.delete('/exams/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid exam ID' })
    }
    const exam = await ExamSchedule.findOne({ _id: req.params.id, deptCode: req.user.deptCode })
    if (!exam) return res.status(404).json({ success: false, error: 'Exam not found in your department' })
    await ExamSchedule.deleteOne({ _id: exam._id })
    const notificationStatus = await notifyAcademicEvent({ source: exam, category: 'exam', title: 'Examination schedule withdrawn', body: `${exam.courseCode} · ${exam.examDate.toDateString()} · ${exam.startTime} · ${exam.venue}`, eventVersion: `deleted:${new Date().toISOString()}` })
    res.json({ success: true, message: 'Exam removed', notificationStatus })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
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
    const notificationStatus = await notifyAcademicEvent({ source: doc, category: 'timetable', title: 'Official timetable document updated', body: `A revised timetable PDF is available for ${doc.level}. Review the latest schedule.` })
    res.json({ success: true, notificationStatus, data: doc })
  } catch (error) {
    console.error('Operation failed', { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    res.status(500).json({ success: false, error: 'Failed to upload timetable document' })
  }
})

module.exports = router
