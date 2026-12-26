const SESSION_START_MONTH = 9
const SUPPORTED_LEVELS = new Set(['100L', '200L', '300L', '400L', '500L', '600L'])

function getCurrentSessionYear() {
  const now = new Date()
  const currentMonth = now.getMonth() + 1
  const currentCalendarYear = now.getFullYear()
  if (currentMonth < SESSION_START_MONTH) {
    return currentCalendarYear - 1
  }
  return currentCalendarYear
}

function getCurrentLevel(enrollmentYear) {
  const sessionYear = getCurrentSessionYear()
  const yearsElapsed = sessionYear - enrollmentYear
  if (yearsElapsed < 0) return null
  const level = 100 + (yearsElapsed * 100)
  const label = `${level}L`
  return SUPPORTED_LEVELS.has(label) ? label : null
}

function getSessionLabel() {
  const startYear = getCurrentSessionYear()
  return `${startYear}/${startYear + 1}`
}

// Reverse of getCurrentLevel — reject malformed or unsupported level labels.
function getEnrollmentYearForLevel(levelLabel) {
  if (typeof levelLabel !== 'string' || !SUPPORTED_LEVELS.has(levelLabel)) return null
  const levelNumber = Number(levelLabel.slice(0, -1))
  const yearsElapsed = (levelNumber - 100) / 100
  return getCurrentSessionYear() - yearsElapsed
}

module.exports = {
  getCurrentLevel,
  getCurrentSessionYear,
  getSessionLabel,
  getEnrollmentYearForLevel,
  SUPPORTED_LEVELS
}
