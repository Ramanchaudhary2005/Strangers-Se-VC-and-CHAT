import 'dotenv/config'
import crypto from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import express from 'express'
import { Redis } from 'ioredis'
import { Server, type Socket } from 'socket.io'
import { createAdapter } from '@socket.io/redis-adapter'
import { GameEngine } from '@strangerly/shared'
import { MatchmakingService } from './MatchmakingService.js'
import { SafetyStore, type ReportReason } from './SafetyStore.js'
import { getIceServers } from './TurnCredentials.js'

const port = Number(process.env.PORT) || 4000
const secret = process.env.JWT_SECRET || 'dev-only-change-this-secret-before-deploying'
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET must be set in production')
if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set in production')
if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) throw new Error('REDIS_URL must be set in production')
if (process.env.NODE_ENV === 'production' && !process.env.FRONTEND_URL) throw new Error('FRONTEND_URL must be set in production')
const tokenLifetime = 60 * 60 * 24 * 365
const cookieName = 'strangerly_device'
const cookieOptions = `Path=/; HttpOnly; SameSite=${process.env.NODE_ENV === 'production' ? 'None; Secure' : 'Lax'}; Max-Age=${tokenLifetime}`
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379'
const redisOptions = {
  maxRetriesPerRequest: null,
  retryStrategy: (attempt: number) => Math.min(attempt * 500, 5000),
  reconnectOnError: (error: Error) => error.message.includes('READONLY'),
}
const redis = new Redis(redisUrl, redisOptions)
redis.on('error', (error: Error) => console.warn('Redis connection issue:', error.message))

const app = express()
const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '')
const allowVercelPreviews = process.env.ALLOW_VERCEL_PREVIEWS === 'true'
function isAllowedOrigin(origin: string) {
  if (origin === frontendUrl) return true
  if (!allowVercelPreviews) return false
  try {
    const parsed = new URL(origin)
    return parsed.protocol === 'https:' && parsed.origin === origin && parsed.hostname.endsWith('.vercel.app')
  } catch { return false }
}
app.use((req, res, next) => {
  const origin = req.header('Origin')
  if (origin && !isAllowedOrigin(origin)) return res.status(403).send('Origin not allowed')
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.vary('Origin')
  }
  if (req.method === 'OPTIONS') return res.sendStatus(origin && isAllowedOrigin(origin) ? 204 : 403)
  next()
})
app.use(express.json({ limit: '24kb' }))
const httpServer = http.createServer(app)
const io = new Server(httpServer, {
  cors: { origin: (origin, callback) => callback(null, Boolean(origin && isAllowedOrigin(origin))), credentials: true, methods: ['GET', 'POST'] },
  allowRequest: (request, callback) => callback(null, Boolean(request.headers.origin && isAllowedOrigin(request.headers.origin))),
  maxHttpBufferSize: 128_000,
})
const adapterPub = new Redis(redisUrl, redisOptions)
const adapterSub = adapterPub.duplicate()
const presenceKey = 'strangerly:presence'
const localOnline = new Set<string>()
const disconnectTimers = new Map<string, NodeJS.Timeout>()
const safety = new SafetyStore()
const subnetKey = (deviceId: string) => `strangerly:device:subnet:${deviceId}`
const spaceCodeKey = (code: string) => `strangerly:space:code:${code}`
const spaceRoom = (roomId: string, deviceId: string) => `strangerly:space:${roomId}:${deviceId}`
async function allowFreeSkip(deviceId: string) {
  return await redis.set(`strangerly:rate:skip:${deviceId}`, '1', 'EX', 2, 'NX') === 'OK'
}
function ipSubnetHash(address = '') {
  const ip = address.replace(/^::ffff:/, '').split('%')[0]
  const subnet = ip.includes(':') ? `${ip.split(':').slice(0, 4).join(':')}::/64` : `${ip.split('.').slice(0, 3).join('.')}.0/24`
  return crypto.createHmac('sha256', secret).update(subnet).digest('hex')
}

type TokenPayload = { sub: string; iat: number; exp: number; scope?: string }
const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')
function sign(payload: TokenPayload) {
  const body = base64url(JSON.stringify(payload))
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`
}
function verify(token?: string): TokenPayload | null {
  if (!token) return null
  const [body, signature] = token.split('.')
  if (!body || !signature) return null
  const expected = crypto.createHmac('sha256', secret).update(body).digest()
  const actual = Buffer.from(signature, 'base64url')
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload
    return payload.sub && payload.exp > Date.now() / 1000 ? payload : null
  } catch { return null }
}
function readCookie(header = '') {
  return header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
}
function issueDeviceToken() {
  const now = Math.floor(Date.now() / 1000)
  return sign({ sub: crypto.randomUUID(), iat: now, exp: now + tokenLifetime })
}
const bearerToken = (header: string | undefined) => header?.startsWith('Bearer ') ? header.slice(7) : undefined

app.get('/api/health', (_req, res) => res.json({ ok: true }))
app.get('/api/identity', (req, res) => {
  const bearer = bearerToken(req.headers.authorization)
  const cookie = readCookie(req.headers.cookie)
  const current = verify(bearer) || verify(cookie)
  const token = current ? (verify(bearer) ? bearer! : cookie!) : issueDeviceToken()
  if (!current || !readCookie(req.headers.cookie)) res.setHeader('Set-Cookie', `${cookieName}=${token}; ${cookieOptions}`)
  res.setHeader('Cache-Control', 'no-store')
  res.json({ deviceToken: token, expiresIn: tokenLifetime })
})
app.post('/api/space/create', async (req, res) => {
  const payload = verify(bearerToken(req.headers.authorization)) || verify(readCookie(req.headers.cookie))
  if (!payload || payload.scope) return res.status(401).json({ message: 'A valid device identity is required.' })
  const roomId = await redis.get(`strangerly:match:active:${payload.sub}`)
  if (!roomId) return res.status(409).json({ message: 'Start a call before opening Stranger se Vc and Chat Space.' })
  const room = await redis.hgetall(`strangerly:match:room:${roomId}`)
  if (!room.a || !room.b) return res.status(409).json({ message: 'This call is no longer active.' })
  const previousCode = await redis.get(`strangerly:space:owner-code:${payload.sub}`)
  if (previousCode) await redis.del(spaceCodeKey(previousCode))
  let code = ''
  for (let attempt = 0; attempt < 5; attempt++) {
    code = crypto.randomBytes(5).toString('hex').toUpperCase().replace(/[01IO]/g, 'Z').slice(0, 6)
    const created = await redis.set(spaceCodeKey(code), JSON.stringify({ roomId, deviceId: payload.sub }), 'EX', 600, 'NX')
    if (created === 'OK') break
    code = ''
  }
  if (!code) return res.status(503).json({ message: 'Could not create a Space code. Try again.' })
  await redis.set(`strangerly:space:owner-code:${payload.sub}`, code, 'EX', 600)
  res.setHeader('Cache-Control', 'no-store')
  res.json({ code, expiresIn: 600 })
})
io.use((socket, next) => {
  const spaceCode = typeof socket.handshake.auth.spaceCode === 'string' ? socket.handshake.auth.spaceCode.trim().toUpperCase() : ''
  if (spaceCode) {
    void redis.get(spaceCodeKey(spaceCode)).then(async (serialized) => {
      if (!serialized) return next(new Error('That Space code is invalid or expired.'))
      const value = JSON.parse(serialized) as { roomId: string; deviceId: string }
      const activeRoom = await redis.get(`strangerly:match:active:${value.deviceId}`)
      if (activeRoom !== value.roomId) return next(new Error('The call linked to this code has ended.'))
      socket.data.spaceCode = spaceCode
      socket.data.spaceRoomId = value.roomId
      socket.data.spaceOwnerId = value.deviceId
      socket.data.isSpace = true
      next()
    }).catch(() => next(new Error('Could not verify this Space code.')))
    return
  }
  const cookieToken = readCookie(socket.request.headers.cookie)
  const authToken = typeof socket.handshake.auth.token === 'string' ? socket.handshake.auth.token : undefined
  const legacyAuthToken = typeof socket.handshake.auth.deviceToken === 'string' ? socket.handshake.auth.deviceToken : undefined
  const payload = verify(authToken) || verify(legacyAuthToken) || verify(cookieToken)
  if (!payload || payload.scope) return next(new Error('A valid anonymous device token is required'))
  socket.data.deviceId = payload.sub
  if (!verify(cookieToken)) {
    const renewed = sign({ ...payload, exp: Math.floor(Date.now() / 1000) + tokenLifetime })
    ;(socket.request as typeof socket.request & { res?: http.ServerResponse }).res?.setHeader('Set-Cookie', `${cookieName}=${renewed}; ${cookieOptions}`)
  }
  next()
})

const matchmaking = new MatchmakingService(io, redis, async (a, b) => {
  const cached = await Promise.all([redis.sismember(`strangerly:match:blocked:${a}`, b), redis.sismember(`strangerly:match:blocked:${b}`, a)])
  return cached.some(Boolean)
})
async function blockPair(a: string, b: string) {
  await safety.block(a, b)
  await Promise.all([redis.sadd(`strangerly:match:blocked:${a}`, b), redis.sadd(`strangerly:match:blocked:${b}`, a)])
  return true
}
io.on('connection', async (socket) => {
  if (socket.data.isSpace) {
    const ownerId = socket.data.spaceOwnerId as string
    const roomId = socket.data.spaceRoomId as string
    const key = `strangerly:space:device:${ownerId}`
    let reserved = await redis.set(key, socket.id, 'EX', 14_400, 'NX')
    if (reserved !== 'OK') {
      const previous = await redis.get(key)
      if (!previous) { socket.disconnect(true); return }
      const connected = await io.in(previous).fetchSockets()
      if (connected.length) { socket.disconnect(true); return }
      await redis.del(key)
      reserved = await redis.set(key, socket.id, 'EX', 14_400, 'NX')
      if (reserved !== 'OK') { socket.disconnect(true); return }
    }
    await socket.join(spaceRoom(roomId, ownerId))
    await socket.join(`strangerly:space-call:${roomId}`)
    const active = await redis.hgetall(`strangerly:match:room:${roomId}`)
    const participants = [active.a, active.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
    const partnerId = participants.find((participant) => participant.deviceId !== ownerId)?.deviceId
    const credentials = await getIceServers()
    socket.emit('space:ready', { roomId, ownerId, partnerId, turnCredentials: credentials })
    if (partnerId) socket.emit('space:peer-ready', { ownerId, turnCredentials: credentials })
    io.to(`device:${ownerId}`).emit('space:joined', { roomId })
    if (partnerId) io.to(`device:${partnerId}`).emit('space:peer-ready', { ownerId, turnCredentials: credentials })
    socket.on('space:signal', async (payload: unknown) => {
      if (await redis.get(`strangerly:match:active:${ownerId}`) !== roomId || !payload || typeof payload !== 'object' || Buffer.byteLength(JSON.stringify(payload)) > 64_000) return
      io.to(`device:${ownerId}`).emit('space:signal', payload)
    })
    socket.on('space:mode', (payload: unknown) => { io.to(`device:${ownerId}`).emit('space:mode', payload) })
    socket.on('space:share-stop', () => { io.to(`device:${ownerId}`).emit('space:share-stop') })
    socket.on('space:peer-signal', async (payload: unknown) => {
      if (!payload || typeof payload !== 'object' || Buffer.byteLength(JSON.stringify(payload)) > 64_000) return
      const activeRoom = await redis.get(`strangerly:match:active:${ownerId}`)
      if (activeRoom !== roomId) return
      const active = await redis.hgetall(`strangerly:match:room:${roomId}`)
      const participants = [active.a, active.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
      const partnerId = participants.find((participant) => participant.deviceId !== ownerId)?.deviceId
      if (partnerId) io.to(`device:${partnerId}`).emit('space:peer-signal', { ...(payload as Record<string, unknown>), ownerId })
    })
    socket.on('disconnect', async () => {
      if (await redis.get(key) === socket.id) await redis.del(key)
      io.to(`device:${ownerId}`).emit('space:left')
      if (await redis.get(`strangerly:match:active:${ownerId}`) === roomId) {
        const current = await redis.hgetall(`strangerly:match:room:${roomId}`)
        const participantIds = [current.a, current.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
        const partnerId = participantIds.find((participant) => participant.deviceId !== ownerId)?.deviceId
        if (partnerId) io.to(`device:${partnerId}`).emit('space:peer-left', { ownerId })
      }
    })
    return
  }
  const id = socket.data.deviceId as string
  await redis.set(subnetKey(id), ipSubnetHash(socket.handshake.address), 'EX', 30 * 86400).catch(() => undefined)
  const previousDisconnect = disconnectTimers.get(id)
  if (previousDisconnect) { clearTimeout(previousDisconnect); disconnectTimers.delete(id) }
  const room = `device:${id}`
  await socket.join(room)
  const resumedMatch = await matchmaking.reconnect(socket)
  if (redis.status === 'ready') await redis.zadd(presenceKey, String(Date.now()), id)
  else localOnline.add(id)
  const onlineCount = await broadcastOnline()
  socket.emit('presence:count', { count: onlineCount })
  const heartbeat = setInterval(async () => {
    await matchmaking.heartbeat(id)
    if (redis.status === 'ready') {
      const now = Date.now()
      await redis.zadd(presenceKey, String(now), id)
      await redis.zremrangebyscore(presenceKey, '-inf', String(now - 45_000))
    }
    await broadcastOnline()
  }, 15_000)

  socket.emit('identity:ready', { ok: true })
  if (resumedMatch) socket.emit('match:found', resumedMatch)
  socket.on('call:resume', (acknowledge?: (result: unknown) => void) => acknowledge?.(resumedMatch ? { active: true, match: resumedMatch } : { active: false }))
  socket.on('match:join', async (preferences: unknown, acknowledge?: (result: unknown) => void) => {
    try {
      const raw = preferences && typeof preferences === 'object' ? preferences as Record<string, unknown> : {}
      const currentSubnet = await redis.get(subnetKey(id))
      if (await safety.isBanned(id, currentSubnet) || (currentSubnet && await redis.exists(`strangerly:banned:subnet:${currentSubnet}`)) || await redis.exists(`strangerly:banned:device:${id}`)) { acknowledge?.({ ok: false, message: 'This device is unable to join right now.' }); return }
      if (await redis.get(`strangerly:match:active:${id}`) && !await allowFreeSkip(id)) {
        acknowledge?.({ ok: false, message: 'Free users can skip once every 2 seconds.' }); return
      }
      const entry = await matchmaking.enqueue(socket, raw)
      acknowledge?.({ ok: true, state: 'queued', mode: entry.mode })
    } catch { acknowledge?.({ ok: false, message: 'Could not join the matchmaking queue.' }) }
  })
  socket.on('match:cancel', async (acknowledge?: (result: unknown) => void) => {
    await matchmaking.leave(id)
    acknowledge?.({ ok: true, state: 'idle' })
  })
  socket.on('rtc:offer', (payload: unknown) => { void relaySignal(socket, 'rtc:offer', payload) })
  socket.on('rtc:answer', (payload: unknown) => { void relaySignal(socket, 'rtc:answer', payload) })
  socket.on('rtc:ice-candidate', (payload: unknown) => { void relaySignal(socket, 'rtc:ice-candidate', payload) })
  socket.on('rtc:restart-request', () => { void relaySignal(socket, 'rtc:restart-request', {}) })
  socket.on('space:signal', async (payload: unknown) => {
    const roomId = await redis.get(`strangerly:match:active:${id}`)
    if (!roomId || !payload || typeof payload !== 'object' || Buffer.byteLength(JSON.stringify(payload)) > 64_000) return
    const connected = await redis.get(`strangerly:space:device:${id}`)
    if (connected) io.to(connected).emit('space:signal', payload)
  })
  socket.on('space:mode', async (payload: unknown) => {
    const roomId = await redis.get(`strangerly:match:active:${id}`)
    const connected = await redis.get(`strangerly:space:device:${id}`)
    if (roomId && connected) io.to(connected).emit('space:mode', payload)
  })
  socket.on('space:share-stop', async () => {
    const connected = await redis.get(`strangerly:space:device:${id}`)
    if (connected) io.to(connected).emit('space:share-stop')
  })
  socket.on('space:peer-signal', async (payload: unknown) => {
    const raw = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
    const ownerId = typeof raw.ownerId === 'string' ? raw.ownerId : ''
    const roomId = ownerId ? await redis.get(`strangerly:match:active:${ownerId}`) : null
    if (!roomId || id === ownerId || await redis.get(`strangerly:match:active:${id}`) !== roomId || Buffer.byteLength(JSON.stringify(raw)) > 64_000) return
    const active = await redis.hgetall(`strangerly:match:room:${roomId}`)
    const members = [active.a, active.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
    if (!members.some((member) => member.deviceId === id) || !members.some((member) => member.deviceId === ownerId)) return
    const connected = await redis.get(`strangerly:space:device:${ownerId}`)
    if (connected) { const signal = { ...raw }; delete signal.ownerId; io.to(connected).emit('space:peer-signal', signal) }
  })
  socket.on('game:message', (payload: unknown) => { void relayGameMessage(socket, payload) })
  socket.on('call:next', async (acknowledge?: (result: unknown) => void) => {
    if (!await allowFreeSkip(id)) { acknowledge?.({ ok: false, retryAfter: 2, message: 'Free users can skip once every 2 seconds.' }); return }
    await matchmaking.endCall(id, 'next', true)
    acknowledge?.({ ok: true, state: 'queued' })
  })
  socket.on('call:end', async (acknowledge?: (result: unknown) => void) => {
    await matchmaking.endCall(id, 'end', false)
    await matchmaking.leave(id)
    acknowledge?.({ ok: true })
  })
  socket.on('call:block', async (acknowledge?: (result: unknown) => void) => {
    const roomId = await redis.get(`strangerly:match:active:${id}`)
    const room = roomId ? await redis.hgetall(`strangerly:match:room:${roomId}`) : {}
    const peers = [room.a, room.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
    const target = peers.find((peer) => peer.deviceId !== id)?.deviceId
    const blocked = target ? await blockPair(id, target) : false
    await matchmaking.endCall(id, 'end', false)
    acknowledge?.({ ok: blocked })
  })
  socket.on('safety:report', async (payload: unknown, acknowledge?: (result: unknown) => void) => {
    const raw = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
    const reason = raw.reason
    if (!(['nudity', 'harassment', 'underage', 'spam'] as unknown[]).includes(reason)) { acknowledge?.({ ok: false }); return }
    const roomId = await redis.get(`strangerly:match:active:${id}`)
    const room = roomId ? await redis.hgetall(`strangerly:match:room:${roomId}`) : {}
    const peers = [room.a, room.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string })
    const target = peers.find((peer) => peer.deviceId !== id)?.deviceId
    if (!target) { acknowledge?.({ ok: false }); return }
    const subnetHash = await redis.get(subnetKey(target))
    const banned = await safety.report(id, target, reason as ReportReason, subnetHash)
    await blockPair(id, target)
    await matchmaking.endCall(id, 'end', false)
    if (banned && subnetHash) await redis.set(`strangerly:banned:subnet:${subnetHash}`, '1')
    if (banned) await redis.set(`strangerly:banned:device:${target}`, '1')
    acknowledge?.({ ok: true })
  })
  socket.on('friend:keep', async (acknowledge?: (result: unknown) => void) => {
    const roomId = await redis.get(`strangerly:match:active:${id}`)
    if (!roomId) { acknowledge?.({ ok: false }); return }
    const key = `strangerly:friend:keep:${roomId}`
    await redis.sadd(key, id); await redis.expire(key, 14400)
    const [a, b] = await redis.smembers(key)
    if (a && b && a !== b) {
      const friendship = await safety.friendship(a, b)
      io.to(`device:${a}`).emit('friend:added', friendship)
      io.to(`device:${b}`).emit('friend:added', friendship)
    }
    acknowledge?.({ ok: true, waiting: !(a && b && a !== b) })
  })
  socket.on('friends:list', async (acknowledge?: (result: unknown) => void) => {
    const friends = await safety.friends(id)
    const onlineIds = redis.status === 'ready' ? new Set(await redis.zrange(presenceKey, 0, -1)) : new Set<string>()
    acknowledge?.({ friends: friends.map((friend) => ({ ...friend, online: onlineIds.has(friend.deviceId) })) })
  })
  socket.on('friend:invite', async (payload: unknown, acknowledge?: (result: unknown) => void) => {
    const friendId = payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).deviceId === 'string' ? String((payload as Record<string, unknown>).deviceId) : ''
    if (!friendId || friendId === id || !await safety.areFriends(id, friendId) || await redis.get(`strangerly:match:active:${id}`) || await redis.get(`strangerly:match:active:${friendId}`)) { acknowledge?.({ ok: false }); return }
    const friendSockets = await io.in(`device:${friendId}`).fetchSockets()
    const friendSocket = friendSockets[0]
    if (!friendSocket) { acknowledge?.({ ok: false, message: 'Your friend is offline.' }); return }
    const inviteId = crypto.randomUUID()
    await redis.set(`strangerly:friend:invite:${inviteId}`, JSON.stringify({ from: id, to: friendId }), 'EX', 30)
    friendSocket.emit('friend:incoming', { inviteId })
    acknowledge?.({ ok: true })
  })
  socket.on('friend:respond', async (payload: unknown, acknowledge?: (result: unknown) => void) => {
    const raw = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
    const inviteId = typeof raw.inviteId === 'string' ? raw.inviteId : ''
    const inviteRaw = inviteId ? await redis.get(`strangerly:friend:invite:${inviteId}`) : null
    if (!inviteRaw) { acknowledge?.({ ok: false }); return }
    const invite = JSON.parse(inviteRaw) as { from: string; to: string }
    if (invite.to !== id) { acknowledge?.({ ok: false }); return }
    await redis.del(`strangerly:friend:invite:${inviteId}`)
    if (raw.accept !== true) { io.to(`device:${invite.from}`).emit('friend:declined', {}); acknowledge?.({ ok: true }); return }
    const matched = await matchmaking.createDirectMatch(invite.from, invite.to)
    acknowledge?.({ ok: matched })
  })
  socket.on('disconnect', async () => {
    clearInterval(heartbeat)
    const remaining = await io.in(room).fetchSockets()
    if (remaining.length === 0) {
      const timer = setTimeout(async () => {
        disconnectTimers.delete(id)
        await matchmaking.leave(id)
        await matchmaking.endCall(id, 'disconnect', false)
        localOnline.delete(id)
        if (redis.status === 'ready') await redis.zrem(presenceKey, id)
        await broadcastOnline()
      }, 12_000)
      disconnectTimers.set(id, timer)
    }
  })
})

async function relaySignal(socket: Socket, event: 'rtc:offer' | 'rtc:answer' | 'rtc:ice-candidate' | 'rtc:restart-request', payload: unknown) {
  const deviceId = socket.data.deviceId as string
  const roomId = await redis.get(`strangerly:match:active:${deviceId}`)
  if (!roomId || !payload || typeof payload !== 'object') return
  const serialized = JSON.stringify(payload)
  if (Buffer.byteLength(serialized) > 64_000) return
  const room = await redis.hgetall(`strangerly:match:room:${roomId}`)
  const entries = [room.a, room.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string; socketId: string })
  const partner = entries.find((entry) => entry.deviceId !== deviceId)
  if (!partner) return
  io.to(partner.socketId).emit(event, payload)
}

async function relayGameMessage(socket: Socket, payload: unknown) {
  if (!GameEngine.isMessage(payload)) return
  const deviceId = socket.data.deviceId as string
  const roomId = await redis.get(`strangerly:match:active:${deviceId}`)
  if (!roomId) return
  const room = await redis.hgetall(`strangerly:match:room:${roomId}`)
  const entries = [room.a, room.b].filter(Boolean).map((value) => JSON.parse(value) as { deviceId: string; socketId: string; enqueuedAt: number })
  const own = entries.find((entry) => entry.deviceId === deviceId)
  const partner = entries.find((entry) => entry.deviceId !== deviceId)
  if (!own || !partner) return
  const initiator = own.enqueuedAt < partner.enqueuedAt || (own.enqueuedAt === partner.enqueuedAt && own.deviceId < partner.deviceId)
  if (payload.sender !== (initiator ? 'p1' : 'p2') || Buffer.byteLength(JSON.stringify(payload)) > 16_000) return
  io.to(partner.socketId).emit('game:message', payload)
}

async function broadcastOnline() {
  let count = localOnline.size
  try {
    if (redis.status === 'ready') {
      const now = Date.now()
      await redis.zremrangebyscore(presenceKey, '-inf', String(now - 45_000))
      count = await redis.zcard(presenceKey)
    }
    io.emit('presence:count', { count })
  } catch { /* Presence will refresh on the next heartbeat. */ }
  return count
}

const webBuild = path.resolve(process.cwd(), '../web/dist')
app.use(express.static(webBuild))
app.get(/.*/, (_req, res, next) => res.sendFile(path.join(webBuild, 'index.html'), (error) => { if (error) next() }))

await Promise.all([redis.ping(), adapterPub.ping(), adapterSub.ping(), safety.ready()])
for (const pair of await safety.allBlockedPairs()) {
  await redis.sadd(`strangerly:match:blocked:${pair.blockerId}`, pair.blockedId)
  await redis.sadd(`strangerly:match:blocked:${pair.blockedId}`, pair.blockerId)
}
io.adapter(createAdapter(adapterPub, adapterSub))
matchmaking.start()
httpServer.listen(port, '0.0.0.0', () => console.log(`Stranger se Vc and Chat server listening on :${port}`))

process.on('SIGINT', () => { matchmaking.stop(); io.close(); void redis.quit(); void adapterPub.quit(); void adapterSub.quit(); void safety.close() })
