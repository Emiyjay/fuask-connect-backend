const test = require('node:test')
const assert = require('node:assert/strict')
const { getLevelRecipientFilter } = require('../utils/academicNotifications')

test('academic notification targets only active students in the selected department and level cohort', () => {
  const filter = getLevelRecipientFilter('CYB', '200L')
  assert.deepEqual(filter, {
    deptCode: 'CYB',
    enrollmentYear: filter.enrollmentYear,
    role: 'student',
    accountStatus: 'active'
  })
  assert.equal(typeof filter.enrollmentYear, 'number')
})

test('academic notification targeting rejects missing or invalid cohort details', () => {
  assert.equal(getLevelRecipientFilter('', '200L'), null)
  assert.equal(getLevelRecipientFilter('CYB', 'unknown'), null)
})
