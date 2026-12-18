const mongoose = require('mongoose')

const envelopeSchema = new mongoose.Schema({
  deviceId: { type: String, required: true, trim: true, minlength: 16, maxlength: 128 },
  keyFingerprint: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  nonce: { type: String, required: true, maxlength: 1000 },
  ciphertext: { type: String, required: true, maxlength: 10000 }
}, { _id: false, strict: 'throw' })

const messageSchema = new mongoose.Schema({
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // ciphertext is encrypted for the receiver; senderCiphertext lets the sender
  // decrypt their own history without giving the server plaintext.
  ciphertext: { type: String, required: function () { return this.encryptionVersion !== 2 } },
  nonce: { type: String, required: function () { return this.encryptionVersion !== 2 } },
  senderCiphertext: { type: String, default: null },
  senderNonce: { type: String, default: null },
  isRead: { type: Boolean, default: false },
  // Version 2 fields are optional so legacy v1 records remain readable unchanged.
  encryptionVersion: { type: Number, enum: [2] },
  protocol: { type: String, enum: ['nacl-box-v1'] },
  senderDeviceId: { type: String, minlength: 16, maxlength: 128 },
  senderKeyFingerprint: { type: String, match: /^[a-f0-9]{64}$/ },
  senderDeviceKeySetVersion: { type: Number, min: 1 },
  recipientDeviceKeySetVersion: { type: Number, min: 1 },
  envelopes: {
    type: [envelopeSchema],
    default: undefined,
    validate: {
      validator: value => value === undefined || (Array.isArray(value) && value.length >= 2 && value.length <= 20),
      message: 'Version 2 messages require between 2 and 20 device envelopes'
    }
  }
}, { timestamps: true })

messageSchema.index({ senderId: 1, receiverId: 1, createdAt: -1 })
messageSchema.pre('validate', function validateEncryptionVersion() {
  const hasV2Field = this.encryptionVersion !== undefined ||
    this.protocol !== undefined ||
    this.senderDeviceId !== undefined ||
    this.senderDeviceKeySetVersion !== undefined ||
    this.recipientDeviceKeySetVersion !== undefined ||
    this.envelopes !== undefined

  if (this.encryptionVersion === undefined && hasV2Field) {
    throw new Error('Version 2 message fields require encryptionVersion: 2')
  }

  if (this.encryptionVersion === 2) {
    if (!this.protocol || !this.senderDeviceId || !this.senderKeyFingerprint || !this.senderDeviceKeySetVersion || !this.recipientDeviceKeySetVersion ||
        !Array.isArray(this.envelopes) || this.envelopes.length < 2) {
      throw new Error('Incomplete version 2 message envelope')
    }
    const ids = this.envelopes.map(envelope => envelope.deviceId)
    if (new Set(ids).size !== ids.length) {
      throw new Error('Duplicate device envelopes are not allowed')
    }
  }
})

messageSchema.index({ receiverId: 1, senderId: 1, createdAt: -1 })

module.exports = mongoose.model('Message', messageSchema)
