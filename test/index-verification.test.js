const test = require('node:test')
const assert = require('node:assert/strict')
const { indexMatches, verifyIndexDefinitions } = require('../utils/indexVerification')

test('critical index verification accepts exact unique index definitions', () => {
  const expected = {
    collection: 'venueexamlocks',
    name: 'unique_venue_exam_lock',
    key: { venueKey: 1, examDay: 1 },
    unique: true
  }
  const actual = [{
    name: 'unique_venue_exam_lock',
    key: { venueKey: 1, examDay: 1 },
    unique: true
  }]
  assert.equal(indexMatches(actual[0], expected), true)
  assert.deepEqual(verifyIndexDefinitions(actual, [expected]), [
    { name: expected.name, collection: expected.collection, ok: true }
  ])
})

test('critical index verification rejects missing uniqueness or sparse options', () => {
  const expected = {
    collection: 'rolechangejobs',
    name: 'activeUserId_1',
    key: { activeUserId: 1 },
    unique: true,
    sparse: true
  }
  assert.equal(indexMatches({ name: expected.name, key: expected.key, unique: true }, expected), false)
  assert.deepEqual(verifyIndexDefinitions([], [expected]), [
    { name: expected.name, collection: expected.collection, ok: false }
  ])
})

test('critical index verification rejects a different compound key or field order', () => {
  const expected = {
    collection: 'timetableschedulelocks',
    name: 'unique_timetable_schedule_lock',
    key: { deptCode: 1, level: 1, dayOfWeek: 1 },
    unique: true
  }
  assert.equal(indexMatches({
    name: expected.name,
    key: { deptCode: 1, dayOfWeek: 1, level: 1 },
    unique: true
  }, expected), false)
})

test('device key index verification requires unique user and device identity', () => {
  const expected = {
    collection: 'devicekeys',
    name: 'unique_user_device_key',
    key: { userId: 1, deviceId: 1 },
    unique: true
  }
  assert.equal(indexMatches({
    name: expected.name,
    key: { userId: 1, deviceId: 1 },
    unique: true
  }, expected), true)
  assert.equal(indexMatches({
    name: expected.name,
    key: { userId: 1, deviceId: 1 },
    unique: false
  }, expected), false)
})

test('device key-set index verification requires one state document per user', () => {
  const expected = {
    collection: 'devicekeysets',
    name: 'unique_device_key_set_user',
    key: { userId: 1 },
    unique: true
  }
  assert.equal(indexMatches({
    name: expected.name,
    key: { userId: 1 },
    unique: true
  }, expected), true)
  assert.equal(indexMatches({
    name: expected.name,
    key: { userId: 1 },
    unique: false
  }, expected), false)
})
