const express = require('express')
const router = express.Router()

const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const CourseEnrollment = require('../models/CourseEnrollment')
const AcademicPeriod = require('../models/AcademicPeriod')
const User = require('../models/User')
const { protect } = require('../middleware/auth')
const {
  ASSIGNMENT_GROUP_LIMIT,
  validateAssignmentRequest,
  canManageAssignmentSource,
  normalizeCourseCode
} = require('../utils/assignmentGroupPolicy')

function shuffle(array) {
  const arr = [...array]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function canGenerateGroups(req, res, next) {
  if (!['lecturer', 'hod', 'dean', 'super_admin'].includes(req.user.role)) {
    return res.status(403).json({ success: false, error: 'Not authorized to create assignment groups' })
  }
  next()
}

router.get('/mine', protect, async (req, res) => {
  try {
    const memberships = await GroupMembership.find({ userId: req.user._id }).populate('groupId')
    const typeOrder = { school: 1, faculty: 2, department: 3, cohort: 4, sug: 5, course: 6, club: 7, assignment: 8, study: 9 }

    const groups = memberships
      .filter(m => m.groupId)
      .map(m => ({
        id: m.groupId._id,
        name: m.groupId.name,
        type: m.groupId.type,
        courseCode: m.groupId.courseCode || null,
        parentGroupId: m.groupId.parentGroupId || null,
        role: m.role,
        joinedAt: m.createdAt
      }))
      .sort((a, b) => (typeOrder[a.type] || 99) - (typeOrder[b.type] || 99))

    res.status(200).json({ success: true, count: groups.length, data: groups })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch groups' })
  }
})

router.get('/clubs', protect, async (req, res) => {
  try {
    const clubs = await Group.find({ type: 'club', parentGroupId: null }).select('name description createdAt')
    res.status(200).json({ success: true, count: clubs.length, data: clubs })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch clubs' })
  }
})

router.post('/', protect, async (req, res) => {
  try {
    const { name, description, parentGroupId } = req.body
    if (!name || name.trim().length < 3) {
      return res.status(400).json({ success: false, error: 'Club name must be at least 3 characters' })
    }

    let parentGroup = null
    if (parentGroupId) {
      parentGroup = await Group.findById(parentGroupId)
      if (!parentGroup) {
        return res.status(404).json({ success: false, error: 'Parent group not found' })
      }
      if (parentGroup.type !== 'club') {
        return res.status(400).json({ success: false, error: 'Sub-groups can only be created under a club' })
      }
      const parentMembership = await GroupMembership.findOne({ groupId: parentGroupId, userId: req.user._id })
      if (!parentMembership) {
        return res.status(403).json({ success: false, error: 'You must be a member of the parent group to create a sub-group under it' })
      }
    }

    const existing = await Group.findOne({ type: 'club', name: name.trim(), parentGroupId: parentGroupId || null })
    if (existing) {
      return res.status(409).json({ success: false, error: 'A group with this name already exists here' })
    }

    const club = await Group.create({
      type: 'club',
      name: name.trim(),
      description: description || '',
      isPublic: true,
      parentGroupId: parentGroupId || null
    })

    await GroupMembership.create({ groupId: club._id, userId: req.user._id, role: 'admin' })

    res.status(201).json({
      success: true,
      message: parentGroupId ? `Sub-group created under ${parentGroup.name}` : 'Club created! You are the admin.',
      data: club
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to create club' })
  }
})

router.post('/course/join', protect, async (req, res) => {
  try {
    const { courseCode } = req.body
    const cleanedCode = typeof courseCode === 'string' ? courseCode.trim().toUpperCase() : ''
    if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(cleanedCode)) {
      return res.status(400).json({ success: false, error: 'A valid course code is required' })
    }
    if (req.user.role !== 'student') {
      return res.status(403).json({ success: false, error: 'Course membership must be provisioned through an authorised academic process' })
    }

    const period = await AcademicPeriod.findOne({ key: 'current' })
    if (!period) {
      return res.status(503).json({ success: false, error: 'The current academic period has not been configured yet' })
    }
    const enrollment = await CourseEnrollment.findOne({
      studentId: req.user._id,
      courseCode: cleanedCode,
      academicSession: period.academicSession,
      semester: period.semester,
      status: 'verified'
    })
    if (!enrollment) {
      return res.status(403).json({ success: false, error: 'Verified course registration is required before joining this course group' })
    }

    const group = await Group.findOne({ type: 'course', courseCode: cleanedCode })
    if (!group) {
      return res.status(409).json({ success: false, error: 'The course group has not been provisioned by an academic administrator yet' })
    }
    const existing = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    if (existing) {
      return res.status(200).json({ success: true, message: 'You are already a member of this course group', data: group })
    }
    await GroupMembership.create({ groupId: group._id, userId: req.user._id, role: 'member' })
    return res.status(200).json({ success: true, message: `Verified registration confirmed. You joined ${group.name}`, data: group })
  } catch (error) {
    console.error('Course group enrolment failed')
    return res.status(500).json({ success: false, error: 'Failed to join course group' })
  }
})

router.post('/:id/join', protect, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
    if (!group) {
      return res.status(404).json({ success: false, error: 'Group not found' })
    }
    if (group.type !== 'club' || !group.isPublic) {
      return res.status(403).json({ success: false, error: 'This group cannot be self-joined' })
    }

    if (group.parentGroupId) {
      const parentMembership = await GroupMembership.findOne({ groupId: group.parentGroupId, userId: req.user._id })
      if (!parentMembership) {
        const parentGroup = await Group.findById(group.parentGroupId)
        return res.status(403).json({
          success: false,
          error: `You must join ${parentGroup ? parentGroup.name : 'the parent group'} first before joining this sub-group`
        })
      }
    }

    const existing = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    if (existing) {
      return res.status(400).json({ success: false, error: 'You are already a member of this club' })
    }

    await GroupMembership.create({ groupId: group._id, userId: req.user._id, role: 'member' })

    res.status(200).json({ success: true, message: `You joined ${group.name}` })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to join club' })
  }
})

router.post('/study', protect, async (req, res) => {
  try {
    const { name, description } = req.body
    if (!name || name.trim().length < 3) {
      return res.status(400).json({ success: false, error: 'Group name must be at least 3 characters' })
    }

    const group = await Group.create({
      type: 'study',
      name: name.trim(),
      description: description || '',
      createdBy: req.user._id,
      isPublic: false
    })

    await GroupMembership.create({ groupId: group._id, userId: req.user._id, role: 'admin' })

    res.status(201).json({ success: true, message: 'Study group created! You are the admin.', data: group })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to create study group' })
  }
})

router.post('/:id/invite', protect, async (req, res) => {
  try {
    const { identifier } = req.body
    if (!identifier) {
      return res.status(400).json({ success: false, error: 'Provide the email or matric number of the person to invite' })
    }

    const group = await Group.findById(req.params.id)
    if (!group) {
      return res.status(404).json({ success: false, error: 'Group not found' })
    }
    if (group.type !== 'study') {
      return res.status(403).json({ success: false, error: 'Invites are only supported for study groups' })
    }

    const membership = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    if (!membership || membership.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Only the group admin can invite members' })
    }

    const cleaned = identifier.trim().toUpperCase()
    const invitedUser = await User.findOne({
      $or: [{ email: identifier.trim().toLowerCase() }, { matricNumber: cleaned }]
    })

    if (!invitedUser) {
      return res.status(404).json({ success: false, error: 'No user found with that email or matric number' })
    }

    const existing = await GroupMembership.findOne({ groupId: group._id, userId: invitedUser._id })
    if (existing) {
      return res.status(400).json({ success: false, error: 'This person is already in the group' })
    }

    await GroupMembership.create({ groupId: group._id, userId: invitedUser._id, role: 'member' })

    res.status(200).json({ success: true, message: `${invitedUser.displayName} was added to ${group.name}` })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to invite member' })
  }
})

router.delete('/:id/leave', protect, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
    if (!group) {
      return res.status(404).json({ success: false, error: 'Group not found' })
    }
    if (!['club', 'study', 'course'].includes(group.type)) {
      return res.status(403).json({ success: false, error: 'You cannot leave this type of group' })
    }

    const membership = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    if (!membership) {
      return res.status(400).json({ success: false, error: 'You are not a member of this group' })
    }

    await GroupMembership.deleteOne({ _id: membership._id })

    res.status(200).json({ success: true, message: `You left ${group.name}` })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to leave group' })
  }
})

router.post('/assignment/generate', protect, canGenerateGroups, async (req, res) => {
  try {
    const { courseCode, sourceGroupId, mode, value, title } = req.body
    const validationError = validateAssignmentRequest({ courseCode, sourceGroupId, mode, value })
    if (validationError) return res.status(400).json({ success: false, error: validationError })
    if (title !== undefined && (typeof title !== 'string' || title.length > 120)) {
      return res.status(400).json({ success: false, error: 'title must be a string no longer than 120 characters' })
    }

    const cleanedCourseCode = normalizeCourseCode(courseCode)
    const sourceGroup = await Group.findById(sourceGroupId)
    if (!sourceGroup) {
      return res.status(404).json({ success: false, error: 'Source group not found' })
    }
    if (sourceGroup.type !== 'course' || normalizeCourseCode(sourceGroup.courseCode) !== cleanedCourseCode) {
      return res.status(400).json({ success: false, error: 'The course code must match a course source group' })
    }

    const sourceMembership = await GroupMembership.findOne({ groupId: sourceGroup._id, userId: req.user._id })
    if (!canManageAssignmentSource(req.user, sourceGroup, sourceMembership)) {
      return res.status(403).json({ success: false, error: 'You are not authorized to manage assignments for this course group' })
    }

    const memberships = await GroupMembership.find({ groupId: sourceGroupId }).populate('userId', 'displayName role')
    const students = memberships.filter(m => m.userId && m.userId.role === 'student').map(m => m.userId)
    if (students.length === 0) {
      return res.status(400).json({ success: false, error: 'Source group has no students to assign' })
    }

    const shuffled = shuffle(students)
    const numberOfGroups = mode === 'size' ? Math.ceil(shuffled.length / value) : value
    if (numberOfGroups < 1 || numberOfGroups > ASSIGNMENT_GROUP_LIMIT || numberOfGroups > shuffled.length) {
      return res.status(400).json({ success: false, error: 'Requested group count exceeds the allowed limit or available students' })
    }

    const buckets = Array.from({ length: numberOfGroups }, () => [])
    shuffled.forEach((student, index) => buckets[index % numberOfGroups].push(student))

    const createdGroups = []
    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i]
      if (bucket.length === 0) continue
      const group = await Group.create({
        type: 'assignment',
        name: `${cleanedCourseCode} - Group ${i + 1}`,
        courseCode: cleanedCourseCode,
        createdBy: req.user._id,
        parentGroupId: sourceGroupId,
        description: title ? title.trim() : ''
      })
      await GroupMembership.insertMany(
        bucket.map(student => ({ groupId: group._id, userId: student._id, role: 'member' }))
      )
      createdGroups.push({
        id: group._id,
        name: group.name,
        members: bucket.map(student => ({ id: student._id, displayName: student.displayName }))
      })
    }

    res.status(201).json({
      success: true,
      message: `Generated ${createdGroups.length} groups for ${cleanedCourseCode}`,
      data: createdGroups
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to generate assignment groups' })
  }
})

router.get('/:id', protect, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
    if (!group) {
      return res.status(404).json({ success: false, error: 'Group not found' })
    }

    const membership = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    const isCreator = group.createdBy && group.createdBy.toString() === req.user._id.toString()

    if (!membership && !isCreator && !(group.type === 'club' && group.isPublic) && req.user.role !== 'super_admin') {
      return res.status(403).json({ success: false, error: 'You do not have access to this group' })
    }

    res.status(200).json({
      success: true,
      data: { ...group.toObject(), yourRole: membership ? membership.role : (isCreator ? 'creator' : null) }
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch group' })
  }
})

router.get('/:id/members', protect, async (req, res) => {
  try {
    const group = await Group.findById(req.params.id)
    if (!group) {
      return res.status(404).json({ success: false, error: 'Group not found' })
    }

    const membership = await GroupMembership.findOne({ groupId: group._id, userId: req.user._id })
    const isCreator = group.createdBy && group.createdBy.toString() === req.user._id.toString()

    if (!membership && !isCreator && !(group.type === 'club' && group.isPublic) && req.user.role !== 'super_admin') {
      return res.status(403).json({ success: false, error: 'You do not have access to this group' })
    }

    const members = await GroupMembership.find({ groupId: group._id })
      .populate('userId', 'displayName role department level')

    const data = members
      .filter(m => m.userId)
      .map(m => ({
        id: m.userId._id,
        displayName: m.userId.displayName,
        userRole: m.userId.role,
        groupRole: m.role,
        department: m.userId.department,
        level: m.userId.level
      }))

    res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch members' })
  }
})

module.exports = router
