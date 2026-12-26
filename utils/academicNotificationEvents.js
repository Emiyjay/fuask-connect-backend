const { enqueueNotification } = require('./notificationOutbox')

async function enqueueAcademicNotification({ source, category, title, body, eventVersion: suppliedVersion, priority = 'important', actionPath = '/timetable', enqueue = enqueueNotification }) {
  if (!source?._id || !source.deptCode || !source.level || !source.createdAt) {
    throw new Error('Academic notification source is incomplete')
  }

  const eventVersion = suppliedVersion || (source.updatedAt || source.createdAt).toISOString()
  const sourceType = source.constructor?.modelName || source.sourceType
  if (!['Timetable', 'ExamSchedule', 'TimetableDocument'].includes(sourceType)) {
    throw new Error('Unsupported academic notification source')
  }

  const sourceId = source._id.toString()
  const eventKey = [sourceType, sourceId, eventVersion].join(':')
  await enqueue({
    eventKey,
    type: 'academic',
    payload: {
      deptCode: source.deptCode,
      level: source.level,
      category,
      title,
      body,
      sourceType,
      sourceId,
      eventVersion,
      priority,
      actionPath
    }
  })
  return eventKey
}

module.exports = { enqueueAcademicNotification }
