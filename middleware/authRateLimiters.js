const rateLimit = require('express-rate-limit')

function createAuthLimiter(windowMs, limit, message) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: message }
  })
}

// Separate counters prevent attempts on one endpoint from consuming another endpoint's allowance.
const registrationLimiter = createAuthLimiter(
  60 * 60 * 1000,
  5,
  'Too many registration attempts. Please try again in an hour.'
)

const loginLimiter = createAuthLimiter(
  60 * 1000,
  5,
  'Too many login attempts. Please wait one minute and try again.'
)

const verificationLimiter = createAuthLimiter(
  60 * 1000,
  5,
  'Too many verification attempts. Please wait one minute and try again.'
)

const resendOtpLimiter = createAuthLimiter(
  60 * 60 * 1000,
  3,
  'Too many code requests. Please wait one hour before requesting another.'
)

const forgotPasswordLimiter = createAuthLimiter(
  60 * 60 * 1000,
  3,
  'Too many password-reset requests. Please wait one hour and try again.'
)

const resetPasswordLimiter = createAuthLimiter(
  60 * 1000,
  5,
  'Too many password-reset attempts. Please wait one minute and try again.'
)

module.exports = {
  registrationLimiter,
  loginLimiter,
  verificationLimiter,
  resendOtpLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter
}
