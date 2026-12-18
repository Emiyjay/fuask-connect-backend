const mongoose = require('mongoose')

const venueExamLockSchema = new mongoose.Schema({
  venueKey: { type: String, required: true, trim: true, lowercase: true },
  examDay: { type: Date, required: true },
  revision: { type: Number, default: 0 }
}, { timestamps: true })

venueExamLockSchema.index(
  { venueKey: 1, examDay: 1 },
  { unique: true, name: 'unique_venue_exam_lock' }
)

module.exports = mongoose.model('VenueExamLock', venueExamLockSchema)
