const test = require('node:test')
const assert = require('node:assert/strict')
const { hasDepartmentScope, isWithinDepartmentScope } = require('../utils/adminScope')

test('department scope requires a non-empty department code', () => {
  assert.equal(hasDepartmentScope({ deptCode: 'CSE' }), true)
  assert.equal(hasDepartmentScope({ deptCode: '' }), false)
  assert.equal(hasDepartmentScope({ deptCode: '   ' }), false)
  assert.equal(hasDepartmentScope({}), false)
  assert.equal(hasDepartmentScope(null), false)
})

test('department target authorization requires both scopes and an exact match', () => {
  assert.equal(isWithinDepartmentScope({ deptCode: 'CSE' }, { deptCode: 'CSE' }), true)
  assert.equal(isWithinDepartmentScope({ deptCode: 'CSE' }, { deptCode: 'SE' }), false)
  assert.equal(isWithinDepartmentScope({ deptCode: '' }, { deptCode: '' }), false)
  assert.equal(isWithinDepartmentScope({}, {}), false)
  assert.equal(isWithinDepartmentScope({ deptCode: 'CSE' }, {}), false)
})
