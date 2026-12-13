const publicStun: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
const cacheMs = 5 * 60_000
let cached: RTCIceServer[] | null = null
let cachedAt = 0
let pending: Promise<RTCIceServer[]> | null = null

export function getIceServers(): Promise<RTCIceServer[]> {
  const domain = process.env.METERED_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')
  const apiKey = process.env.METERED_API_KEY?.trim()
  if (!domain || !apiKey) return Promise.resolve(publicStun)
  if (cached && Date.now() - cachedAt < cacheMs) return Promise.resolve(cached)
  if (pending) return pending

  pending = (async () => {
    try {
      const url = new URL(`https://${domain}/api/v1/turn/credentials`)
      url.searchParams.set('apiKey', apiKey)
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (!response.ok) throw new Error(`Metered returned HTTP ${response.status}`)
      const body: unknown = await response.json()
      if (!Array.isArray(body)) throw new Error('Metered returned an invalid ICE server list')
      const servers = body.filter((server): server is RTCIceServer => Boolean(
        server && typeof server === 'object' &&
        (typeof (server as RTCIceServer).urls === 'string' || Array.isArray((server as RTCIceServer).urls)),
      ))
      if (!servers.length) throw new Error('Metered returned no ICE servers')
      cached = servers
      cachedAt = Date.now()
      return servers
    } catch (error) {
      console.warn('Metered TURN unavailable; using public STUN fallback:', error instanceof Error ? error.message : 'request failed')
      return publicStun
    } finally {
      pending = null
    }
  })()
  return pending
}
