function sameKey(actual, expected) {
  const actualEntries = Object.entries(actual || {})
  const expectedEntries = Object.entries(expected || {})
  return actualEntries.length === expectedEntries.length &&
    expectedEntries.every(([field, direction], index) =>
      actualEntries[index]?.[0] === field && actualEntries[index]?.[1] === direction
    )
}

function indexMatches(actual, expected) {
  if (!sameKey(actual.key, expected.key)) return false
  for (const option of ['unique', 'sparse', 'name']) {
    if (expected[option] !== undefined && actual[option] !== expected[option]) return false
  }
  return true
}

function verifyIndexDefinitions(actualIndexes, expectedIndexes) {
  const actual = Array.isArray(actualIndexes) ? actualIndexes : []
  return expectedIndexes.map(expected => {
    const match = actual.find(index => indexMatches(index, expected))
    return { name: expected.name, collection: expected.collection, ok: Boolean(match) }
  })
}

module.exports = { sameKey, indexMatches, verifyIndexDefinitions }
