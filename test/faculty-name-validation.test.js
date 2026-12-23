const test = require('node:test')
const assert = require('node:assert/strict')
const validateMatric = require('../utils/validateMatric')
const { getFacultyByCode } = require('../utils/validateMatric')

const canonicalFacultyCases = [
  { facultyCode: 'CPC', faculty: 'Faculty of Computing', matric: 'FUAS/CPC/CSE/25/0001' },
  { facultyCode: 'SCI', faculty: 'Faculty of Sciences', matric: 'FUAS/SCI/BIOT/25/0002' },
  { facultyCode: 'ERM', faculty: 'Faculty of Environmental Science', matric: 'FUAS/ERM/ERM/25/0003' },
  { facultyCode: 'ARCH', faculty: 'Faculty of Architecture', matric: 'FUAS/ARCH/ARCH/25/0004' },
  { facultyCode: 'MED', faculty: 'College of Medicine', matric: 'FUAS/MED/MBBS/25/0005' },
  { facultyCode: 'AHS', faculty: 'Faculty of Allied Health Sciences', matric: 'FUAS/AHS/NS/25/0006' },
  { facultyCode: 'PHAR', faculty: 'Faculty of Pharmaceutical Science', matric: 'FUAS/PHAR/PHAR/25/0007' }
]

for (const item of canonicalFacultyCases) {
  test(`faculty code ${item.facultyCode} resolves to its canonical name`, () => {
    assert.deepEqual(getFacultyByCode(item.facultyCode), {
      facultyCode: item.facultyCode,
      faculty: item.faculty
    })

    const result = validateMatric(item.matric)
    assert.equal(result.valid, true)
    assert.equal(result.facultyCode, item.facultyCode)
    assert.equal(result.faculty, item.faculty)
  })
}

test('unknown faculty codes are not silently assigned to a faculty', () => {
  assert.equal(getFacultyByCode('UNKNOWN'), null)
})

test('all registered Medicine departments use College of Medicine', () => {
  for (const dept of ['MBBS', 'ANA', 'PHY']) {
    const result = validateMatric(`FUAS/MED/${dept}/25/0010`)
    assert.equal(result.valid, true)
    assert.equal(result.faculty, 'College of Medicine')
  }
})

test('all registered Environmental Science departments use the canonical faculty name', () => {
  for (const dept of ['QS', 'ERM']) {
    const result = validateMatric(`FUAS/ERM/${dept}/25/0011`)
    assert.equal(result.valid, true)
    assert.equal(result.faculty, 'Faculty of Environmental Science')
  }
})

test('matric validation rejects future years, zero serials, and malformed segments', () => {
  const futureYear = String((new Date().getFullYear() + 1) % 100).padStart(2, '0')
  assert.equal(validateMatric(`FUAS/CPC/CSE/${futureYear}/0001`).valid, false)
  assert.equal(validateMatric('FUAS/CPC/CSE/25/0000').valid, false)
  assert.equal(validateMatric('FUAS/CPC/CSE/2/0001').valid, false)
  assert.equal(validateMatric('FUAS/XXX/YYY/25/0001').valid, false)
})
