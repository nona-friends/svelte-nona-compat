// The browser reads custom MCP servers from localStorage. Chat UI's
// /api/mcp/servers lists the deployment's base servers without their headers.
// Accept only choices advertised by this session, never arbitrary endpoints.
const maxServers = 100

function reject(message) {
  const error = new Error(message)
  error.code = 'CHAT_TOOLS'
  throw error
}

function label(value, limit) {
  return typeof value === 'string' && value.length > 0 && value.length <= limit &&
    value.trim() === value && value.isWellFormed() &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value)
}

function endpoint(value) {
  if (!label(value, 4096) || !/^https?:\/\//i.test(value) || /[\\\s?#]/.test(value)) return false
  let url
  try { url = new URL(value) } catch { return false }
  if (!url.hostname || url.username || url.password) return false
  if (url.protocol === 'https:') return true
  // Only Chat UI connects to these addresses. Its server-side URL policy
  // also requires MCP_ALLOW_INSECURE_URLS=true for local HTTP endpoints.
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '[::1]' ||
    /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(url.hostname) &&
    /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname))
}

export function serverCatalog(data) {
  if (!Array.isArray(data) || data.length > maxServers) reject('Invalid Chat UI tool server list.')
  const ids = new Set()
  const names = new Set()
  const servers = []
  for (const server of data) {
    if (!server || (server.type !== 'base' && server.type !== 'custom')) continue
    const { id, name, url, type } = server
    // The deployment filters by name, including entries ineligible for
    // display. A hidden duplicate must not be activated with a visible one.
    if (label(name, 256)) {
      if (names.has(name)) reject('Ambiguous Chat UI tool server list.')
      names.add(name)
    }
    if (!label(id, 261) || !label(name, 256) || !endpoint(url)) continue
    if (server.isLocked || server.authRequired || server.oauth || server.oauthConnectionId ||
      (server.headers != null && (!Array.isArray(server.headers) || server.headers.length)) ||
      (server.env != null && (!Array.isArray(server.env) || server.env.length))) continue
    // The UI selects by ID, but the generation service merges by name.
    if (ids.has(id)) reject('Ambiguous Chat UI tool server list.')
    ids.add(id)
    servers.push({ id, name, url, type, isLocked: false })
  }
  return servers
}

export function toolSelection(catalog, selected = []) {
  if (!Array.isArray(selected) || selected.length > catalog.length) reject('Invalid tool selection.')
  const selectedMcpServerNames = []
  const selectedMcpServers = []
  for (const choice of selected) {
    const server = catalog.find(item => item.id === choice?.id)
    if (!server || server.type !== choice.type || server.url !== choice.url ||
      server.name !== choice.name || selectedMcpServerNames.includes(server.name)) {
      reject('Invalid tool selection. Refresh the server list.')
    }
    selectedMcpServerNames.push(server.name)
    // runMcpFlow merges custom records by name before applying the name
    // filter. Re-sending a base record would replace its server-only headers.
    if (server.type === 'custom') selectedMcpServers.push({ name: server.name, url: server.url, headers: [] })
  }
  // Omitting the names field activates the deployment's default servers.
  // Explicitly send both arrays, even on retries and when all are off.
  return { selectedMcpServerNames, selectedMcpServers }
}

export function supportsTools(model, overrides = {}) {
  if (!model || typeof model.id !== 'string') return false
  const override = overrides && Object.hasOwn(overrides, model.id) ? overrides[model.id] : undefined
  return (override ?? model.supportsTools) === true
}
