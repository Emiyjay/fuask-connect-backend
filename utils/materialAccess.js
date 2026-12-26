function canShareMaterialToGroup({ shared, scope, groupType, isMember, role }) {
  if (!shared || scope !== 'cohort') return true
  if (groupType !== 'cohort') return false
  return Boolean(isMember || role === 'super_admin')
}

module.exports = { canShareMaterialToGroup }
