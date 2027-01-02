const express = require('express')
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const cloudinary = require('../config/cloudinary')

const router = express.Router()

const {
  registrationLimiter,
  loginLimiter,
  verificationLimiter,
  resendOtpLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter
} = require('../middleware/authRateLimiters')

const User = require('../models/User')
const CloudinaryCleanupOutbox = require('../models/CloudinaryCleanupOutbox')
const { uploadField } = require('../middleware/upload')
const validateMatric = require('../utils/validateMatric')
const { buildMatricNumber } = require('../utils/validateMatric')
const validatePhone = require('../utils/validatePhone')
const validatePassword = require('../utils/validatePassword')
const { sendOTPEmail } = require('../utils/sendEmail')
const { syncStudentGroups, syncStaffGroups } = require('../utils/groupSync')
const { protect } = require('../middleware/auth')
const { getDepartmentByCode, getFacultyByCode } = require('../utils/validateMatric')
const validateEmail = require('../utils/validateEmail')
const { deleteUserData } = require('../utils/deleteUserData')
const { cloudinaryAsset } = require('../utils/cloudinaryAsset')
const { buildOtpResendReservation } = require('../utils/otpResendLimit')



function generateOTP() {
  return crypto.randomInt(100000, 1000000).toString()
}

async function issueOTP(user) {
  // Reserve an account-level send allowance atomically before sending. This
  // applies to registration retries and the dedicated resend endpoint alike.
  const reservation = buildOtpResendReservation()
  const reserved = await User.findOneAndUpdate(
    { _id: user._id, ...reservation.filter },
    reservation.update,
    { new: true }
  )
  if (!reserved) return false

  const otp = generateOTP()
  const otpHash = await bcrypt.hash(otp, 10)
  const expiry = new Date(Date.now() + 10 * 60 * 1000)

  // A failed email request must not overwrite a still-valid verification code.
  await sendOTPEmail(user.email, otp, user.displayName)

  user.verificationOTP = otpHash
  user.verificationOTPExpiry = expiry
  user.verificationOTPAttempts = 0
  await user.save()
  return true
}

async function issuePasswordResetOTP(user) {
  const otp = generateOTP()
  const otpHash = await bcrypt.hash(otp, 10)
  const expiry = new Date(Date.now() + 10 * 60 * 1000)

  await sendOTPEmail(user.email, otp, user.displayName, 'password-reset')
  user.passwordResetOTP = otpHash
  user.passwordResetOTPExpiry = expiry
  user.passwordResetOTPAttempts = 0
  await user.save()
}

function generateToken(user) {
  return jwt.sign({ id: user._id, role: user.role, tokenVersion: user.tokenVersion }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN
  })
}

router.post('/register/student', registrationLimiter, async (req, res) => {
  try {
    const { matricNumber, serialNumber, enrollmentYear, facultyCode, deptCode, admissionType, email, password, displayName } = req.body

    if (
      typeof email !== 'string' || !email.trim() ||
      typeof password !== 'string' || !password ||
      typeof displayName !== 'string' || !displayName.trim()
    ) {
      return res.status(400).json({ success: false, error: 'Valid email, password, and display name are required' })
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!validateEmail(normalizedEmail)) {
      return res.status(400).json({ success: false, error: 'Enter a valid email address' })
    }
    const passwordCheck = validatePassword(password)
    if (!passwordCheck.valid) {
      return res.status(400).json({ success: false, error: passwordCheck.error })
    }

    // Keep existing app versions working during the coordinated frontend rollout.
    // New clients submit components; legacy clients may submit a full matric number.
    const usesGeneratedNumber = serialNumber !== undefined || enrollmentYear !== undefined || facultyCode !== undefined || deptCode !== undefined
    const matricResult = usesGeneratedNumber
      ? buildMatricNumber({ serialNumber, enrollmentYear, facultyCode, deptCode, admissionType })
      : validateMatric(matricNumber)
    if (!matricResult.valid) {
      return res.status(400).json({ success: false, error: matricResult.error })
    }

    const [existingMatric, existingEmail] = await Promise.all([
      User.findOne({ matricNumber: matricResult.matricNumber }).select('+passwordHash'),
      User.findOne({ email: normalizedEmail }).select('+passwordHash')
    ])

    if (existingMatric || existingEmail) {
      const sameAccount = existingMatric && existingEmail &&
        existingMatric._id.equals(existingEmail._id) &&
        existingMatric.role === 'student' &&
        existingMatric.matricNumber === matricResult.matricNumber &&
        existingMatric.email === normalizedEmail

      if (sameAccount && !existingMatric.isVerified) {
        const passwordMatches = await bcrypt.compare(password, existingMatric.passwordHash)
        if (!passwordMatches) {
          return res.status(409).json({
            success: false,
            error: 'An unverified account already exists with these details. Use the original password or contact support.'
          })
        }

        const otpIssued = await issueOTP(existingMatric)
        if (!otpIssued) return res.status(429).json({ success: false, error: 'Please wait before requesting another verification code.' })
        return res.status(200).json({
          success: true,
          message: 'Your unverified account was found. A fresh verification code has been sent to your email.',
          data: { email: existingMatric.email, isVerified: false }
        })
      }

      return res.status(409).json({
        success: false,
        error: existingMatric?.isVerified || existingEmail?.isVerified
          ? 'This matric number or email is already registered'
          : 'These registration details are already in use. Use the email linked to the existing account or contact support.'
      })
    }

    const passwordHash = await bcrypt.hash(password, 12)
    const user = await User.create({
      matricNumber: matricResult.matricNumber,
      email: normalizedEmail,
      passwordHash,
      displayName,
      department: matricResult.department,
      faculty: matricResult.faculty,
      facultyCode: matricResult.facultyCode,
      deptCode: matricResult.deptCode,
      enrollmentYear: matricResult.enrollmentYear,
      programDuration: matricResult.programDuration,
      admissionType: matricResult.admissionType || 'UTME',
      role: 'student'
    })

    const otpIssued = await issueOTP(user)
    if (!otpIssued) return res.status(429).json({ success: false, error: 'Please wait before requesting another verification code.' })

    res.status(201).json({
      success: true,
      message: 'Account created! Check your email for the 6-digit verification code.',
      data: {
        id: user._id,
        displayName: user.displayName,
        profileImageUrl: user.profileImageUrl || null,
        email: user.email,
        matricNumber: user.matricNumber,
        department: user.department,
        level: user.level,
        isVerified: user.isVerified
      }
    })
  } catch (error) {
    console.error('Internal operation failed')
    if (error.code === 11000) {
      return res.status(409).json({ success: false, error: 'This matric number or email is already registered' })
    }
    res.status(500).json({
      success: false,
      error: 'Registration could not be completed. If your account was created, use Resend OTP instead of registering again.'
    })
  }
})

router.post('/register/staff', registrationLimiter, async (req, res) => {
  try {
    const { phoneNumber, email, password, displayName, deptCode, facultyCode } = req.body

    if (
      typeof email !== 'string' || !email.trim() ||
      typeof password !== 'string' || !password ||
      typeof displayName !== 'string' || !displayName.trim() ||
      typeof phoneNumber !== 'string' || !phoneNumber.trim()
    ) {
      return res.status(400).json({ success: false, error: 'Valid phone number, email, password, and display name are required' })
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!validateEmail(normalizedEmail)) {
      return res.status(400).json({ success: false, error: 'Enter a valid email address' })
    }
    const passwordCheck = validatePassword(password)
    if (!passwordCheck.valid) {
      return res.status(400).json({ success: false, error: passwordCheck.error })
    }

    const phoneResult = validatePhone(phoneNumber)
    if (!phoneResult.valid) {
      return res.status(400).json({ success: false, error: phoneResult.error })
    }

    if (!deptCode || typeof deptCode !== 'string') {
      return res.status(400).json({ success: false, error: 'Valid department code is required' })
    }

    const canonicalDepartment = getDepartmentByCode(deptCode)
    if (!canonicalDepartment) {
      return res.status(400).json({ success: false, error: 'Unknown department code' })
    }

    if (facultyCode && typeof facultyCode === 'string' && facultyCode.trim().toUpperCase() !== canonicalDepartment.facultyCode) {
      return res.status(400).json({ success: false, error: 'Department and faculty codes do not match' })
    }

    const [existingPhone, existingEmail] = await Promise.all([
      User.findOne({ phoneNumber: phoneResult.phoneNumber }).select('+passwordHash'),
      User.findOne({ email: normalizedEmail }).select('+passwordHash')
    ])

    if (existingPhone || existingEmail) {
      const sameAccount = existingPhone && existingEmail &&
        existingPhone._id.equals(existingEmail._id) &&
        existingPhone.role !== 'student' &&
        existingPhone.phoneNumber === phoneResult.phoneNumber &&
        existingPhone.email === normalizedEmail

      if (sameAccount && !existingPhone.isVerified) {
        const passwordMatches = await bcrypt.compare(password, existingPhone.passwordHash)
        if (!passwordMatches) {
          return res.status(409).json({ success: false, error: 'An unverified account already exists. Use the original password or contact support.' })
        }
        const otpIssued = await issueOTP(existingPhone)
        if (!otpIssued) return res.status(429).json({ success: false, error: 'Please wait before requesting another verification code.' })
        return res.status(200).json({
          success: true,
          message: 'Your unverified account was found. A fresh verification code has been sent to your email.',
          data: { email: existingPhone.email, isVerified: false }
        })
      }

      return res.status(409).json({
        success: false,
        error: 'This phone number or email is already registered'
      })
    }

    const passwordHash = await bcrypt.hash(password, 12)
    const user = await User.create({
      phoneNumber: phoneResult.phoneNumber,
      email: normalizedEmail,
      passwordHash,
      displayName,
      department: canonicalDepartment.department,
      faculty: canonicalDepartment.faculty,
      facultyCode: canonicalDepartment.facultyCode,
      deptCode: canonicalDepartment.deptCode,
      role: 'lecturer'
    })

    const otpIssued = await issueOTP(user)
    if (!otpIssued) return res.status(429).json({ success: false, error: 'Please wait before requesting another verification code.' })

    res.status(201).json({
      success: true,
      message: 'Account created! Check your email for the 6-digit verification code.',
      data: {
        id: user._id,
        displayName: user.displayName,
        profileImageUrl: user.profileImageUrl || null,
        email: user.email,
        role: user.role,
        department: user.department,
        isVerified: user.isVerified
      }
    })
  } catch (error) {
    console.error('Internal operation failed')
    if (error.code === 11000) {
      return res.status(409).json({ success: false, error: 'This phone number or email is already registered' })
    }
    res.status(500).json({
      success: false,
      error: 'Registration could not be completed. If your account was created, use Resend OTP instead of registering again.'
    })
  }
})

router.post('/verify', verificationLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body
    if (typeof email !== 'string' || !validateEmail(email) || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ success: false, error: 'Email and OTP are required' })
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+verificationOTP +verificationOTPExpiry +verificationOTPAttempts')
    if (!user || user.isVerified) {
      return res.status(400).json({
        success: false,
        error: 'Unable to verify account. Check your email and code, or request a new code.'
      })
    }
    if ((user.verificationOTPAttempts || 0) >= 5) {
      return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new verification code.' })
    }
    if (!user.verificationOTP || !user.verificationOTPExpiry || new Date() > user.verificationOTPExpiry) {
      return res.status(400).json({ success: false, error: 'OTP expired. Please request a new one' })
    }

    const verificationOTPHash = user.verificationOTP
    const match = await bcrypt.compare(otp, verificationOTPHash)
    if (!match) {
      const attemptUpdate = await User.findOneAndUpdate(
        {
          _id: user._id,
          isVerified: false,
          verificationOTP: verificationOTPHash,
          verificationOTPExpiry: { $gt: new Date() },
          $or: [
            { verificationOTPAttempts: { $lt: 5 } },
            { verificationOTPAttempts: { $exists: false } }
          ]
        },
        { $inc: { verificationOTPAttempts: 1 } },
        { new: true }
      )

      if (!attemptUpdate) {
        const latestUser = await User.findOne({ _id: user._id }).select('+verificationOTPAttempts')
        if (latestUser && (latestUser.verificationOTPAttempts || 0) >= 5) {
          return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new verification code.' })
        }
        return res.status(400).json({ success: false, error: 'Invalid or expired OTP' })
      }
      return res.status(400).json({ success: false, error: 'Invalid OTP' })
    }

    const verifiedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        isVerified: false,
        verificationOTP: verificationOTPHash,
        verificationOTPExpiry: { $gt: new Date() },
        $or: [
          { verificationOTPAttempts: { $lt: 5 } },
          { verificationOTPAttempts: { $exists: false } }
        ]
      },
      {
        $set: { isVerified: true, verificationOTPAttempts: 0 },
        $unset: { verificationOTP: 1, verificationOTPExpiry: 1 }
      },
      { new: true, runValidators: true }
    )

    if (!verifiedUser) {
      const latestUser = await User.findOne({ _id: user._id }).select('+verificationOTPAttempts')
      if (latestUser && (latestUser.verificationOTPAttempts || 0) >= 5) {
        return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new verification code.' })
      }
      return res.status(400).json({ success: false, error: 'OTP is invalid, expired, or has already been used' })
    }

    const account = verifiedUser

    // Group provisioning must not strand an already-verified user outside the app.
    // Keep verification and session creation successful; log provisioning failures for repair.
    try {
      if (account.role === 'student') {
        await syncStudentGroups(account)
      } else {
        await syncStaffGroups(account)
      }
    } catch (groupSyncError) {
      console.error('Internal operation failed')
    }

    const token = generateToken(account)

    res.status(200).json({
      success: true,
      message: 'Account verified! Welcome to FUASK Connect.',
      token,
      data: {
        id: account._id,
        displayName: account.displayName,
        role: account.role,
        department: account.department,
        level: account.level
      }
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Verification failed' })
  }
})

router.post('/resend-otp', resendOtpLimiter, async (req, res) => {
  try {
    const { email } = req.body
    if (typeof email !== 'string' || !validateEmail(email)) {
      return res.status(400).json({ success: false, error: 'Email is required' })
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() })

    if (user && !user.isVerified) {
      await issueOTP(user)
    }

    // Keep the response identical for unknown, verified, and pending accounts.
    res.status(200).json({
      success: true,
      message: 'If an unverified account exists for that email, a new code may be sent. Check your inbox and spam folder.'
    })
  } catch (error) {
    console.error('Internal operation failed')
    // Match the unknown/verified-account response even when the mail provider fails.
    res.status(200).json({
      success: true,
      message: 'If an unverified account exists for that email, a new code may be sent. Check your inbox and spam folder.'
    })
  }
})

// LOGIN: accepts matric number, email, OR phone number as "identifier"
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { identifier, password } = req.body
    if (typeof identifier !== 'string' || !identifier.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, error: 'Matric number/email and password are required' })
    }

    const cleaned = identifier.trim()
    const user = await User.findOne({
      $or: [
        { email: cleaned.toLowerCase() },
        { matricNumber: cleaned.toUpperCase() },
        { phoneNumber: cleaned }
      ]
    }).select('+passwordHash')

    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' })
    }

    const match = await bcrypt.compare(password, user.passwordHash)
    if (!match) {
      return res.status(401).json({ success: false, error: 'Invalid credentials' })
    }

    if (!user.isVerified) {
      return res.status(403).json({ success: false, error: 'Please verify your email before logging in' })
    }

    if (user.accountStatus !== 'active') {
      return res.status(403).json({
        success: false,
        error: `Access denied. Your account status is: ${user.accountStatus}. Contact your department for help.`
      })
    }

    if (user.role === 'student' && user.isGraduated) {
      return res.status(403).json({
        success: false,
        error: 'Your program duration has concluded. Student access has ended. Contact the registrar for alumni access.'
      })
    }

    user.lastActive = new Date()
    await user.save()

    // Reconcile academic groups for existing verified accounts during login.
    // This is idempotent and also repairs outdated faculty group names.
    try {
      if (user.role === 'student') {
        await syncStudentGroups(user)
      } else {
        await syncStaffGroups(user)
      }
    } catch (syncError) {
      console.error('Internal operation failed')
    }

    const token = generateToken(user)

    res.status(200).json({
      success: true,
      message: 'Login successful. Welcome back!',
      token,
      data: {
        id: user._id,
        displayName: user.displayName,
        role: user.role,
        department: user.department,
        level: user.level
      }
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Login failed' })
  }
})

router.post('/logout', protect, async (req, res) => {
  try {
    req.user.tokenVersion += 1
    await req.user.save()
    res.status(200).json({ success: true, message: 'Logged out from all devices' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Logout failed' })
  }
})

router.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  try {
    const { email } = req.body
    if (typeof email !== 'string' || !validateEmail(email)) {
      return res.status(400).json({ success: false, error: 'Email is required' })
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() })
    if (user) {
      await issuePasswordResetOTP(user)
    }

    res.status(200).json({ success: true, message: 'If that email is registered, a reset code may be sent. If it does not arrive, check your spam folder or try again later.' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(200).json({ success: true, message: 'If that email is registered, a reset code may be sent. If it does not arrive, check your spam folder or try again later.' })
  }
})

router.post('/reset-password', resetPasswordLimiter, async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body
    if (typeof email !== 'string' || !validateEmail(email) || typeof otp !== 'string' || !/^\d{6}$/.test(otp) || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ success: false, error: 'email, otp, and newPassword are required' })
    }

    const passwordCheck = validatePassword(newPassword)
    if (!passwordCheck.valid) {
      return res.status(400).json({ success: false, error: passwordCheck.error })
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordResetOTP +passwordResetOTPExpiry +passwordResetOTPAttempts')
    if (!user || !user.passwordResetOTP || !user.passwordResetOTPExpiry || new Date() > user.passwordResetOTPExpiry) {
      return res.status(400).json({ success: false, error: 'Invalid or expired code' })
    }
    if ((user.passwordResetOTPAttempts || 0) >= 5) {
      return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new reset code.' })
    }

    const passwordResetOTPHash = user.passwordResetOTP
    const match = await bcrypt.compare(otp, passwordResetOTPHash)
    if (!match) {
      const attemptUpdate = await User.findOneAndUpdate(
        {
          _id: user._id,
          passwordResetOTP: passwordResetOTPHash,
          passwordResetOTPExpiry: { $gt: new Date() },
          $or: [
            { passwordResetOTPAttempts: { $lt: 5 } },
            { passwordResetOTPAttempts: { $exists: false } }
          ]
        },
        { $inc: { passwordResetOTPAttempts: 1 } },
        { new: true }
      )

      if (!attemptUpdate) {
        const latestUser = await User.findOne({ _id: user._id }).select('+passwordResetOTPAttempts')
        if (latestUser && (latestUser.passwordResetOTPAttempts || 0) >= 5) {
          return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new reset code.' })
        }
        return res.status(400).json({ success: false, error: 'Invalid or expired code' })
      }
      return res.status(400).json({ success: false, error: 'Invalid or expired code' })
    }

    const passwordHash = await bcrypt.hash(newPassword, 12)
    const resetUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        passwordResetOTP: passwordResetOTPHash,
        passwordResetOTPExpiry: { $gt: new Date() },
        $or: [
          { passwordResetOTPAttempts: { $lt: 5 } },
          { passwordResetOTPAttempts: { $exists: false } }
        ]
      },
      {
        $set: { passwordHash, passwordResetOTPAttempts: 0 },
        $unset: { passwordResetOTP: 1, passwordResetOTPExpiry: 1 },
        $inc: { tokenVersion: 1 }
      },
      { new: true, runValidators: true }
    )

    if (!resetUser) {
      const latestUser = await User.findOne({ _id: user._id }).select('+passwordResetOTPAttempts')
      if (latestUser && (latestUser.passwordResetOTPAttempts || 0) >= 5) {
        return res.status(429).json({ success: false, error: 'Too many incorrect codes. Request a new reset code.' })
      }
      return res.status(400).json({ success: false, error: 'Invalid or expired code' })
    }

    res.status(200).json({ success: true, message: 'Password reset successful. Please log in with your new password.' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to reset password' })
  }
})

router.patch('/fcm-token', protect, async (req, res) => {
  try {
    const { fcmToken } = req.body
    if (!fcmToken) {
      return res.status(400).json({ success: false, error: 'fcmToken is required' })
    }
    req.user.fcmToken = fcmToken
    await req.user.save()
    res.status(200).json({ success: true, message: 'Push token registered' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to register push token' })
  }
})

router.delete('/account', protect, async (req, res) => {
  try {
    const { password, confirmation } = req.body || {}
    if (confirmation !== 'DELETE' || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        error: 'Enter your password and the word DELETE to confirm account deletion.'
      })
    }

    const account = await User.findById(req.user._id).select('+passwordHash')
    if (!account || !(await bcrypt.compare(password, account.passwordHash))) {
      return res.status(401).json({ success: false, error: 'Account confirmation failed.' })
    }

    const result = await deleteUserData(account._id)
    return res.status(200).json({
      success: true,
      message: result.queuedAssetCleanup + result.unresolvedAssetUrls === 0
        ? 'Your account and associated personal data have been deleted.'
        : 'Your account data was deleted. Uploaded-file deletion has been queued for background cleanup.',
      uploadedAssetCleanupPending: result.queuedAssetCleanup + result.unresolvedAssetUrls
    })
  } catch {
    console.error('Account deletion failed; personal data deletion requires administrator review.')
    return res.status(500).json({
      success: false,
      error: 'Account deletion could not be completed. Please contact support before retrying.'
    })
  }
})


router.patch('/profile-photo', protect, ...uploadField('avatar', 'fuask-connect/profile-photos', { imagesOnly: true }), async (req, res) => {
  const uploadedAsset = cloudinaryAsset(req.file?.path)
  const newPublicId = req.file?.cloudinaryPublicId || uploadedAsset?.publicId
  if (!req.file?.path || !newPublicId) {
    return res.status(400).json({ success: false, error: 'A valid profile image is required.' })
  }

  const session = await mongoose.startSession()
  try {
    let profileImageUrl = null
    await session.withTransaction(async () => {
      const account = await User.findById(req.user._id).session(session)
      if (!account) {
        const error = new Error('Account not found')
        error.statusCode = 404
        throw error
      }

      const oldAsset = cloudinaryAsset(account.profileImageUrl)
      if (oldAsset && oldAsset.publicId !== newPublicId) {
        const assetKey = oldAsset.resourceType + ':' + oldAsset.publicId
        await CloudinaryCleanupOutbox.updateOne(
          { assetKey },
          {
            $setOnInsert: {
              assetKey,
              publicId: oldAsset.publicId,
              resourceType: oldAsset.resourceType,
              status: 'pending',
              attempts: 0,
              maxAttempts: 8,
              nextAttemptAt: new Date()
            }
          },
          { upsert: true, session }
        )
      }

      account.profileImageUrl = req.file.path
      await account.save({ session })
      profileImageUrl = account.profileImageUrl
    })

    return res.status(200).json({
      success: true,
      message: 'Profile photo updated.',
      data: { profileImageUrl }
    })
  } catch (error) {
    try {
      const cleanup = await cloudinary.uploader.destroy(newPublicId, { resource_type: 'image' })
      if (!['ok', 'not found'].includes(String(cleanup?.result || '').toLowerCase())) {
        throw new Error('Cloudinary did not confirm cleanup')
      }
    } catch {
      const assetKey = 'image:' + newPublicId
      try {
        await CloudinaryCleanupOutbox.updateOne(
          { assetKey },
          {
            $setOnInsert: {
              assetKey,
              publicId: newPublicId,
              resourceType: 'image',
              status: 'pending',
              attempts: 0,
              maxAttempts: 8,
              nextAttemptAt: new Date()
            }
          },
          { upsert: true }
        )
      } catch {
        console.error('Profile image cleanup could not be queued.')
      }
    }
    if (error.statusCode === 404) return res.status(404).json({ success: false, error: 'Account not found.' })
    console.error('Profile photo update failed.')
    return res.status(500).json({ success: false, error: 'Could not update your profile photo.' })
  } finally {
    await session.endSession()
  }
})

router.get('/me', protect, async (req, res) => {
  try {
    // Always expose the canonical faculty label derived from the verified faculty code.
    // This repairs legacy profile records without changing their IDs or academic grouping.
    const canonicalFaculty = getFacultyByCode(req.user.facultyCode)
    if (canonicalFaculty && req.user.faculty !== canonicalFaculty.faculty) {
      req.user.faculty = canonicalFaculty.faculty
      await req.user.save()
    }

    const user = req.user
    res.status(200).json({
      success: true,
      data: {
        id: user._id,
        displayName: user.displayName,
        profileImageUrl: user.profileImageUrl || null,
        email: user.email,
        phoneNumber: user.phoneNumber || null,
        matricNumber: user.matricNumber || null,
        department: user.department || null,
        faculty: user.faculty || null,
        facultyCode: user.facultyCode || null,
        deptCode: user.deptCode || null,
        enrollmentYear: user.enrollmentYear || null,
        programDuration: user.programDuration || null,
        admissionType: user.admissionType || null,
        role: user.role,
        accountStatus: user.accountStatus,
        isVerified: user.isVerified,
        level: user.level,
        isGraduated: user.isGraduated,
        createdAt: user.createdAt
      }
    })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Could not load your profile' })
  }
})

module.exports = router
