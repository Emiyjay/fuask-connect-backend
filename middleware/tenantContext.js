const mongoose = require('mongoose')
const Institution = require('../models/Institution')
const InstitutionMembership = require('../models/InstitutionMembership')

/**
 * Resolve an institution only after authentication middleware has populated req.user.
 * X-Institution-ID is a selector, never proof of access: membership is always checked.
 * This middleware is intentionally opt-in until existing FUASK data is migrated.
 */
function createTenantContext({ InstitutionModel = Institution, MembershipModel = InstitutionMembership } = {}) {
  return async function tenantContext(req, res, next) {
    try {
      if (!req.user || !req.user._id) {
        return res.status(401).json({ success: false, error: 'Authentication required' })
      }

      const requestedId = req.get('X-Institution-ID')
      let membership

      if (requestedId) {
        if (!mongoose.isValidObjectId(requestedId)) {
          return res.status(400).json({ success: false, error: 'Invalid institution selector' })
        }
        membership = await MembershipModel.findOne({
          institutionId: requestedId,
          userId: req.user._id,
          status: 'active'
        }).lean()
        if (!membership) {
          return res.status(403).json({ success: false, error: 'No active membership for this institution' })
        }
      } else {
        const memberships = await MembershipModel.find({
          userId: req.user._id,
          status: 'active'
        }).lean()
        if (!memberships.length) {
          return res.status(403).json({ success: false, error: 'No active institution membership' })
        }

        // Only active institutions are eligible for automatic resolution or selection.
        const activeInstitutions = await InstitutionModel.find({
          _id: { $in: memberships.map(item => item.institutionId) },
          status: 'active'
        }).select('_id').lean()
        const activeIds = new Set(activeInstitutions.map(item => String(item._id)))
        const eligibleMemberships = memberships.filter(item => activeIds.has(String(item.institutionId)))

        if (!eligibleMemberships.length) {
          return res.status(403).json({ success: false, error: 'No active institution membership' })
        }
        if (eligibleMemberships.length > 1) {
          return res.status(409).json({
            success: false,
            error: 'Select an institution before continuing',
            institutions: eligibleMemberships.map(item => ({
              institutionId: String(item.institutionId),
              role: item.role
            }))
          })
        }
        membership = eligibleMemberships[0]
      }
      const institution = await InstitutionModel.findOne({
        _id: membership.institutionId,
        status: 'active'
      }).lean()

      if (!institution) {
        return res.status(403).json({ success: false, error: 'Institution is not active' })
      }

      req.tenant = institution
      req.membership = membership
      return next()
    } catch (error) {
      return next(error)
    }
  }
}

const tenantContext = createTenantContext()

module.exports = { tenantContext, createTenantContext }
