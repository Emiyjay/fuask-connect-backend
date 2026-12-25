const mongoose = require('mongoose')

const notificationOutboxSchema = new mongoose.Schema({
  eventKey: { type: String, required: true, unique: true, trim: true, maxlength: 240 },
  type: { type: String, enum: ['announcement', 'academic'], required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 8 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lockedAt: { type: Date, default: null },
  lastError: { type: String, default: null, maxlength: 1000 },
  completedAt: { type: Date, default: null }
}, { timestamps: true })

notificationOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 })

module.exports = mongoose.model('NotificationOutbox', notificationOutboxSchema)
