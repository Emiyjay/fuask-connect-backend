const mongoose = require('mongoose')

const deviceKeySetSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    immutable: true
  },
  revision: {
    type: Number,
    required: true,
    default: 0,
    min: 0
  },
  fence: {
    type: Number,
    required: true,
    default: 0,
    min: 0
  }
}, { timestamps: true })

deviceKeySetSchema.index({ userId: 1 }, { unique: true, name: 'unique_device_key_set_user' })

module.exports = mongoose.model('DeviceKeySet', deviceKeySetSchema)
