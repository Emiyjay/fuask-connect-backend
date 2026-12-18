const mongoose = require('mongoose')

const deviceKeySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true,
    index: true
  },
  deviceId: {
    type: String,
    required: true,
    immutable: true,
    trim: true,
    minlength: 16,
    maxlength: 128
  },
  protocol: {
    type: String,
    enum: ['nacl-box-v1'],
    required: true,
    immutable: true
  },
  publicKey: {
    type: String,
    required: true,
    immutable: true,
    maxlength: 128
  },
  fingerprint: {
    type: String,
    required: true,
    immutable: true,
    match: /^[a-f0-9]{64}$/
  },
  status: {
    type: String,
    enum: ['active', 'revoked'],
    default: 'active',
    required: true
  },
  label: {
    type: String,
    trim: true,
    maxlength: 80,
    default: null
  },
  revokedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true })

deviceKeySchema.index(
  { userId: 1, deviceId: 1 },
  { unique: true, name: 'unique_user_device_key' }
)
deviceKeySchema.index(
  { userId: 1, status: 1, createdAt: -1 },
  { name: 'user_device_key_status_created' }
)

deviceKeySchema.pre('validate', function () {
  if (this.status === 'revoked' && !this.revokedAt) {
    this.revokedAt = new Date()
  }
  if (this.status === 'active') {
    this.revokedAt = null
  }
})

module.exports = mongoose.model('DeviceKey', deviceKeySchema)
