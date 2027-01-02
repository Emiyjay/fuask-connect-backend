function buildCurrentUserProfile(user) {
  return {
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
}

module.exports = { buildCurrentUserProfile }
