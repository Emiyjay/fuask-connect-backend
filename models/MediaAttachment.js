const mongoose = require('mongoose')

const mediaAttachmentSchema = new mongoose.Schema({
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  receiverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // The server stores only client-encrypted payloads. It has no decryption key.
  ciphertext: { type: String, required: true, select: false },
  nonce: { type: String, required: true, select: false },
  senderCiphertext: { type: String, required: true, select: false },
  senderNonce: { type: String, required: true, select: false },
  fileName: { type: String, required: true, maxlength: 160 },
  mimeType: { type: String, required: true, maxlength: 100 },
  fileSize: { type: Number, required: true, min: 1, max: 3 * 1024 * 1024 },
  mediaKind: { type: String, enum: ['image', 'file', 'voice'], required: true },
  durationMs: { type: Number, default: null, min: 1, max: 5 * 60 * 1000 }
}, { timestamps: true })

mediaAttachmentSchema.index({ senderId: 1, receiverId: 1, createdAt: -1 })

module.exports = mongoose.model('MediaAttachment', mediaAttachmentSchema)
