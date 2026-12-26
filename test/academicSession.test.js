const test = require('node:test')
const assert = require('node:assert/strict')
const {
  getEnrollmentYearForLevel,
  SUPPORTED_LEVELS
} = require('../utils/academicSession')

test('academic level parser accepts only supported canonical labels', () => {
  for (const level of SUPPORTED_LEVELS) {
    assert.equal(Number.isInteger(getEnrollmentYearForLevel(level)), true, level)
  }
})

test('academic level parser rejects malformed and unsupported labels', () => {
  for (const level of [
    '200Ljunk', '200', '200l', ' 200L', '200L ', '0L',
    '700L', '100.0L', '', null, undefined, 200
  ]) {
    assert.equal(getEnrollmentYearForLevel(level), null, String(level))
  }
})
