const mongoose = require('mongoose')

const examScheduleLockSchema = new mongoose.Schema({
  deptCode: { type: String, required: true },
  level: { type: String, required: true },
  examDay: { type: Date, required: true },
  revision: { type: Number, default: 0 }
}, { timestamps: true })

examScheduleLockSchema.index(
  { deptCode: 1, level: 1, examDay: 1 },
  { unique: true, name: 'unique_exam_schedule_lock' }
)

module.exports = mongoose.model('ExamScheduleLock', examScheduleLockSchema)
