/**
 * Build tenant-scoped MongoDB filters for institution-owned Learn records.
 *
 * This helper deliberately fails closed: callers must have run the authenticated
 * tenantContext middleware before querying institution-owned data.
 */
function getTenantId(req) {
  const tenantId = req && req.tenant && req.tenant._id
  if (tenantId === undefined || tenantId === null || String(tenantId).trim() === '') {
    return null
  }
  return tenantId
}

function withTenantScope(req, filter = {}) {
  const institutionId = getTenantId(req)
  if (!institutionId) return null

  // The trusted request tenant always wins over any caller-supplied filter.
  return { ...filter, institutionId }
}

module.exports = { getTenantId, withTenantScope }
