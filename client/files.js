import { privateWriter, fileProblem } from './private-file.js'
import { validName } from './attachments.js'
import { caption } from './display.js'

function attachmentName(file, index) {
  // Preserve conventional document and image names. The server cannot
  // select a directory, a hidden file or an executable extension for us.
  const name = validName(file.name) ? file.name : ''
  const plain = name && !name.startsWith('.') && !/[\\/:*?"<>|\x00-\x1f]/.test(name) &&
    /\.(txt|md|json|csv|xml|log|png|jpeg|jpg|gif|webp|pdf)$/i.test(name)
  return plain && new TextEncoder().encode(name).length <= 200 ? name : 'attachment-' + index + '.bin'
}

export function choices(conversation, messages, drafts = []) {
  const list = drafts.map((file, draft) => ({
    name: attachmentName(file, draft + 1), kind: 'file', file, draft,
    label: caption(file.name), detail: 'Draft · ' + caption(file.mime) + ' · ' +
      (file.type === 'base64' ? 'Local snapshot' : 'Reused attachment')
  }))
  if (conversation && !conversation.shared && /^[\da-f]{24}$/i.test(conversation.id)) {
    list.push({ name: conversation.id + '.json', kind: 'trace', label: 'Conversation JSON',
      detail: 'Full server trace with all branches, tool results and file metadata. Up to 16 MiB.' })
  }
  for (const [index, message] of messages.entries()) {
    if (!Array.isArray(message.files)) continue
    for (const file of message.files) {
      if (!['hash', 'base64'].includes(file?.type)) continue
      list.push({ name: attachmentName(file, list.length + 1), kind: 'file', file,
        label: validName(file.name) ? caption(file.name) : 'Attachment',
        detail: 'Turn ' + (index + 1) + ' · ' + (caption(file.mime) || 'Attachment') + ' · Up to 16 MiB' })
    }
  }
  list.push({ name: 'export.zip', kind: 'archive', label: 'Account ZIP',
    detail: 'Administrator export. Requires server permission. Limited to once per hour and 64 MiB.' })
  return list
}

// A background turn can add, remove or reorder attachments. Never apply
// a previous filename or an in-flight action to the next item at that index.
export function matchChoice(list, previous) {
  return list.findIndex(item => item.kind === previous?.kind && item.draft === previous.draft &&
    (!previous.file || (item.file?.type === previous.file.type && item.file?.value === previous.file.value &&
      item.file?.mime === previous.file.mime && item.file?.name === previous.file.name)))
}

export function downloadWriter(folder, filename, item) {
  if ((item.kind === 'trace' && !/\.json$/i.test(filename)) ||
      (item.kind === 'archive' && !/\.zip$/i.test(filename))) {
    throw fileProblem('Keep the .json or .zip extension for this export.')
  }
  return privateWriter(folder, filename)
}
