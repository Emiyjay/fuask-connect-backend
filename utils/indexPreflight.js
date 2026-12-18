async function countDuplicateGroups(collection, fields, options = {}) {
  const pipeline = []

  // Sparse indexes omit documents where the indexed field is absent.
  // Ordinary compound indexes still index missing fields as null-like keys.
  if (options.sparse) {
    pipeline.push({
      $match: Object.fromEntries(fields.map(field => [field, { $exists: true }]))
    })
  }

  pipeline.push(
    {
      $group: {
        _id: Object.fromEntries(fields.map(field => [field, '$' + field])),
        documentCount: { $sum: 1 }
      }
    },
    { $match: { documentCount: { $gt: 1 } } },
    {
      $group: {
        _id: null,
        duplicateGroups: { $sum: 1 },
        affectedDocuments: { $sum: '$documentCount' }
      }
    }
  )

  const [result] = await collection.aggregate(pipeline, { allowDiskUse: true }).toArray()
  return result || { duplicateGroups: 0, affectedDocuments: 0 }
}

module.exports = { countDuplicateGroups }
