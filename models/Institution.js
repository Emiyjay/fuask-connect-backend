const mongoose = require('mongoose')

const institutionSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 180 },
  slug: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
  status: { type: String, enum: ['active', 'suspended', 'provisioning'], default: 'provisioning', index: true },
  countryCode: { type: String, default: null, uppercase: true, trim: true, minlength: 2, maxlength: 2 },
  timezone: { type: String, default: 'Africa/Lagos', trim: true },
  branding: {
    logoUrl: { type: String, default: null, maxlength: 2048 },
    primaryColor: { type: String, default: null, match: /^#[0-9a-fA-F]{6}$/ }
  },
  settings: {
    allowStudentDirectory: { type: Boolean, default: true },
    defaultLocale: { type: String, default: 'en' }
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true })

institutionSchema.index({ slug: 1 }, { unique: true })
institutionSchema.index({ code: 1 }, { unique: true })

module.exports = mongoose.model('Institution', institutionSchema)
