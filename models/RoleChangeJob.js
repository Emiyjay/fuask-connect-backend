const mongoose = require('mongoose')

const roleChangeJobSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  activeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: {
    type: String,
    enum: ['lecturer', 'hod', 'dean', 'sug', 'dpr'],
    required: true
  },
  deptCode: { type: String, default: null },
  facultyCode: { type: String, default: null },
  department: { type: String, default: null },
  faculty: { type: String, default: null },
  status: {
    type: String,
    enum: ['pending', 'processing', 'failed', 'completed'],
    default: 'pending',
    index: true
  },
  attempts: { type: Number, default: 0, min: 0 },
  lastError: { type: String, default: null, maxlength: 1000 },
  lockedAt: { type: Date, default: null },
  leaseToken: { type: String, default: undefined, select: false },
  completedAt: { type: Date, default: null }
}, { timestamps: true })

roleChangeJobSchema.index({ status: 1, createdAt: 1 })
roleChangeJobSchema.index({ activeUserId: 1 }, { unique: true, sparse: true })

module.exports = mongoose.model('RoleChangeJob', roleChangeJobSchema)
