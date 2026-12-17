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

// Each limiter has its own counter so activity on one auth route does not
// consume the allowance for another route.
const registrationLimiter = createAuthLimiter(
  60 * 60 * 1000,
  5,
  'Too many registration attempts. Please try again in an hour.'
)

const loginLimiter = createAuthLimiter(
  15 * 60 * 1000,
  10,
  'Too many login attempts. Please wait 15 minutes and try again.'
)

const verificationLimiter = createAuthLimiter(
  15 * 60 * 1000,
  10,
  'Too many verification attempts. Please wait 15 minutes and try again.'
)

const resendOtpLimiter = createAuthLimiter(
  15 * 60 * 1000,
  3,
  'Too many code requests. Please wait 15 minutes before requesting another.'
)

const forgotPasswordLimiter = createAuthLimiter(
  15 * 60 * 1000,
  3,
  'Too many password-reset requests. Please wait 15 minutes and try again.'
)

const resetPasswordLimiter = createAuthLimiter(
  15 * 60 * 1000,
  10,
  'Too many password-reset attempts. Please wait 15 minutes and try again.'
)

module.exports = {
  registrationLimiter,
  loginLimiter,
  verificationLimiter,
  resendOtpLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter
}
