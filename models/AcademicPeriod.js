const mongoose = require('mongoose')

const academicPeriodSchema = new mongoose.Schema({
  key: { type: String, default: 'current', unique: true, immutable: true },
  academicSession: { type: String, required: true, match: /^\\d{4}-\\d{4}$/ },
  semester: { type: String, required: true, enum: ['first', 'second'] },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true })

module.exports = mongoose.model('AcademicPeriod', academicPeriodSchema)
