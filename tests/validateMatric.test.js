const test = require('node:test')
const assert = require('node:assert/strict')
const validateMatric = require('../utils/validateMatric')
const { buildMatricNumber } = require('../utils/validateMatric')

test('generates a canonical matric number from selected academic details', () => {
  const result = buildMatricNumber({
    serialNumber: '0001',
    enrollmentYear: new Date().getFullYear(),
    facultyCode: 'CPC',
    deptCode: 'CSE'
  })
  assert.equal(result.valid, true)
  assert.equal(result.matricNumber, `FUAS/CPC/CSE/${String(new Date().getFullYear()).slice(-2)}/0001`)
  assert.equal(result.department, 'Cyber Security')
  assert.equal(result.faculty, 'Faculty of Computing')
})

test('rejects serial number 0000', () => {
  const result = buildMatricNumber({ serialNumber: '0000', enrollmentYear: new Date().getFullYear(), facultyCode: 'CPC', deptCode: 'CSE' })
  assert.equal(result.valid, false)
})

test('rejects malformed serial numbers', () => {
  for (const serialNumber of ['1', '001', '00001', 'AB01', '']) {
    assert.equal(buildMatricNumber({ serialNumber, enrollmentYear: new Date().getFullYear(), facultyCode: 'CPC', deptCode: 'CSE' }).valid, false)
  }
})

test('rejects a department paired with the wrong faculty', () => {
  const result = buildMatricNumber({ serialNumber: '0001', enrollmentYear: new Date().getFullYear(), facultyCode: 'SCI', deptCode: 'CSE' })
  assert.equal(result.valid, false)
})

test('rejects unknown or unconfirmed department codes', () => {
  const result = buildMatricNumber({ serialNumber: '0001', enrollmentYear: new Date().getFullYear(), facultyCode: 'AGR', deptCode: 'ANI' })
  assert.equal(result.valid, false)
})

test('rejects future and invalid enrollment years', () => {
  for (const enrollmentYear of [new Date().getFullYear() + 1, 2024, 1999, 'not-a-year']) {
    assert.equal(buildMatricNumber({ serialNumber: '0001', enrollmentYear, facultyCode: 'CPC', deptCode: 'CSE' }).valid, false)
  }
})

test('continues to validate full matric numbers using the canonical validator', () => {
  const result = validateMatric(`FUAS/CPC/CSE/${String(new Date().getFullYear()).slice(-2)}/0001`)
  assert.equal(result.valid, true)
})

test('accepts the first supported admission year, 2025', () => {
  const result = buildMatricNumber({ serialNumber: '0001', enrollmentYear: 2025, facultyCode: 'CPC', deptCode: 'CSE' })
  assert.equal(result.valid, true)
  assert.equal(result.enrollmentYear, 2025)
})

test('rejects matric numbers issued before 2025', () => {
  const result = validateMatric('FUAS/CPC/CSE/24/0001')
  assert.equal(result.valid, false)
})


test('generates the confirmed Cyber Security Direct Entry format', () => {
  const result = buildMatricNumber({
    serialNumber: '0002',
    enrollmentYear: 2026,
    facultyCode: 'CPC',
    deptCode: 'CSE',
    admissionType: 'DIRECT_ENTRY'
  })
  assert.equal(result.valid, true)
  assert.equal(result.matricNumber, 'FUAS/CPC/CSE/26/DE/0002')
  assert.equal(result.admissionType, 'DIRECT_ENTRY')
  assert.equal(validateMatric('FUAS/CPC/CSE/26/DE/0002').valid, true)
})

test('generates confirmed Allied Health standard matric formats', () => {
  const physiotherapy = buildMatricNumber({
    serialNumber: '0007',
    enrollmentYear: 2026,
    facultyCode: 'AHS',
    deptCode: 'DT'
  })
  const communityHealth = buildMatricNumber({
    serialNumber: '0012',
    enrollmentYear: 2026,
    facultyCode: 'AHS',
    deptCode: 'CHS'
  })

  assert.equal(physiotherapy.valid, true)
  assert.equal(physiotherapy.matricNumber, 'FUAS/AHS/DT/26/0007')
  assert.equal(physiotherapy.department, 'Doctor of Physiotherapy')
  assert.equal(communityHealth.valid, true)
  assert.equal(communityHealth.matricNumber, 'FUAS/AHS/CHS/26/0012')
  assert.equal(communityHealth.department, 'Community Health Science')
})

test('rejects Direct Entry formats that have not been confirmed for a department', () => {
  const result = buildMatricNumber({
    serialNumber: '0002',
    enrollmentYear: 2026,
    facultyCode: 'AHS',
    deptCode: 'DT',
    admissionType: 'DIRECT_ENTRY'
  })
  assert.equal(result.valid, false)
  assert.match(result.error, /not yet been confirmed/)
  assert.equal(validateMatric('FUAS/AHS/DT/26/DE/0002').valid, false)
})

test('does not invent a transfer matriculation format', () => {
  const result = buildMatricNumber({
    serialNumber: '0002',
    enrollmentYear: 2026,
    facultyCode: 'CPC',
    deptCode: 'CSE',
    admissionType: 'TRANSFER'
  })
  assert.equal(result.valid, false)
  assert.match(result.error, /transfer students has not yet been confirmed/)
})

test('rejects unsupported admission categories', () => {
  const result = buildMatricNumber({
    serialNumber: '0002',
    enrollmentYear: 2026,
    facultyCode: 'CPC',
    deptCode: 'CSE',
    admissionType: 'SPECIAL'
  })
  assert.equal(result.valid, false)
})
