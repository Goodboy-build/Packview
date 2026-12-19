const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const fullDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short'
})

export function formatFeedDate(timestamp: string, withTime = false) {
  const parsed = Date.parse(timestamp)
  if (!Number.isFinite(parsed)) {
    return timestamp
  }

  return (withTime ? fullDateFormat : dateFormat).format(parsed)
}
