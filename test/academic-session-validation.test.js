const test = require('node:test')
const assert = require('node:assert/strict')
const { isValidAcademicSession } = require('../utils/validateAcademicSession')

test('accepts four-digit academic session ranges', () => {
  assert.equal(isValidAcademicSession('2026-2027'), true)
  assert.equal(isValidAcademicSession(' 2026-2027 '), true)
})

test('rejects malformed academic session ranges', () => {
  for (const value of ['', '2026-27', '26-2027', '2026/2027', '2026-2027-2028', null, 20262027]) {
    assert.equal(isValidAcademicSession(value), false)
  }
})
