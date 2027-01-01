const test = require('node:test')
const assert = require('node:assert/strict')
const { validateEnv } = require('../config/env')

const valid = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb+srv://fuask_user:strong-password@cluster.example.mongodb.net/fuask',
  JWT_SECRET: 'a-unique-production-signing-secret-with-32-plus-characters',
  RESEND_API_KEY: 're_test_key',
  EMAIL_FROM: 'FUASK Connect <noreply@fuask.edu.ng>',
  CLOUDINARY_CLOUD_NAME: 'fuask',
  CLOUDINARY_API_KEY: '123456789',
  CLOUDINARY_API_SECRET: 'cloudinary-test-secret',
  ALLOWED_ORIGINS: 'https://emiyjay.com.ng'
}

test('startup validation accepts complete production configuration', () => {
  const config = validateEnv(valid)
  assert.equal(config.isProduction, true)
  assert.deepEqual(config.allowedOrigins, ['https://emiyjay.com.ng'])
})

test('startup validation rejects missing critical environment variables', () => {
  const env = { ...valid }
  delete env.MONGODB_URI
  assert.throws(() => validateEnv(env), /MONGODB_URI/)
})

test('startup validation rejects weak JWT secrets and wildcard CORS', () => {
  assert.throws(() => validateEnv({ ...valid, JWT_SECRET: 'short' }), /32 characters/)
  assert.throws(() => validateEnv({ ...valid, ALLOWED_ORIGINS: '*' }), /wildcard/)
})

test('production debug mode is rejected', () => {
  assert.throws(() => validateEnv({ ...valid, DEBUG: 'true' }), /DEBUG mode must remain disabled/)
})

test('production database configuration requires credentials and rejects local hosts', () => {
  assert.throws(() => validateEnv({ ...valid, MONGODB_URI: 'mongodb://localhost:27017/fuask' }), /authenticated database credentials/)
  assert.throws(() => validateEnv({ ...valid, MONGODB_URI: 'mongodb://user:pass@localhost:27017/fuask' }), /local database/)
})

test('development uses a localhost CORS fallback while production does not', () => {
  const development = validateEnv({ ...valid, NODE_ENV: 'development', MONGODB_URI: 'mongodb://localhost:27017/fuask', JWT_SECRET: 'a-development-secret-that-is-at-least-32-characters-long', ALLOWED_ORIGINS: '' })
  assert.deepEqual(development.allowedOrigins, ['http://localhost:8081'])
  assert.throws(() => validateEnv({ ...valid, ALLOWED_ORIGINS: '' }), /ALLOWED_ORIGINS/)
})
