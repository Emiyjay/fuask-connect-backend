const mongoose = require('mongoose')

const institutionMembershipSchema = new mongoose.Schema({
  institutionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  role: {
    type: String,
    enum: ['student', 'lecturer', 'department_admin', 'institution_admin'],
    required: true
  },
  status: { type: String, enum: ['pending', 'active', 'suspended', 'revoked'], default: 'pending', index: true },
  externalIdentifier: { type: String, default: null, trim: true, uppercase: true, maxlength: 80 },
  departmentCode: { type: String, default: null, trim: true, uppercase: true, maxlength: 40 },
  facultyCode: { type: String, default: null, trim: true, uppercase: true, maxlength: 40 },
  joinedAt: { type: Date, default: null },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true })

institutionMembershipSchema.index({ institutionId: 1, userId: 1 }, { unique: true })
institutionMembershipSchema.index(
  { institutionId: 1, externalIdentifier: 1 },
  { unique: true, partialFilterExpression: { externalIdentifier: { $type: 'string' } } }
)
institutionMembershipSchema.index({ userId: 1, status: 1 })

module.exports = mongoose.model('InstitutionMembership', institutionMembershipSchema)
