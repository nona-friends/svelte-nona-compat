// huggingface/chat-ui d5bc26d, src/routes/+layout.ts, api/v2/{user,
// public-config,feature-flags} and logout/+server.ts. The API client owns
// the cookie jar and validates the one allowed logout redirect.
function reject(reason = 'invalid', message = 'Invalid Chat UI account or deployment information.') {
  const error = new Error(message)
  error.code = 'CHAT_ACCOUNT'
  error.reason = reason
  if (reason === 'uncertain') error.uncertain = true
  throw error
}

function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) reject()
  return value
}

function flag(value) {
  if (typeof value !== 'boolean') reject()
  return value
}

function text(value, paragraph = false) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.length > (paragraph ? 65535 : 1024) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value) ||
      (!paragraph && /[\t\r\n\u2028\u2029]/.test(value))) reject()
  return value
}

function modelId(value) {
  if (!text(value) || value.trim() !== value) reject()
  return value
}

function userId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) reject()
  return value
}

// Deliberately omit avatar URLs and all other unneeded fields. This view
// loads no remote images, OAuth endpoints or external account metadata.
function identity(data) {
  const user = record(data)
  const credits = user.outOfCredits == null ? null : record(user.outOfCredits)
  return {
    id: userId(user.id),
    username: text(user.username ?? ''),
    email: text(user.email ?? ''),
    isAdmin: flag(user.isAdmin),
    isEarlyAccess: flag(user.isEarlyAccess),
    outOfCredits: credits && { billingOrganization: text(credits.billingOrganization ?? '') }
  }
}

function deployment(data) {
  const config = record(data)
  return {
    appName: text(config.PUBLIC_APP_NAME ?? '').trim() || 'Chat UI',
    description: text(config.PUBLIC_APP_DESCRIPTION ?? '', true),
    caveat: text(config.PUBLIC_CAVEAT ?? '', true),
    huggingChat: text(config.PUBLIC_APP_ASSETS) === 'huggingchat'
  }
}

function features(data) {
  const flags = record(data)
  if (!Array.isArray(flags.mlAssistantModels)) reject()
  return {
    loginEnabled: flag(flags.loginEnabled),
    // Effective rights may differ from the account's stored admin flag.
    isAdmin: flag(flags.isAdmin),
    enableAssistants: flag(flags.enableAssistants),
    transcriptionEnabled: flag(flags.transcriptionEnabled),
    taskModelId: flags.taskModelId === null ? null : modelId(flags.taskModelId),
    mlAssistantModels: flags.mlAssistantModels.map(modelId),
    slackMcpSync: flags.slackMcpSync === null ? null : { saved: flag(record(flags.slackMcpSync).saved) },
    traceDatasetPush: flag(flags.traceDatasetPush)
  }
}

export function accountApi(request, unpack, token, root) {
  let busy = false
  let closed = false
  async function run(signal, action) {
    if (signal?.aborted) throw signal.reason
    if (closed) reject('closed', 'This session has signed out.')
    if (busy) reject('busy', 'An account request is already in progress.')
    busy = true
    try { return await action() }
    finally { busy = false }
  }

  async function read(path, signal) {
    const response = await request('/api/v2/' + path, signal)
    if (signal?.aborted) throw signal.reason
    if (path === 'user' && response?.json === null) return null
    try { return unpack(response) } catch { reject() }
  }

  async function user(signal) {
    const value = await read('user', signal)
    return value === null ? null : identity(value)
  }

  // Read only the fields needed for session boundaries. A deployment may
  // have a different catalog of optional features or no public branding.
  function sessionAccess(signal) {
    return run(signal, async () => {
      const flags = record(await read('feature-flags', signal))
      const loginEnabled = flag(flags.loginEnabled)
      const account = await user(signal)
      if (token && !account) reject('guest', 'The server could not confirm this token.')
      return { user: account, loginRequired: !account && loginEnabled }
    })
  }

  function accountInfo(signal) {
    return run(signal, async () => {
      const config = deployment(await read('public-config', signal))
      const flags = features(await read('feature-flags', signal))
      const account = await user(signal)
      return {
        user: account, ...config, ...flags,
        // Login initiates an external OAuth flow in a browser. Never send
        // this client's credentials there or trust an advertised origin.
        loginUrl: flags.loginEnabled ? root + '/login' : '',
        readOnly: token || (!account && flags.loginEnabled),
        canSignOut: !!account && !token
      }
    })
  }

  function signOut(expectedUserId, signal) {
    return run(signal, async () => {
      if (token) reject('token', 'Disconnect locally to leave a token session.')
      userId(expectedUserId)
      const current = await user(signal)
      if (!current) reject('guest', 'There is no signed-in Chat UI account.')
      if (current.id !== expectedUserId) reject('changed', 'Your account changed. Reload before signing out.')
      if (signal?.aborted) throw signal.reason
      // The POST deletes a session. Never retry it or load the redirect,
      // even on deployments which immediately redirect guests to OAuth.
      try {
        const acknowledged = await request('/logout', signal, {
          method: 'POST', body: '', type: 'application/x-www-form-urlencoded', logout: true
        })
        if (acknowledged === true) {
          closed = true
          return true
        }
      } catch (error) {
        if (error?.status >= 400 && error.status < 500) throw error
      }
      reject('uncertain', 'Sign-out could not be confirmed. Check your account before trying again.')
    })
  }

  return { sessionAccess, accountInfo, signOut }
}
