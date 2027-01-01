const mongoose = require('mongoose')

const messageSchema = new mongoose.Schema({
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // ciphertext is encrypted for the receiver; senderCiphertext lets the sender
  // decrypt their own history without giving the server plaintext.
  ciphertext: { type: String, required: true },
  nonce: { type: String, required: true },
  senderCiphertext: { type: String, default: null },
  senderNonce: { type: String, default: null },
  isRead: { type: Boolean, default: false },
  kind: { type: String, enum: ['text', 'attachment'], default: 'text' },
  attachmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAttachment', default: null },
  fileName: { type: String, default: null, maxlength: 160 },
  mimeType: { type: String, default: null, maxlength: 100 },
  fileSize: { type: Number, default: null, min: 1, max: 4 * 1024 * 1024 },
  mediaKind: { type: String, enum: ['image', 'file', 'voice', null], default: null },
  durationMs: { type: Number, default: null, min: 1, max: 5 * 60 * 1000 }
}, { timestamps: true })

messageSchema.index({ senderId: 1, receiverId: 1, createdAt: -1 })
messageSchema.index({ receiverId: 1, senderId: 1, createdAt: -1 })

module.exports = mongoose.model('Message', messageSchema)
