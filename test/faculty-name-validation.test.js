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
  { facultyCode: 'AHS', faculty: 'Faculty of Allied Health Sciences', matric: 'FUAS/AHS/NS/25/0006' }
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
