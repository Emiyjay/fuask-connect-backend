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
      let memberships

      if (requestedId) {
        if (!mongoose.isValidObjectId(requestedId)) {
          return res.status(400).json({ success: false, error: 'Invalid institution selector' })
        }
        const membership = await MembershipModel.findOne({
          institutionId: requestedId,
          userId: req.user._id,
          status: 'active'
        }).lean()
        if (!membership) {
          return res.status(403).json({ success: false, error: 'No active membership for this institution' })
        }
        memberships = [membership]
      } else {
        memberships = await MembershipModel.find({
          userId: req.user._id,
          status: 'active'
        }).lean()
        if (!memberships.length) {
          return res.status(403).json({ success: false, error: 'No active institution membership' })
        }
        if (memberships.length > 1) {
          return res.status(409).json({
            success: false,
            error: 'Select an institution before continuing',
            institutions: memberships.map(item => ({
              institutionId: String(item.institutionId),
              role: item.role
            }))
          })
        }
      }

      const membership = memberships[0]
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
