function replacePrimaryRole(user, role) {
  if (!user || typeof role !== 'string' || !role) {
    throw new TypeError('A user and valid primary role are required')
  }

  // This endpoint performs a role replacement, not an additive grant.
  // Resetting the array prevents stale elevated roles surviving a role change.
  user.role = role
  user.roles = [role]
  return user
}

module.exports = { replacePrimaryRole }
