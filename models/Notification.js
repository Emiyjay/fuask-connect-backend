const mongoose = require('mongoose')

const notificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  category: {
    type: String,
    enum: ['announcement', 'timetable', 'exam', 'academic', 'message', 'community', 'marketplace', 'system'],
    required: true
  },
  priority: {
    type: String,
    enum: ['critical', 'urgent', 'important', 'community', 'digest'],
    default: 'important'
  },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  body: { type: String, required: true, trim: true, maxlength: 500 },
  actionPath: { type: String, default: null, trim: true, maxlength: 240 },
  sourceType: { type: String, default: null, trim: true, maxlength: 60 },
  sourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  eventKey: { type: String, default: null, trim: true, maxlength: 240 },
  readAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null }
}, { timestamps: true })

notificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 })
notificationSchema.index({ recipient: 1, readAt: 1, createdAt: -1 })
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, sparse: true })
notificationSchema.index(
  { recipient: 1, eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } } }
)

module.exports = mongoose.model('Notification', notificationSchema)
