const test = require('node:test')
const assert = require('node:assert/strict')

const User = require('../models/User')
const {
  getDepartmentByCode,
  getFacultyByCode,
  isValidDepartmentFacultyPair
} = require('../utils/validateMatric')

function baseUser(role, overrides = {}) {
  return new User({
    matricNumber: role === 'student' ? 'FUAS/CPC/CSE/24/0001' : undefined,
    phoneNumber: role === 'student' ? undefined : '08012345678',
    email: `${role}@example.com`,
    passwordHash: 'test-hash',
    displayName: 'Test User',
    department: 'Cyber Security',
    faculty: 'Faculty of Computing',
    facultyCode: 'CPC',
    deptCode: 'CSE',
    role,
    ...overrides
  })
}

test('department lookup is canonical and normalized', () => {
  const department = getDepartmentByCode(' cse ')
  assert.deepEqual(department, {
    deptCode: 'CSE',
    department: 'Cyber Security',
    faculty: 'Faculty of Computing',
    facultyCode: 'CPC',
    duration: 4
  })
  assert.equal(getDepartmentByCode('UNKNOWN'), null)
})

test('faculty lookup is canonical and normalized', () => {
  assert.deepEqual(getFacultyByCode(' cpc '), {
    facultyCode: 'CPC',
    faculty: 'Faculty of Computing'
  })
  assert.equal(getFacultyByCode('UNKNOWN'), null)
})

test('department and faculty pair must match canonically', () => {
  assert.equal(isValidDepartmentFacultyPair('CSE', 'CPC'), true)
  assert.equal(isValidDepartmentFacultyPair('CSE', 'MED'), false)
  assert.equal(isValidDepartmentFacultyPair('UNKNOWN', 'CPC'), false)
})

test('student scope fields remain required', async () => {
  const user = baseUser('student', {
    deptCode: undefined,
    facultyCode: undefined
  })
  await assert.rejects(user.validate(), error => {
    assert.ok(error.errors.deptCode)
    assert.ok(error.errors.facultyCode)
    return true
  })
})

test('lecturer and HOD require department and faculty scope', async () => {
  for (const role of ['lecturer', 'hod']) {
    const user = baseUser(role, {
      deptCode: undefined,
      facultyCode: undefined
    })
    await assert.rejects(user.validate(), error => {
      assert.ok(error.errors.deptCode, role)
      assert.ok(error.errors.facultyCode, role)
      return true
    })
  }
})

test('Dean requires faculty scope but not department scope', async () => {
  const user = baseUser('dean', {
    department: undefined,
    deptCode: undefined,
    faculty: 'Faculty of Computing',
    facultyCode: 'CPC'
  })
  await assert.doesNotReject(user.validate())
})

test('non-scoped staff roles do not require department or faculty scope', async () => {
  for (const role of ['sug', 'dpr', 'super_admin']) {
    const user = baseUser(role, {
      department: undefined,
      faculty: undefined,
      facultyCode: undefined,
      deptCode: undefined
    })
    await assert.doesNotReject(user.validate(), role)
  }
})

test('user JSON serialization excludes authentication and push credentials', () => {
  const user = baseUser('student', {
    fcmToken: 'private-device-token',
    tokenVersion: 7,
    verificationOTP: 'private-verification-hash',
    passwordResetOTP: 'private-reset-hash'
  })
  const json = user.toJSON()
  assert.equal(json.passwordHash, undefined)
  assert.equal(json.verificationOTP, undefined)
  assert.equal(json.passwordResetOTP, undefined)
  assert.equal(json.fcmToken, undefined)
  assert.equal(json.tokenVersion, undefined)
  assert.equal(json.displayName, 'Test User')
})
