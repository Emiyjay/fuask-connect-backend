const FUASK_DEPARTMENTS = {
  'FUAS/CPC/CSE': { department: 'Cyber Security', faculty: 'Faculty of Computing', facultyCode: 'CPC', duration: 4 },
  'FUAS/CPC/SE':  { department: 'Software Engineering', faculty: 'Faculty of Computing', facultyCode: 'CPC', duration: 4 },
  'FUAS/CPC/CSC': { department: 'Computer Science', faculty: 'Faculty of Computing', facultyCode: 'CPC', duration: 4 },
  'FUAS/CPC/IT':  { department: 'Information Technology', faculty: 'Faculty of Computing', facultyCode: 'CPC', duration: 4 },
  'FUAS/MED/MBBS': { department: 'Medicine and Surgery', faculty: 'College of Medicine', facultyCode: 'MED', duration: 6 },
  'FUAS/MED/ANA': { department: 'Anatomy', faculty: 'College of Medicine', facultyCode: 'MED', duration: 5 },
  'FUAS/MED/PHY': { department: 'Physiology', faculty: 'College of Medicine', facultyCode: 'MED', duration: 5 },
  'FUAS/AHS/BMLS': { department: 'Medical Laboratory Science', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 5 },
  'FUAS/AHS/NS':  { department: 'Nursing Science', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 5 },
  'FUAS/AHS/RAD': { department: 'Radiography', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 5 },
  'FUAS/AHS/HIM': { department: 'Health Information Management', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 4 },
  'FUAS/AHS/DT': { department: 'Doctor of Physiotherapy', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 5 },
  'FUAS/AHS/CHS': { department: 'Community Health Science', faculty: 'Faculty of Allied Health Sciences', facultyCode: 'AHS', duration: 4 },
  'FUAS/PHAR/PHAR': { department: 'Doctor of Pharmacy', faculty: 'Faculty of Pharmaceutical Science', facultyCode: 'PHAR', duration: 6 },
  'FUAS/ERM/QS':  { department: 'Quantity Surveying', faculty: 'Faculty of Environmental Science', facultyCode: 'ERM', duration: 5 },
  'FUAS/ERM/ERM': { department: 'Environmental Resource Management', faculty: 'Faculty of Environmental Science', facultyCode: 'ERM', duration: 4 },
  'FUAS/SCI/BIOT': { department: 'Biotechnology', faculty: 'Faculty of Sciences', facultyCode: 'SCI', duration: 4 },
  'FUAS/SCI/MIC': { department: 'Microbiology', faculty: 'Faculty of Sciences', facultyCode: 'SCI', duration: 4 },
  'FUAS/SCI/ICH': { department: 'Industrial Chemistry', faculty: 'Faculty of Sciences', facultyCode: 'SCI', duration: 4 },
  'FUAS/ARCH/ARCH': { department: 'Architecture', faculty: 'Faculty of Architecture', facultyCode: 'ARCH', duration: 5 }
}

const ADMISSION_TYPES = Object.freeze({
  UTME: 'UTME',
  DIRECT_ENTRY: 'DIRECT_ENTRY',
  TRANSFER: 'TRANSFER'
})

// Only formats confirmed by the University/beta feedback belong here.
// The DE segment is currently confirmed for Cyber Security only.
const DIRECT_ENTRY_FORMATS = Object.freeze({
  'FUAS/CPC/CSE': true
})

function normalizeAdmissionType(value) {
  if (value === undefined || value === null || value === '') return ADMISSION_TYPES.UTME
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase().replace(/[ -]+/g, '_')
  if (normalized === 'DE') return ADMISSION_TYPES.DIRECT_ENTRY
  return Object.values(ADMISSION_TYPES).includes(normalized) ? normalized : null
}

function validateYearCode(yearCode) {
  if (!/^\\d{2}$/.test(yearCode)) return false
  const year = 2000 + Number(yearCode)
  return year >= 2025 && year <= new Date().getFullYear()
}

function validateMatric(matricNumber) {
  if (!matricNumber || typeof matricNumber !== 'string') {
    return { valid: false, error: 'Matric number is required' }
  }

  const cleaned = matricNumber.trim().toUpperCase()
  const parts = cleaned.split('/')
  if (parts[0] !== 'FUAS') {
    return { valid: false, error: 'Not a recognized FUASK matric number' }
  }

  const isDirectEntry = parts.length === 6 && parts[4] === 'DE'
  if (parts.length !== 5 && !isDirectEntry) {
    return { valid: false, error: 'Invalid matric format. Expected FUAS/XXX/XXX/YY/NNNN or a confirmed DE format' }
  }

  const key = `FUAS/${parts[1]}/${parts[2]}`
  const deptInfo = FUASK_DEPARTMENTS[key]
  if (!deptInfo) {
    return { valid: false, error: 'Unknown department code' }
  }

  if (isDirectEntry && !DIRECT_ENTRY_FORMATS[key]) {
    return { valid: false, error: 'The Direct Entry matriculation format for this department has not yet been confirmed by the University' }
  }

  const yearCode = parts[3]
  if (!validateYearCode(yearCode)) {
    return { valid: false, error: 'Invalid enrollment year code' }
  }

  const serial = parts[isDirectEntry ? 5 : 4]
  if (!/^\\d{4}$/.test(serial) || Number(serial) === 0) {
    return { valid: false, error: 'Invalid serial number' }
  }

  return {
    valid: true,
    matricNumber: cleaned,
    department: deptInfo.department,
    faculty: deptInfo.faculty,
    facultyCode: deptInfo.facultyCode,
    deptCode: parts[2],
    enrollmentYear: 2000 + Number(yearCode),
    programDuration: deptInfo.duration,
    admissionType: isDirectEntry ? ADMISSION_TYPES.DIRECT_ENTRY : ADMISSION_TYPES.UTME
  }
}

function buildMatricNumber({ serialNumber, enrollmentYear, facultyCode, deptCode, admissionType }) {
  if (typeof serialNumber !== 'string' || !/^[0-9]{4}$/.test(serialNumber) || Number(serialNumber) === 0) {
    return { valid: false, error: 'Enter a valid four-digit serial number' }
  }

  const year = Number(enrollmentYear)
  if (!Number.isInteger(year) || year < 2025 || year > new Date().getFullYear()) {
    return { valid: false, error: 'Select a valid enrollment year' }
  }

  if (typeof facultyCode !== 'string' || typeof deptCode !== 'string' || !isValidDepartmentFacultyPair(deptCode, facultyCode)) {
    return { valid: false, error: 'The selected faculty and department do not match a confirmed matriculation code' }
  }

  const normalizedType = normalizeAdmissionType(admissionType)
  if (!normalizedType) {
    return { valid: false, error: 'Select a supported admission category' }
  }
  if (normalizedType === ADMISSION_TYPES.TRANSFER) {
    return { valid: false, error: 'The University’s new matriculation format for transfer students has not yet been confirmed. Please contact the Registry.' }
  }

  const key = `FUAS/${facultyCode.trim().toUpperCase()}/${deptCode.trim().toUpperCase()}`
  if (normalizedType === ADMISSION_TYPES.DIRECT_ENTRY && !DIRECT_ENTRY_FORMATS[key]) {
    return { valid: false, error: 'The Direct Entry matriculation format for this department has not yet been confirmed by the University' }
  }

  const yearCode = String(year).slice(-2)
  const prefix = `${key}/${yearCode}`
  const number = normalizedType === ADMISSION_TYPES.DIRECT_ENTRY
    ? `${prefix}/DE/${serialNumber}`
    : `${prefix}/${serialNumber}`
  const validation = validateMatric(number)
  return validation.valid ? { valid: true, ...validation } : validation
}

function getDepartmentByCode(deptCode) {
  if (typeof deptCode !== 'string') return null
  const normalized = deptCode.trim().toUpperCase()
  const matchingKey = Object.keys(FUASK_DEPARTMENTS).find(key => key.endsWith(`/${normalized}`))
  if (!matchingKey) return null
  const info = FUASK_DEPARTMENTS[matchingKey]
  return { deptCode: normalized, ...info }
}

function getFacultyByCode(facultyCode) {
  if (typeof facultyCode !== 'string') return null
  const normalized = facultyCode.trim().toUpperCase()
  const entry = Object.values(FUASK_DEPARTMENTS).find(info => info.facultyCode === normalized)
  if (!entry) return null
  return { facultyCode: normalized, faculty: entry.faculty }
}

function isValidDepartmentFacultyPair(deptCode, facultyCode) {
  const department = getDepartmentByCode(deptCode)
  if (!department || typeof facultyCode !== 'string') return false
  return department.facultyCode === facultyCode.trim().toUpperCase()
}

module.exports = validateMatric
module.exports.FUASK_DEPARTMENTS = FUASK_DEPARTMENTS
module.exports.ADMISSION_TYPES = ADMISSION_TYPES
module.exports.getDepartmentByCode = getDepartmentByCode
module.exports.getFacultyByCode = getFacultyByCode
module.exports.isValidDepartmentFacultyPair = isValidDepartmentFacultyPair
module.exports.buildMatricNumber = buildMatricNumber
