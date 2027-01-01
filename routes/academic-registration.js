const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const { protect } = require('../middleware/auth')
const User = require('../models/User')
const Course = require('../models/Course')
const CourseEnrollment = require('../models/CourseEnrollment')
const AcademicPeriod = require('../models/AcademicPeriod')
const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const { recordAudit } = require('../utils/audit')
const { isValidAcademicSession } = require('../utils/validateAcademicSession')

function onlySuperAdmin(req, res, next) {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ success: false, error: 'Only an authorised academic system administrator can manage course registrations' })
  }
  next()
}

router.use(protect, onlySuperAdmin)

// Create or update the internal course catalogue. Course codes are not enrolment credentials.
router.post('/courses', async (req, res) => {
  try {
    const { courseCode, title, department, deptCode, faculty, facultyCode, creditUnits, level } = req.body
    const code = typeof courseCode === 'string' ? courseCode.trim().toUpperCase() : ''
    if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) ||
        typeof title !== 'string' || !title.trim() ||
        typeof department !== 'string' || !department.trim() ||
        typeof deptCode !== 'string' || !deptCode.trim() ||
        typeof faculty !== 'string' || !faculty.trim() ||
        typeof facultyCode !== 'string' || !facultyCode.trim() ||
        !Number.isInteger(creditUnits) || creditUnits < 1 || creditUnits > 12 ||
        ![100, 200, 300, 400, 500, 600].includes(level)) {
      return res.status(400).json({ success: false, error: 'Provide valid course code, title, department, faculty, credit units and level' })
    }

    const course = await Course.findOneAndUpdate(
      { courseCode: code },
      { $set: {
        title: title.trim(), department: department.trim(),
        deptCode: deptCode.trim().toUpperCase(), faculty: faculty.trim(),
        facultyCode: facultyCode.trim().toUpperCase(), creditUnits, level, isActive: true
      } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )
    await recordAudit({
      actor: req.user._id, action: 'academic.course.upserted',
      targetType: 'Course', targetId: course._id,
      metadata: { courseCode: course.courseCode, deptCode: course.deptCode, level: course.level }
    })
    return res.status(200).json({ success: true, data: course })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, error: 'Course code already exists' })
    console.error('Academic course operation failed')
    return res.status(500).json({ success: false, error: 'Failed to save course' })
  }
})

router.get('/courses', async (req, res) => {
  try {
    const courses = await Course.find({ isActive: true }).sort({ deptCode: 1, level: 1, courseCode: 1 }).limit(1000)
    return res.json({ success: true, count: courses.length, data: courses })
  } catch (error) {
    console.error('Academic course lookup failed')
    return res.status(500).json({ success: false, error: 'Failed to fetch courses' })
  }
})

// Set the one current session/semester used for all course-group access checks.
router.put('/period', async (req, res) => {
  try {
    const { academicSession, semester } = req.body
    if (typeof academicSession !== 'string' || !/^\d{4}-\d{4}$/.test(academicSession.trim()) ||
        !['first', 'second'].includes(semester)) {
      return res.status(400).json({ success: false, error: 'Valid academicSession (YYYY-YYYY) and semester are required' })
    }
    const period = await AcademicPeriod.findOneAndUpdate(
      { key: 'current' },
      { $set: { academicSession: academicSession.trim(), semester, updatedBy: req.user._id } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )
    await recordAudit({
      actor: req.user._id, action: 'academic.period.updated',
      targetType: 'AcademicPeriod', targetId: period._id,
      metadata: { academicSession: period.academicSession, semester: period.semester }
    })
    return res.json({ success: true, data: period })
  } catch (error) {
    console.error('Academic period update failed')
    return res.status(500).json({ success: false, error: 'Failed to update academic period' })
  }
})

router.get('/period', async (req, res) => {
  try {
    const period = await AcademicPeriod.findOne({ key: 'current' })
    return res.json({ success: true, data: period })
  } catch (error) {
    console.error('Academic period lookup failed')
    return res.status(500).json({ success: false, error: 'Failed to fetch academic period' })
  }
})

// The administrator verifies a student's official registration against FUASK's internal record.
router.post('/enrollments', async (req, res) => {
  try {
    const { matricNumber, courseCode, academicSession, semester } = req.body
    const matric = typeof matricNumber === 'string' ? matricNumber.trim().toUpperCase() : ''
    const code = typeof courseCode === 'string' ? courseCode.trim().toUpperCase() : ''
    const session = typeof academicSession === 'string' ? academicSession.trim() : ''
    if (!matric || !/^[A-Z0-9/-]{4,32}$/.test(matric) ||
        !/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) ||
        !/^\d{4}-\d{4}$/.test(session) ||
        !['first', 'second'].includes(semester)) {
      return res.status(400).json({ success: false, error: 'Valid matricNumber, courseCode, academicSession (YYYY-YYYY) and semester are required' })
    }

    const period = await AcademicPeriod.findOne({ key: 'current' })
    if (!period || period.academicSession !== session || period.semester !== semester) {
      return res.status(409).json({ success: false, error: 'Registration must match the currently configured academic session and semester' })
    }

    const [student, course] = await Promise.all([
      User.findOne({ matricNumber: matric, role: 'student', isVerified: true, accountStatus: 'active' }),
      Course.findOne({ courseCode: code, isActive: true })
    ])
    if (!student) return res.status(404).json({ success: false, error: 'Verified active student was not found' })
    if (!course) return res.status(404).json({ success: false, error: 'Active course was not found in the internal catalogue' })
    if (student.deptCode !== course.deptCode || student.facultyCode !== course.facultyCode) {
      return res.status(403).json({ success: false, error: 'Student department or faculty does not match this course' })
    }

    const enrollment = await CourseEnrollment.findOneAndUpdate(
      { studentId: student._id, courseCode: code, academicSession: session, semester },
      { $set: { courseId: course._id, status: 'verified', verifiedBy: req.user._id, verifiedAt: new Date(), revokedBy: null, revokedAt: null } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    )

    let group = await Group.findOne({ type: 'course', courseCode: code })
    if (!group) {
      group = await Group.create({
        type: 'course', name: `${code} - Course Group`,
        courseCode: code, deptCode: course.deptCode, facultyCode: course.facultyCode,
        isPublic: false, createdBy: req.user._id
      })
    }
    await GroupMembership.updateOne(
      { groupId: group._id, userId: student._id },
      { $setOnInsert: { role: 'member' } },
      { upsert: true }
    )

    await recordAudit({
      actor: req.user._id, action: 'academic.enrollment.verified',
      targetType: 'CourseEnrollment', targetId: enrollment._id,
      metadata: { matricNumber: matric, courseCode: code, academicSession: session, semester }
    })
    return res.status(201).json({ success: true, message: 'Course registration verified and course access provisioned', data: enrollment })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, error: 'This course registration already exists' })
    console.error('Academic enrolment operation failed')
    return res.status(500).json({ success: false, error: 'Failed to verify course registration' })
  }
})

// Explicitly provision course-group staff administrators; joining a course never grants this role.
router.put('/courses/:courseCode/staff/:userId', async (req, res) => {
  try {
    const code = typeof req.params.courseCode === 'string' ? req.params.courseCode.trim().toUpperCase() : ''
    if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) || !mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, error: 'Valid course code and staff user ID are required' })
    }
    const [course, staff] = await Promise.all([
      Course.findOne({ courseCode: code, isActive: true }),
      User.findById(req.params.userId)
    ])
    if (!course) return res.status(404).json({ success: false, error: 'Active course was not found' })
    if (!staff || !['lecturer', 'hod', 'dean'].includes(staff.role)) {
      return res.status(404).json({ success: false, error: 'Eligible staff account was not found' })
    }
    const scopeMatches =
      (staff.role === 'dean' && staff.facultyCode === course.facultyCode) ||
      (['lecturer', 'hod'].includes(staff.role) && staff.deptCode === course.deptCode && staff.facultyCode === course.facultyCode)
    if (!scopeMatches) {
      return res.status(403).json({ success: false, error: 'Staff academic scope does not match this course' })
    }

    let group = await Group.findOne({ type: 'course', courseCode: code })
    if (!group) {
      group = await Group.create({
        type: 'course', name: `${code} - Course Group`,
        courseCode: code, deptCode: course.deptCode, facultyCode: course.facultyCode,
        isPublic: false, createdBy: req.user._id
      })
    }
    await GroupMembership.findOneAndUpdate(
      { groupId: group._id, userId: staff._id },
      { $set: { role: 'admin' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    )
    await recordAudit({
      actor: req.user._id, action: 'academic.course.staff_admin.provisioned',
      targetType: 'GroupMembership', targetId: group._id,
      metadata: { courseCode: code, staffUserId: staff._id.toString(), staffRole: staff.role }
    })
    return res.json({ success: true, message: 'Course staff administrator provisioned', data: { courseCode: code, staffUserId: staff._id, groupId: group._id } })
  } catch (error) {
    console.error('Course staff provisioning failed')
    return res.status(500).json({ success: false, error: 'Failed to provision course staff administrator' })
  }
})

router.get('/enrollments', async (req, res) => {
  try {
    const filter = {}
    if (req.query.matricNumber) {
      const student = await User.findOne({ matricNumber: String(req.query.matricNumber).trim().toUpperCase() }).select('_id')
      if (!student) return res.json({ success: true, count: 0, data: [] })
      filter.studentId = student._id
    }
    if (req.query.courseCode) filter.courseCode = String(req.query.courseCode).trim().toUpperCase()
    if (req.query.academicSession) filter.academicSession = String(req.query.academicSession).trim()
    const records = await CourseEnrollment.find(filter).populate('studentId', 'displayName matricNumber department level').populate('courseId', 'title creditUnits').sort({ createdAt: -1 }).limit(500)
    return res.json({ success: true, count: records.length, data: records })
  } catch (error) {
    console.error('Academic enrolment lookup failed')
    return res.status(500).json({ success: false, error: 'Failed to fetch course registrations' })
  }
})

router.patch('/enrollments/:id/revoke', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid enrolment ID' })
    const enrollment = await CourseEnrollment.findById(req.params.id)
    if (!enrollment) return res.status(404).json({ success: false, error: 'Course registration not found' })
    if (enrollment.status !== 'revoked') {
      enrollment.status = 'revoked'
      enrollment.revokedBy = req.user._id
      enrollment.revokedAt = new Date()
      await enrollment.save()
      const courseGroup = await Group.findOne({ type: 'course', courseCode: enrollment.courseCode })
      const otherActiveEnrollment = await CourseEnrollment.exists({
        _id: { $ne: enrollment._id },
        studentId: enrollment.studentId,
        courseCode: enrollment.courseCode,
        academicSession: enrollment.academicSession,
        semester: enrollment.semester,
        status: 'verified'
      })
      if (courseGroup && !otherActiveEnrollment) {
        await GroupMembership.deleteOne({ groupId: courseGroup._id, userId: enrollment.studentId })
      }
      await recordAudit({
        actor: req.user._id, action: 'academic.enrollment.revoked',
        targetType: 'CourseEnrollment', targetId: enrollment._id,
        metadata: { courseCode: enrollment.courseCode, academicSession: enrollment.academicSession, semester: enrollment.semester }
      })
    }
    return res.json({ success: true, message: 'Course registration revoked', data: enrollment })
  } catch (error) {
    console.error('Academic enrolment revocation failed')
    return res.status(500).json({ success: false, error: 'Failed to revoke course registration' })
  }
})

module.exports = router
