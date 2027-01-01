const mongoose = require('mongoose')

const cloudinaryCleanupOutboxSchema = new mongoose.Schema({
  assetKey: { type: String, required: true, unique: true, maxlength: 1200 },
  publicId: { type: String, required: true, maxlength: 1000 },
  resourceType: { type: String, enum: ['image', 'raw', 'video'], required: true },
  status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 8 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lockedAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 120 },
  completedAt: { type: Date, default: null }
}, { timestamps: true })

cloudinaryCleanupOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 })

module.exports = mongoose.model('CloudinaryCleanupOutbox', cloudinaryCleanupOutboxSchema)
