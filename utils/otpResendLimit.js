const RESEND_WINDOW_MS = 60 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000
const MAX_RESENDS_PER_WINDOW = 3

function buildOtpResendReservation(now = new Date()) {
  const windowStart = new Date(now.getTime() - RESEND_WINDOW_MS)
  const cooldownCutoff = new Date(now.getTime() - RESEND_COOLDOWN_MS)
  const resetWindow = {
    $lte: [
      { $ifNull: ['$verificationOTPResendWindowStartedAt', new Date(0)] },
      windowStart
    ]
  }

  return {
    filter: {
      isVerified: false,
      $expr: {
        $and: [
          {
            $or: [
              resetWindow,
              {
                $lt: [
                  { $ifNull: ['$verificationOTPResendCount', 0] },
                  MAX_RESENDS_PER_WINDOW
                ]
              }
            ]
          },
          {
            $lte: [
              { $ifNull: ['$verificationOTPLastSentAt', new Date(0)] },
              cooldownCutoff
            ]
          }
        ]
      }
    },
    update: [{
      $set: {
        verificationOTPResendWindowStartedAt: {
          $cond: [resetWindow, now, '$verificationOTPResendWindowStartedAt']
        },
        verificationOTPResendCount: {
          $cond: [
            resetWindow,
            1,
            { $add: [{ $ifNull: ['$verificationOTPResendCount', 0] }, 1] }
          ]
        },
        verificationOTPLastSentAt: now
      }
    }]
  }
}

module.exports = {
  RESEND_WINDOW_MS,
  RESEND_COOLDOWN_MS,
  MAX_RESENDS_PER_WINDOW,
  buildOtpResendReservation
}
