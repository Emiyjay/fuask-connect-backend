const test = require('node:test')
const assert = require('node:assert/strict')
const { canShareMaterialToGroup } = require('../utils/materialAccess')

test('cohort-shared materials require cohort membership', () => {
  assert.equal(canShareMaterialToGroup({
    shared: true, scope: 'cohort', groupType: 'cohort', isMember: true, role: 'student'
  }), true)
  assert.equal(canShareMaterialToGroup({
    shared: true, scope: 'cohort', groupType: 'cohort', isMember: false, role: 'student'
  }), false)
})

test('cohort-shared materials cannot target a non-cohort group', () => {
  assert.equal(canShareMaterialToGroup({
    shared: true, scope: 'cohort', groupType: 'club', isMember: true, role: 'student'
  }), false)
})

test('private or general materials do not require cohort membership', () => {
  assert.equal(canShareMaterialToGroup({
    shared: false, scope: 'cohort', groupType: null, isMember: false, role: 'student'
  }), true)
  assert.equal(canShareMaterialToGroup({
    shared: true, scope: 'general', groupType: null, isMember: false, role: 'student'
  }), true)
})

test('super administrators retain cohort material sharing access', () => {
  assert.equal(canShareMaterialToGroup({
    shared: true, scope: 'cohort', groupType: 'cohort', isMember: false, role: 'super_admin'
  }), true)
})
