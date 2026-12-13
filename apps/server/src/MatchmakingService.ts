import crypto from 'node:crypto'
import type { Redis } from 'ioredis'
import type { Server, Socket } from 'socket.io'

export type Mode = 'video' | 'voice' | 'text'
export type Gender = 'all' | 'women' | 'men'
export type SelfGender = 'woman' | 'man' | 'nonbinary' | 'unspecified'
export type Distance = 'anywhere' | '10km' | '50km'
export type RoundedLocation = { lat: number; lng: number }
export type QueueEntry = {
  deviceId: string
  socketId: string
  mode: Mode
  language: string
  interests: string[]
  distance: Distance
  gender: Gender
  selfGender: SelfGender
  aiGender: 'male' | 'female' | 'unknown'
  location: RoundedLocation | null
  enqueuedAt: number
}

const modes: Mode[] = ['video', 'voice', 'text']
const queueKey = (mode: Mode) => `strangerly:match:queue:${mode}`
const metaKey = (mode: Mode) => `strangerly:match:meta:${mode}`
const activeKey = (deviceId: string) => `strangerly:match:active:${deviceId}`
const roomKey = (roomId: string) => `strangerly:match:room:${roomId}`
const blockedKey = (deviceId: string) => `strangerly:match:blocked:${deviceId}`
const validMode = (value: unknown): value is Mode => modes.includes(value as Mode)
const cleanString = (value: unknown, fallback: string, max = 40) => typeof value === 'string' ? value.trim().slice(0, max) || fallback : fallback
const validGender = (value: unknown): value is Gender => value === 'all' || value === 'women' || value === 'men'
const validSelfGender = (value: unknown): value is SelfGender => value === 'woman' || value === 'man' || value === 'nonbinary' || value === 'unspecified'
const validDistance = (value: unknown): value is Distance => value === 'anywhere' || value === '10km' || value === '50km'

export function approximateDistanceKm(a: RoundedLocation, b: RoundedLocation) {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const lat1 = radians(a.lat), lat2 = radians(b.lat)
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function formatApproxDistanceKm(distance: number | null) {
  if (distance === null || !Number.isFinite(distance)) return null
  return `~${Math.max(1, Math.round(distance))} km`
}

export class MatchmakingService {
  private timer: NodeJS.Timeout | null = null
  private readonly intervalMs = 250
  private readonly relaxAfterMs = 4_000
  private readonly lockKey = 'strangerly:match:tick-lock'

  constructor(private readonly io: Server, private readonly redis: Redis, private readonly isBlockedPersistent: (a: string, b: string) => Promise<boolean> = async () => false) {}

  start() {
    if (!this.timer) this.timer = setInterval(() => { void this.tick().catch(() => undefined) }, this.intervalMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async enqueue(socket: Socket, raw: Record<string, unknown>) {
    const deviceId = socket.data.deviceId as string
    if (!deviceId) throw new Error('Missing anonymous device identity')
    const existingRoom = await this.redis.get(activeKey(deviceId))
    if (existingRoom) await this.endCall(deviceId, 'next', true)
    await this.removeFromQueues(deviceId)
    const location = this.normalizeLocation(raw.location)
    const entry: QueueEntry = {
      deviceId,
      socketId: socket.id,
      mode: validMode(raw.mode) ? raw.mode : 'video',
      language: cleanString(raw.language, 'English', 30),
      interests: Array.isArray(raw.interests) ? [...new Set(raw.interests.filter((item): item is string => typeof item === 'string').map((item) => item.slice(0, 24)))].slice(0, 10) : [],
      distance: validDistance(raw.distance) ? raw.distance : 'anywhere',
      gender: validGender(raw.gender) ? raw.gender : 'all',
      selfGender: validSelfGender(raw.selfGender) ? raw.selfGender : 'unspecified',
      aiGender: raw.aiGender === 'male' || raw.aiGender === 'female' ? raw.aiGender : 'unknown',
      location,
      enqueuedAt: Date.now(),
    }
    const key = queueKey(entry.mode)
    const priorityScore = entry.enqueuedAt
    await this.redis.multi()
      .hset(metaKey(entry.mode), deviceId, JSON.stringify(entry))
      .zadd(key, priorityScore, deviceId)
      .exec()
    socket.data.queueEntry = entry
    socket.emit('match:queued', { mode: entry.mode })
    return entry
  }

  async leave(deviceId: string) {
    await this.removeFromQueues(deviceId)
  }

  async createDirectMatch(aId: string, bId: string) {
    const [aSocket, bSocket] = await Promise.all([this.getDeviceSocket(aId), this.getDeviceSocket(bId)])
    if (!aSocket || !bSocket || await this.redis.get(activeKey(aId)) || await this.redis.get(activeKey(bId))) return false
    if (await this.isBlocked(aId, bId) || await this.isBlockedPersistent(aId, bId)) return false
    const now = Date.now()
    const entry = (deviceId: string, socketId: string, enqueuedAt: number): QueueEntry => ({ deviceId, socketId, enqueuedAt, mode: 'video', language: 'English', interests: [], distance: 'anywhere', gender: 'all', selfGender: 'unspecified', aiGender: 'unknown', location: null })
    await Promise.all([this.removeFromQueues(aId), this.removeFromQueues(bId)])
    const a = entry(aId, aSocket.id, now), b = entry(bId, bSocket.id, now + 1)
    await Promise.all([this.storeQueueEntry(a), this.storeQueueEntry(b)])
    await this.createMatch(a, b, 0)
    return true
  }

  async heartbeat(deviceId: string) {
    const roomId = await this.redis.get(activeKey(deviceId))
    if (roomId) await this.redis.multi().expire(activeKey(deviceId), 14_400).expire(roomKey(roomId), 14_400).exec()
  }

  async reconnect(socket: Socket) {
    const deviceId = socket.data.deviceId as string
    for (const mode of modes) {
      const raw = await this.redis.hget(metaKey(mode), deviceId)
      if (!raw) continue
      const entry = { ...JSON.parse(raw) as QueueEntry, socketId: socket.id }
      await this.redis.hset(metaKey(mode), deviceId, JSON.stringify(entry))
      socket.data.queueEntry = entry
    }
    const roomId = await this.redis.get(activeKey(deviceId))
    if (!roomId) return null
    const key = roomKey(roomId)
    const stored = await this.redis.hgetall(key)
    const entries = [stored.a, stored.b].filter(Boolean).map((value) => JSON.parse(value) as QueueEntry)
    const self = entries.find((entry) => entry.deviceId === deviceId)
    const partner = entries.find((entry) => entry.deviceId !== deviceId)
    if (!self || !partner) return null
    self.socketId = socket.id
    await this.redis.hset(key, 'a', JSON.stringify(entries[0]), 'b', JSON.stringify(entries[1]))
    await socket.join(roomId)
    const sharedInterests = self.interests.filter((interest) => partner.interests.some((item) => item.toLocaleLowerCase() === interest.toLocaleLowerCase()))
    const distance = this.distanceBetween(self.location, partner.location)
    return {
      roomId,
      partnerMeta: { sharedInterests, approximateDistance: formatApproxDistanceKm(distance), isInitiator: self.enqueuedAt < partner.enqueuedAt || (self.enqueuedAt === partner.enqueuedAt && self.deviceId < partner.deviceId) },
      turnCredentials: this.turnCredentials(self.deviceId),
    }
  }

  async endCall(deviceId: string, reason: 'next' | 'end' | 'disconnect', requeue: boolean) {
    const roomId = await this.redis.get(activeKey(deviceId))
    if (!roomId) return [] as QueueEntry[]
    const stored = await this.redis.hgetall(roomKey(roomId))
    const entries = [stored.a, stored.b].filter(Boolean).map((value) => JSON.parse(value) as QueueEntry)
    const otherId = entries.find((entry) => entry.deviceId !== deviceId)?.deviceId
    const roomHash = roomKey(roomId)
    const spaceCodes = (await Promise.all(entries.map((entry) => this.redis.get(`strangerly:space:owner-code:${entry.deviceId}`)))).filter((code): code is string => Boolean(code))
    const tx = this.redis.multi().del(roomHash)
    for (const entry of entries) tx.del(activeKey(entry.deviceId), `strangerly:space:device:${entry.deviceId}`, `strangerly:space:owner-code:${entry.deviceId}`)
    for (const code of spaceCodes) tx.del(`strangerly:space:code:${code}`)
    await tx.exec()
    this.io.to(`strangerly:space-call:${roomId}`).emit('space:ended')
    await this.io.in(`strangerly:space-call:${roomId}`).disconnectSockets(true)
    await this.io.in(roomId).socketsLeave(roomId)
    if (otherId) {
      const otherEntry = entries.find((entry) => entry.deviceId === otherId)!
      this.io.to(otherEntry.socketId).emit('call:ended', { reason, requeued: requeue })
    }
    if (requeue) {
      for (const entry of entries) {
        const socket = await this.getSocket(entry.socketId)
        if (socket) {
          const queued = { ...entry, enqueuedAt: Date.now() }
          await this.storeQueueEntry(queued)
          this.io.to(entry.socketId).emit('match:queued', { mode: queued.mode })
        }
      }
      return entries
    }
    return []
  }

  async blockCurrentPartner(deviceId: string) {
    const roomId = await this.redis.get(activeKey(deviceId))
    if (!roomId) return false
    const room = await this.redis.hgetall(roomKey(roomId))
    const entries = [room.a, room.b].filter(Boolean).map((value) => JSON.parse(value) as QueueEntry)
    const partner = entries.find((entry) => entry.deviceId !== deviceId)
    if (!partner) return false
    await this.redis.sadd(blockedKey(deviceId), partner.deviceId)
    return true
  }

  private async tick() {
    const lease = crypto.randomUUID()
    const acquired = await this.redis.set(this.lockKey, lease, 'PX', 1000, 'NX').catch(() => null)
    if (acquired !== 'OK') return
    try {
      for (const mode of modes) await this.matchMode(mode)
    } finally {
      await this.redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, this.lockKey, lease).catch(() => 0)
    }
  }

  private async matchMode(mode: Mode) {
    const ids = await this.redis.zrange(queueKey(mode), 0, 99)
    if (ids.length < 2) return
    const serialized = await this.redis.hmget(metaKey(mode), ...ids)
    const entries = serialized.filter((value): value is string => Boolean(value)).map((value) => JSON.parse(value) as QueueEntry)
    for (const entry of entries) if (Date.now() - entry.enqueuedAt > 30 * 60_000) await this.removeFromQueues(entry.deviceId)
    let best: { a: QueueEntry; b: QueueEntry; quality: number; rank: number } | null = null
    for (let i = 0; i < entries.length; i++) {
      const a = entries[i]
      if (Date.now() - a.enqueuedAt > 30 * 60_000) continue
      if (await this.redis.get(activeKey(a.deviceId))) { await this.removeFromQueues(a.deviceId); continue }
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j]
        if (Date.now() - b.enqueuedAt > 30 * 60_000) continue
        if (a.deviceId === b.deviceId || await this.redis.get(activeKey(b.deviceId))) continue
        if (!this.genderAllows(a, b) || await this.isBlocked(a.deviceId, b.deviceId) || await this.isBlockedPersistent(a.deviceId, b.deviceId)) continue
        const quality = this.softMatchQuality(a, b)
        const aged = Date.now() - Math.min(a.enqueuedAt, b.enqueuedAt) >= this.relaxAfterMs
        if (quality === 0 && !aged) continue
        const waitingPriority = Math.min(20, Math.floor((Date.now() - Math.min(a.enqueuedAt, b.enqueuedAt)) / 15_000))
        const rank = quality * 10 + waitingPriority
        if (!best || rank > best.rank) best = { a, b, quality, rank }
      }
    }
    if (best) await this.createMatch(best.a, best.b, best.quality)
  }

  private genderAllows(a: QueueEntry, b: QueueEntry) {
    const candidateGender = (candidate: QueueEntry): SelfGender => candidate.aiGender === 'male' ? 'man' : candidate.aiGender === 'female' ? 'woman' : 'unspecified'
    const allowed = (filter: Gender, candidate: SelfGender) => filter === 'all' || (filter === 'women' && candidate === 'woman') || (filter === 'men' && candidate === 'man')
    return allowed(a.gender, candidateGender(b)) && allowed(b.gender, candidateGender(a))
  }

  private async isBlocked(a: string, b: string) {
    const [ab, ba] = await Promise.all([this.redis.sismember(blockedKey(a), b), this.redis.sismember(blockedKey(b), a)])
    return ab === 1 || ba === 1
  }

  private softMatchQuality(a: QueueEntry, b: QueueEntry) {
    const language = a.language.toLocaleLowerCase() === b.language.toLocaleLowerCase()
    const shared = a.interests.filter((interest) => b.interests.some((item) => item.toLocaleLowerCase() === interest.toLocaleLowerCase())).length
    const distance = this.distanceBetween(a.location, b.location)
    const inBothRanges = this.withinRange(a.distance, distance) && this.withinRange(b.distance, distance)
    const proximity = distance === null ? 0 : Math.max(0, 3 - Math.floor(distance / 25))
    return (language ? 4 : 0) + Math.min(shared, 3) * 3 + (inBothRanges ? 2 : 0) + proximity
  }

  private distanceBetween(a: RoundedLocation | null, b: RoundedLocation | null) {
    return a && b ? approximateDistanceKm(a, b) : null
  }

  private withinRange(filter: Distance, distance: number | null) {
    if (filter === 'anywhere') return true
    if (distance === null) return false
    return distance <= (filter === '10km' ? 10 : 50)
  }

  private async createMatch(a: QueueEntry, b: QueueEntry, quality: number) {
    const roomId = crypto.randomUUID()
    const aInitiates = a.enqueuedAt < b.enqueuedAt || (a.enqueuedAt === b.enqueuedAt && a.deviceId < b.deviceId)
    const distance = this.distanceBetween(a.location, b.location)
    const sharedInterests = a.interests.filter((interest) => b.interests.some((item) => item.toLocaleLowerCase() === interest.toLocaleLowerCase()))
    const storedA = { ...a }, storedB = { ...b }
    const reserved = await this.redis.eval(
      "if redis.call('get', KEYS[5]) or redis.call('get', KEYS[6]) then return 0 end; if not redis.call('zscore', KEYS[1], ARGV[4]) or not redis.call('zscore', KEYS[3], ARGV[5]) then return 0 end; redis.call('zrem', KEYS[1], ARGV[4]); redis.call('hdel', KEYS[2], ARGV[4]); redis.call('zrem', KEYS[3], ARGV[5]); redis.call('hdel', KEYS[4], ARGV[5]); redis.call('set', KEYS[5], ARGV[1], 'EX', 14400); redis.call('set', KEYS[6], ARGV[1], 'EX', 14400); redis.call('hset', KEYS[7], 'a', ARGV[2], 'b', ARGV[3], 'quality', ARGV[6]); redis.call('expire', KEYS[7], 14400); return 1",
      7, queueKey(a.mode), metaKey(a.mode), queueKey(b.mode), metaKey(b.mode), activeKey(a.deviceId), activeKey(b.deviceId), roomKey(roomId), roomId, JSON.stringify(storedA), JSON.stringify(storedB), a.deviceId, b.deviceId, String(quality),
    )
    if (reserved !== 1) return
    const aPayload = { roomId, partnerMeta: { sharedInterests, approximateDistance: formatApproxDistanceKm(distance), isInitiator: aInitiates }, turnCredentials: this.turnCredentials(a.deviceId) }
    const bPayload = { roomId, partnerMeta: { sharedInterests, approximateDistance: formatApproxDistanceKm(distance), isInitiator: !aInitiates }, turnCredentials: this.turnCredentials(b.deviceId) }
    await Promise.all([this.io.in(a.socketId).socketsJoin(roomId), this.io.in(b.socketId).socketsJoin(roomId)])
    this.io.to(a.socketId).emit('match:found', aPayload)
    this.io.to(b.socketId).emit('match:found', bPayload)
  }

  private turnCredentials(deviceId: string) {
    const secret = process.env.TURN_SECRET || 'development-turn-secret'
    const expiry = Math.floor(Date.now() / 1000) + 30 * 60
    const username = `${expiry}:${deviceId}`
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64')
    return { urls: (process.env.TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean), username, credential, expiresAt: expiry }
  }

  private normalizeLocation(value: unknown): RoundedLocation | null {
    if (!value || typeof value !== 'object') return null
    const location = value as Record<string, unknown>
    if (typeof location.lat !== 'number' || typeof location.lng !== 'number' || !Number.isFinite(location.lat) || !Number.isFinite(location.lng) || location.lat < -90 || location.lat > 90 || location.lng < -180 || location.lng > 180) return null
    return { lat: Math.round(location.lat * 100) / 100, lng: Math.round(location.lng * 100) / 100 }
  }

  private async removeFromQueues(deviceId: string) {
    const tx = this.redis.multi()
    for (const mode of modes) { tx.zrem(queueKey(mode), deviceId); tx.hdel(metaKey(mode), deviceId) }
    await tx.exec()
  }

  private async storeQueueEntry(entry: QueueEntry) {
    const priorityScore = entry.enqueuedAt
    await this.redis.multi()
      .hset(metaKey(entry.mode), entry.deviceId, JSON.stringify(entry))
      .zadd(queueKey(entry.mode), priorityScore, entry.deviceId)
      .exec()
  }

  private async getSocket(socketId: string) {
    const local = this.io.sockets.sockets.get(socketId)
    if (local) return local
    const fetched = await this.io.in(socketId).fetchSockets()
    return fetched[0] ?? null
  }

  private async getDeviceSocket(deviceId: string) {
    const sockets = await this.io.in(`device:${deviceId}`).fetchSockets()
    return sockets[0] ?? null
  }
}
