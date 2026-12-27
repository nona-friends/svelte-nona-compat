import { caption } from './display.js'

// GTK has six reusable row controls. Filter the complete, newest-first
// snapshot before slicing so equal titles and older pages stay selectable.
export const rowsPerPage = 6

export function historyPage(rows, query, offset, messages = false) {
  const needle = messages ? '' : query.trim().toLowerCase()
  const matches = needle ? rows.filter(row => row.title.toLowerCase().includes(needle)) : rows
  const count = matches.length
  const last = Math.floor(Math.max(0, count - 1) / rowsPerPage) * rowsPerPage
  const first = Math.min(last, Math.max(0, offset))
  const items = matches.slice(first, first + rowsPerPage)
  const summary = count ? (first + 1) + '–' + (first + items.length) + ' of ' + count
    : messages ? 'No matching messages' : rows.length ? 'No matching conversations' : 'No conversations yet.'
  return { first, last, items, summary }
}

export function historyTitle(row) {
  if (!row) return ''
  return caption(row.title).trim() || 'New conversation'
}

// Same rolling date ranges as the pinned NavMenu. A conversation exactly
// on a cutoff belongs to the next group and always remains selectable.
export function historyGroup(row, now = new Date()) {
  const date = typeof row?.updatedAt === 'string' ? new Date(row.updatedAt) : row?.updatedAt
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return ''
  const time = date.getTime()
  const cutoff = new Date(now.getTime())
  if (time > cutoff.setDate(now.getDate() - 1)) return 'Today'
  if (time > new Date(now.getTime()).setDate(now.getDate() - 7)) return 'This week'
  if (time > new Date(now.getTime()).setMonth(now.getMonth() - 1)) return 'This month'
  return 'Older'
}

export function historyDetail(row) {
  if (!row) return ''
  const time = typeof row.updatedAt === 'string' ? new Date(row.updatedAt) : row.updatedAt
  const date = time instanceof Date && Number.isFinite(time.getTime())
    ? time.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Date unavailable'
  return date + '   ·   ' + row.id + (row.managedBy ? '   ·   Managed' : '')
}
