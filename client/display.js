// Nona text must be well-formed UTF-16 without NUL. A JSON response can
// contain lone surrogates even when its wire encoding is valid UTF-8.
function clean(value) {
  return value.replace(/\u0000|[\ud800-\udfff]/gu, '\ufffd')
}

function boundary(text, index) {
  const low = text.charCodeAt(index)
  const high = text.charCodeAt(index - 1)
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? index - 1 : index
}

export const chunkSize = 20000
export function chunk(text, page) {
  return clean(text.slice(boundary(text, page * chunkSize), boundary(text, (page + 1) * chunkSize)))
}

export function caption(text) {
  if (typeof text !== 'string') return ''
  const value = text.length > 256 ? text.slice(0, boundary(text, 255)) + '…' : text
  return clean(value).replace(/[\r\n\t]/g, ' ')
}
