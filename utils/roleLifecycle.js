async function synchronizeBeforeRoleCommit(user, syncGroups) {
  if (!user || typeof user.save !== 'function' || typeof syncGroups !== 'function') {
    throw new TypeError('A user document and group synchronization function are required')
  }

  await syncGroups(user)
  await user.save()
  return user
}

module.exports = { synchronizeBeforeRoleCommit }
