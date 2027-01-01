const mongoose = require('mongoose')

const connectionSchema = new mongoose.Schema({
  requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  pairKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['pending', 'accepted', 'declined', 'cancelled', 'removed'], default: 'pending', required: true },
  respondedAt: { type: Date, default: null }
}, { timestamps: true })

connectionSchema.index({ recipientId: 1, status: 1, createdAt: -1 })
connectionSchema.index({ requesterId: 1, status: 1, createdAt: -1 })
connectionSchema.index({ requesterId: 1, recipientId: 1 })

module.exports = mongoose.model('Connection', connectionSchema)
