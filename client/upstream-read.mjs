import { setTimeout as sleep } from 'node:timers/promises'

function backoff(ms, error) {
  console.warn('Retrying pinned source after ' + (error.status || error.name) + ' in ' + ms + ' ms')
  return sleep(ms)
}

// Only for build-time GETs of pinned upstream sources. The caller verifies
// the digest before writing. Never retry a failed integrity check.
export async function upstreamRead(url, get = fetch, wait = backoff) {
  const delays = [1000, 3000, 7000]
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await get(url, { signal: AbortSignal.timeout(30000) })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      await response.body?.cancel()
      const error = new Error('Upstream HTTP ' + response.status + ' for ' + url)
      error.status = response.status
      throw error
    } catch (error) {
      const transient = [502, 503, 504].includes(error.status) || error.name === 'TimeoutError' ||
        ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(error.cause?.code)
      if (!transient || attempt === delays.length) throw error
      await wait(delays[attempt], error)
    }
  }
}
