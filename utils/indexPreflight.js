async function countDuplicateGroups(collection, fields) {
  const pipeline = [
    { $match: Object.fromEntries(fields.map(field => [field, { $exists: true }])) },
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
  ]

  const [result] = await collection.aggregate(pipeline, { allowDiskUse: true }).toArray()
  return result || { duplicateGroups: 0, affectedDocuments: 0 }
}

module.exports = { countDuplicateGroups }
