const mongoose = require('mongoose')

const courseSchema = new mongoose.Schema({
  courseCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
  title: { type: String, required: true, trim: true },
  department: { type: String, required: true, trim: true },
  deptCode: { type: String, required: true, uppercase: true, trim: true },
  faculty: { type: String, required: true, trim: true },
  facultyCode: { type: String, required: true, uppercase: true, trim: true },
  creditUnits: { type: Number, required: true, min: 1, max: 12 },
  level: { type: Number, required: true, enum: [100, 200, 300, 400, 500, 600] },
  isActive: { type: Boolean, default: true }
}, { timestamps: true })

module.exports = mongoose.model('Course', courseSchema)
