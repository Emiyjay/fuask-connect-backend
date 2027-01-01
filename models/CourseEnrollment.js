const mongoose = require('mongoose')

const courseEnrollmentSchema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  courseCode: { type: String, required: true, uppercase: true, trim: true, index: true },
  academicSession: { type: String, required: true, trim: true },
  semester: { type: String, required: true, enum: ['first', 'second'] },
  status: { type: String, enum: ['verified', 'revoked'], default: 'verified', index: true },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  verifiedAt: { type: Date, default: Date.now },
  revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  revokedAt: { type: Date, default: null }
}, { timestamps: true })

courseEnrollmentSchema.index(
  { studentId: 1, courseCode: 1, academicSession: 1, semester: 1 },
  { unique: true }
)

module.exports = mongoose.model('CourseEnrollment', courseEnrollmentSchema)
