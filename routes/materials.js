const express = require('express')
const router = express.Router()
const Material = require('../models/Material')
const { uploadField } = require('../middleware/upload')
const { protect } = require('../middleware/auth')
const GroupMembership = require('../models/GroupMembership')
const Group = require('../models/Group')
const mongoose = require('mongoose')
const { canShareMaterialToGroup } = require('../utils/materialAccess')

function materialResponse(material, currentUserId) {
  return {
    _id: material._id,
    title: material.title,
    courseCode: material.courseCode,
    fileUrl: material.fileUrl,
    fileType: material.fileType,
    isPrivate: material.isPrivate,
    scope: material.scope,
    createdAt: material.createdAt,
    isOwner: material.uploaderId?.toString() === currentUserId.toString()
  }
}

async function authorizeMaterialUpload(req, res, next) {
  try {
    const shared = req.body.isPrivate === 'false' || req.body.isPrivate === false
    const materialScope = req.body.scope === 'cohort' ? 'cohort' : 'general'
    if (!shared || materialScope !== 'cohort') return next()

    if (!req.body.groupId || !mongoose.isValidObjectId(req.body.groupId)) {
      return res.status(400).json({ success: false, error: 'A valid groupId is required for cohort-shared materials' })
    }

    const group = await Group.findById(req.body.groupId).select('type')
    if (!group || group.type !== 'cohort') {
      return res.status(404).json({ success: false, error: 'Cohort group not found' })
    }

    const membership = await GroupMembership.findOne({ groupId: req.body.groupId, userId: req.user._id })
    if (!canShareMaterialToGroup({ shared, scope: materialScope, groupType: group.type, isMember: Boolean(membership), role: req.user.role })) {
      return res.status(403).json({ success: false, error: 'You must belong to this cohort to share materials with it' })
    }

    next()
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Could not verify cohort material permissions' })
  }
}

router.post('/upload', protect, ...uploadField('file', 'fuask-connect/materials', {\n  beforeUpload: authorizeMaterialUpload\n}), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file was uploaded' })
    }
    const { title, courseCode, isPrivate, scope, groupId } = req.body

    if (!title) {
      return res.status(400).json({ success: false, error: 'Title is required' })
    }

    const shared = isPrivate === 'false' || isPrivate === false
    const materialScope = scope === 'cohort' ? 'cohort' : 'general'

    if (shared && materialScope === 'cohort' && !groupId) {
      return res.status(400).json({ success: false, error: 'groupId is required for cohort-scoped materials' })
    }

    const material = await Material.create({
      uploaderId: req.user._id,
      title,
      courseCode: courseCode || null,
      fileUrl: req.file.path,
      fileType: req.file.mimetype,
      department: req.user.department,
      isPrivate: shared ? false : true,
      scope: materialScope,
      groupId: shared && materialScope === 'cohort' ? groupId : null
    })

    res.status(201).json({ success: true, message: 'Material uploaded', data: materialResponse(material, req.user._id) })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Upload failed' })
  }
})

router.get('/mine', protect, async (req, res) => {
  try {
    const materials = await Material.find({ uploaderId: req.user._id }).sort({ createdAt: -1 })
    res.status(200).json({ success: true, count: materials.length, data: materials.map(item => materialResponse(item, req.user._id)) })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch materials' })
  }
})

router.get('/general', protect, async (req, res) => {
  try {
    const materials = await Material.find({ isPrivate: false, scope: 'general' }).sort({ createdAt: -1 })
    res.status(200).json({ success: true, count: materials.length, data: materials.map(item => materialResponse(item, req.user._id)) })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch materials' })
  }
})

router.get('/group/:groupId', protect, async (req, res) => {
  try {
    const membership = await GroupMembership.findOne({ groupId: req.params.groupId, userId: req.user._id })
    if (!membership && req.user.role !== 'super_admin') {
      return res.status(403).json({ success: false, error: 'You do not have access to this group' })
    }
    const materials = await Material.find({ groupId: req.params.groupId, scope: 'cohort', isPrivate: false }).sort({ createdAt: -1 })
    res.status(200).json({ success: true, count: materials.length, data: materials.map(item => materialResponse(item, req.user._id)) })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch materials' })
  }
})

router.delete('/:id', protect, async (req, res) => {
  try {
    const material = await Material.findById(req.params.id)
    if (!material) {
      return res.status(404).json({ success: false, error: 'Material not found' })
    }
    if (material.uploaderId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, error: 'You can only delete your own materials' })
    }
    await Material.deleteOne({ _id: material._id })
    res.status(200).json({ success: true, message: 'Material deleted' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch materials' })
  }
})

module.exports = router
