const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const Business = require('../models/Business')
const { uploadField } = require('../middleware/upload')
const { protect, hasRole } = require('../middleware/auth')
const { recordAudit } = require('../utils/audit')
const { runAuditedMutation } = require('../utils/runAuditedMutation')
const cloudinary = require('../config/cloudinary')

async function discardUploadedAsset(file) {
  if (!file?.publicId) return
  try {
    await cloudinary.uploader.destroy(file.publicId, { resource_type: file.resourceType || 'image' })
  } catch (error) {
    console.error('Uncommitted marketplace image cleanup failed', error)
  }
}

function canVerifyBusiness(req, res, next) {
  if (!hasRole(req.user, 'dpr') && !hasRole(req.user, 'super_admin')) {
    return res.status(403).json({ success: false, error: 'Not authorized to verify businesses' })
  }
  next()
}

function canManagePromotion(req, res, next) {
  if (!hasRole(req.user, 'dpr') && !hasRole(req.user, 'super_admin')) {
    return res.status(403).json({ success: false, error: 'Not authorized to manage marketplace promotion' })
  }
  next()
}

router.post('/businesses', protect, ...uploadField('image', 'fuask-connect/businesses'), async (req, res) => {
  try {
    const { name, description, category, location, contactPhone, contactWhatsapp } = req.body
    const requiredText = [name, description, location, contactPhone]
    if (requiredText.some(value => typeof value !== 'string' || !value.trim())) {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'name, description, location, and contactPhone are required text fields' })
    }
    if (name.trim().length > 80 || description.trim().length > 500 ||
        location.trim().length > 160 || contactPhone.trim().length > 30 ||
        (category !== undefined && (typeof category !== 'string' || category.trim().length > 40)) ||
        (contactWhatsapp !== undefined && contactWhatsapp !== null &&
          (typeof contactWhatsapp !== 'string' || contactWhatsapp.trim().length > 30))) {
      await discardUploadedAsset(req.file)
      return res.status(400).json({ success: false, error: 'One or more business fields exceed their permitted length or type' })
    }

    const business = await runAuditedMutation(async session => {
      const [created] = await Business.create([{
        submittedBy: req.user._id,
        name: name.trim(),
        description: description.trim(),
        category: category ? category.trim() : 'other',
        location: location.trim(),
        contactPhone: contactPhone.trim(),
        contactWhatsapp: contactWhatsapp ? contactWhatsapp.trim() : null,
        imageUrl: req.file ? req.file.path : null,
        publicId: req.file?.publicId || null,
        resourceType: req.file?.resourceType || null
      }], { session })
      return {
        result: created,
        audit: {
          actor: req.user._id,
          action: 'business.submitted',
          targetType: 'Business',
          targetId: created._id,
          metadata: { category: created.category, hasImage: Boolean(req.file) }
        }
      }
    })

    res.status(201).json({
      success: true,
      message: 'Business submitted. It will appear once verified by admin.',
      data: business
    })
  } catch (error) {
    await discardUploadedAsset(req.file)
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to submit business' })
  }
})

router.get('/businesses', protect, async (req, res) => {
  try {
    const { category } = req.query
    const now = new Date()
    const filter = { status: 'approved' }
    if (category) filter.category = category

    const businesses = await Business.find(filter)
      .sort({ promotionTier: -1, featuredUntil: -1, createdAt: -1 })

    const data = businesses.map((business) => {
      const item = business.toObject()
      item.isFeatured = item.promotionTier === 'featured' && business.featuredUntil && business.featuredUntil > now
      if (!item.isFeatured) item.promotionTier = 'free'
      return item
    })

    res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to fetch businesses' })
  }
})

router.get('/businesses/admin/pending', protect, canVerifyBusiness, async (req, res) => {
  try {
    const pending = await Business.find({ status: 'pending' })
      .populate('submittedBy', 'displayName email department')
      .sort({ createdAt: -1 })

    res.status(200).json({ success: true, count: pending.length, data: pending })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to fetch pending businesses' })
  }
})

router.patch('/businesses/:id/verify', protect, canVerifyBusiness, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, error: 'Invalid business ID' })
  }
  const { decision, rejectionReason } = req.body
  if (!['approved', 'rejected'].includes(decision)) {
    return res.status(400).json({ success: false, error: 'decision must be "approved" or "rejected"' })
  }
  if (decision === 'rejected' && rejectionReason !== undefined &&
      (typeof rejectionReason !== 'string' || rejectionReason.trim().length > 500)) {
    return res.status(400).json({ success: false, error: 'rejectionReason must be text no longer than 500 characters' })
  }

  let session
  let business
  try {
    session = await mongoose.startSession()
    await session.withTransaction(async () => {
      business = await Business.findById(req.params.id).session(session)
      if (!business) {
        const error = new Error('Business not found')
        error.statusCode = 404
        throw error
      }

      await recordAudit({
        actor: req.user._id,
        action: 'business.verification.change.requested',
        targetType: 'Business',
        targetId: business._id,
        metadata: { decision }
      }, { session })

      business.status = decision
      business.verifiedBy = req.user._id
      business.verifiedAt = decision === 'approved' ? new Date() : null
      business.rejectionReason = decision === 'rejected' ? ((rejectionReason || '').trim() || 'Not specified') : null
      await business.save({ session })

      await recordAudit({
        actor: req.user._id,
        action: 'business.verification.updated',
        targetType: 'Business',
        targetId: business._id,
        metadata: { decision, status: business.status }
      }, { session })
    })
    res.status(200).json({ success: true, message: 'Business ' + decision, data: business })
  } catch (error) {
    if (error.statusCode === 404) return res.status(404).json({ success: false, error: error.message })
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to verify business' })
  } finally {
    if (session) await session.endSession().catch(error => console.error('Failed to close marketplace transaction session', error))
  }
})

router.patch('/businesses/:id/feature', protect, canManagePromotion, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, error: 'Invalid business ID' })
  }
  const { enabled, days } = req.body
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ success: false, error: 'enabled must be a boolean' })
  }
  let duration = null
  if (enabled) {
    duration = Number(days)
    if (!Number.isInteger(duration) || duration < 1 || duration > 30) {
      return res.status(400).json({ success: false, error: 'days must be an integer from 1 to 30' })
    }
  }

  let session
  let business
  try {
    session = await mongoose.startSession()
    await session.withTransaction(async () => {
      business = await Business.findById(req.params.id).session(session)
      if (!business) {
        const error = new Error('Business not found')
        error.statusCode = 404
        throw error
      }
      if (business.status !== 'approved') {
        const error = new Error('Only approved businesses can be featured')
        error.statusCode = 400
        throw error
      }

      const requestedPromotion = enabled ? 'featured' : 'free'
      await recordAudit({
        actor: req.user._id,
        action: 'business.promotion.change.requested',
        targetType: 'Business',
        targetId: business._id,
        metadata: { promotionTier: requestedPromotion, requestedDays: duration }
      }, { session })

      if (enabled) {
        business.promotionTier = 'featured'
        business.featuredUntil = new Date(Date.now() + duration * 24 * 60 * 60 * 1000)
      } else {
        business.promotionTier = 'free'
        business.featuredUntil = null
      }
      await business.save({ session })

      await recordAudit({
        actor: req.user._id,
        action: 'business.promotion.updated',
        targetType: 'Business',
        targetId: business._id,
        metadata: { promotionTier: business.promotionTier, featuredUntil: business.featuredUntil }
      }, { session })
    })

    res.status(200).json({
      success: true,
      message: business.promotionTier === 'featured' ? 'Business featured' : 'Business promotion removed',
      data: business
    })
  } catch (error) {
    if ([400, 404].includes(error.statusCode)) {
      return res.status(error.statusCode).json({ success: false, error: error.message })
    }
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to update marketplace promotion' })
  } finally {
    if (session) await session.endSession().catch(error => console.error('Failed to close marketplace transaction session', error))
  }
})

router.get('/businesses/:id', protect, async (req, res) => {
  try {
    const business = await Business.findById(req.params.id)
    if (!business) {
      return res.status(404).json({ success: false, error: 'Business not found' })
    }

    const isOwner = business.submittedBy.toString() === req.user._id.toString()
    const isAdmin = hasRole(req.user, 'dpr') || hasRole(req.user, 'super_admin')

    if (business.status !== 'approved' && !isOwner && !isAdmin) {
      return res.status(403).json({ success: false, error: 'This business has not been verified yet' })
    }

    const item = business.toObject()
    item.isFeatured = business.promotionTier === 'featured' && business.featuredUntil && business.featuredUntil > new Date()

    res.status(200).json({ success: true, data: item })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to fetch business' })
  }
})

module.exports = router
