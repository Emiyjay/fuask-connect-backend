const REQUIRED_ENV = [
  'MONGODB_URI',
  'JWT_SECRET',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET'
]

function validateEnv(env = process.env) {
  const missing = REQUIRED_ENV.filter(name => !String(env[name] || '').trim())
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`)
  }

  const placeholderValue = REQUIRED_ENV.find(name => /replace_with|example\\.com|your[_ -]?(api|key|secret|cloud|domain)/i.test(String(env[name] || '')))
  if (placeholderValue) {
    throw new Error(`${placeholderValue} must be replaced with a real configured value.`)
  }

  if (String(env.JWT_SECRET).trim().length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters.')
  }

  if (/replace_with|change_me|changeme|example_secret|your_secret/i.test(env.JWT_SECRET)) {
    throw new Error('JWT_SECRET must be replaced with a unique production secret.')
  }

  const isProduction = env.NODE_ENV === 'production'
  if (isProduction && String(env.DEBUG || '').toLowerCase() === 'true') {
    throw new Error('DEBUG mode must remain disabled in production.')
  }
  const allowedOrigins = String(env.ALLOWED_ORIGINS || (isProduction ? '' : 'http://localhost:8081'))
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)

  if (!allowedOrigins.length) {
    throw new Error('ALLOWED_ORIGINS is required and must list the approved frontend origins.')
  }
  if (allowedOrigins.includes('*')) {
    throw new Error('ALLOWED_ORIGINS must not contain a wildcard.')
  }

  for (const origin of allowedOrigins) {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      throw new Error('ALLOWED_ORIGINS must contain valid origins only.')
    }
    if (parsed.origin !== origin || (isProduction && parsed.protocol !== 'https:')) {
      throw new Error('ALLOWED_ORIGINS must contain exact HTTPS origins in production.')
    }
  }

  let databaseUrl
  try {
    databaseUrl = new URL(env.MONGODB_URI)
  } catch {
    throw new Error('MONGODB_URI must be a valid MongoDB connection URL.')
  }
  if (!['mongodb:', 'mongodb+srv:'].includes(databaseUrl.protocol)) {
    throw new Error('MONGODB_URI must use mongodb:// or mongodb+srv://.')
  }
  if (isProduction) {
    if (!databaseUrl.username || !databaseUrl.password) {
      throw new Error('Production MONGODB_URI must use authenticated database credentials.')
    }
    if (['localhost', '127.0.0.1', '::1'].includes(databaseUrl.hostname)) {
      throw new Error('Production MONGODB_URI must not point to a local database.')
    }
  }

  return {
    isProduction,
    debugEnabled: !isProduction && String(env.DEBUG || '').toLowerCase() === 'true',
    port: Number(env.PORT || 5000),
    jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
    allowedOrigins
  }
}

module.exports = { validateEnv, REQUIRED_ENV }
