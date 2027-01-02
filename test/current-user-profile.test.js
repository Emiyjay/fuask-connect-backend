const test = require('node:test')
const assert = require('node:assert/strict')
const { buildCurrentUserProfile } = require('../utils/currentUserProfile')

test('current-user profile includes the persisted profile photo URL', () => {
  const profile = buildCurrentUserProfile({
    _id: 'user-1',
    displayName: 'Test Student',
    profileImageUrl: 'https://res.cloudinary.com/demo/image/upload/avatar.jpg',
    email: 'student@example.com',
    role: 'student',
    accountStatus: 'active',
    isVerified: true
  })

  assert.equal(profile.profileImageUrl, 'https://res.cloudinary.com/demo/image/upload/avatar.jpg')
})

test('current-user profile returns null when no profile photo has been saved', () => {
  const profile = buildCurrentUserProfile({
    _id: 'user-2',
    displayName: 'New Student',
    email: 'new@example.com',
    role: 'student',
    accountStatus: 'active',
    isVerified: true
  })

  assert.equal(profile.profileImageUrl, null)
})

test('current-user profile does not expose credentials or OTP secrets', () => {
  const profile = buildCurrentUserProfile({
    _id: 'user-3',
    displayName: 'Safe Student',
    email: 'safe@example.com',
    profileImageUrl: 'https://example.com/avatar.jpg',
    passwordHash: 'must-not-leak',
    verificationOTP: 'must-not-leak',
    passwordResetOTP: 'must-not-leak',
    role: 'student',
    accountStatus: 'active',
    isVerified: true
  })

  assert.equal(Object.hasOwn(profile, 'passwordHash'), false)
  assert.equal(Object.hasOwn(profile, 'verificationOTP'), false)
  assert.equal(Object.hasOwn(profile, 'passwordResetOTP'), false)
})
