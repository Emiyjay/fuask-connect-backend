const test = require('node:test')
const assert = require('node:assert/strict')
const validateEmail = require('../utils/validateEmail')

test('accepts ordinary and plus-addressed email addresses', () => {
  for (const email of ['student@example.com', 'John.Sani+fuask@gmail.com', 'name_1@sub.example.ng']) {
    assert.equal(validateEmail(email), true, email)
  }
})

test('rejects malformed email addresses', () => {
  for (const email of [
    '', '   ', 'plain-text', '@example.com', 'student@',
    'student@example', 'student..name@example.com',
    '.student@example.com', 'student.@example.com',
    'student @example.com', 'student@-example.com',
    'student@example-.com', 'student@example..com',
    'student@example.c', 'student@@example.com'
  ]) {
    assert.equal(validateEmail(email), false, String(email))
  }
})

test('rejects non-string and excessively long email values', () => {
  assert.equal(validateEmail(null), false)
  assert.equal(validateEmail({ address: 'student@example.com' }), false)
  assert.equal(validateEmail(`${'a'.repeat(65)}@example.com`), false)
  assert.equal(validateEmail(`${'a'.repeat(245)}@example.com`), false)
})
