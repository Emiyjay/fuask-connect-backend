const mongoose = require('mongoose')

const timetableScheduleLockSchema = new mongoose.Schema({
  deptCode: { type: String, required: true },
  level: { type: String, required: true },
  dayOfWeek: {
    type: String,
    enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    required: true
  },
  revision: { type: Number, default: 0 }
}, { timestamps: true })

timetableScheduleLockSchema.index(
  { deptCode: 1, level: 1, dayOfWeek: 1 },
  { unique: true, name: 'unique_timetable_schedule_lock' }
)

module.exports = mongoose.model('TimetableScheduleLock', timetableScheduleLockSchema)
