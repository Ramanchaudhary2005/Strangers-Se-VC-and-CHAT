import { PrismaNeon } from '@prisma/adapter-neon'
import { PrismaClient } from '@prisma/client'

export type ReportReason = 'nudity' | 'harassment' | 'underage' | 'spam'

const colors = ['Blue', 'Amber', 'Silver', 'Coral', 'Violet', 'Golden', 'Indigo', 'Jade', 'Crimson', 'Teal', 'Misty', 'Sunny']
const animals = ['Fox', 'Owl', 'Otter', 'Wolf', 'Panda', 'Robin', 'Lynx', 'Dolphin', 'Badger', 'Heron', 'Koala', 'Swan']
const randomAlias = () => `${colors[Math.floor(Math.random() * colors.length)]} ${animals[Math.floor(Math.random() * animals.length)]}`

export class SafetyStore {
  private readonly prisma: PrismaClient

  constructor(connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/strangerly') {
    this.prisma = new PrismaClient({ adapter: new PrismaNeon({ connectionString }) })
  }

  async ready() { await this.prisma.$connect() }

  async block(a: string, b: string) {
    await this.prisma.blockedPeer.createMany({ data: [{ blockerId: a, blockedId: b }], skipDuplicates: true })
  }

  async isBlocked(a: string, b: string) {
    return Boolean(await this.prisma.blockedPeer.findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] }, select: { blockerId: true } }))
  }

  async report(reporter: string, target: string, reason: ReportReason, subnetHash: string | null) {
    await this.prisma.report.create({ data: { reporterId: reporter, targetId: target, reason } })
    const recentReporters = await this.prisma.report.findMany({
      where: { targetId: target, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } },
      distinct: ['reporterId'],
      select: { reporterId: true },
    })
    const banned = recentReporters.length >= 3
    if (banned) {
      await this.prisma.deviceBan.upsert({
        where: { deviceId: target },
        create: { deviceId: target, subnetHash, reason: 'three reports in 15 minutes' },
        update: { subnetHash, reason: 'three reports in 15 minutes' },
      })
    }
    return banned
  }

  async isBanned(device: string, subnetHash: string | null) {
    return Boolean(await this.prisma.deviceBan.findFirst({
      where: { OR: [{ deviceId: device }, ...(subnetHash ? [{ subnetHash }] : [])] },
      select: { deviceId: true },
    }))
  }

  async friendship(a: string, b: string) {
    const [aId, bId] = [a, b].sort()
    return this.prisma.friendship.upsert({
      where: { aId_bId: { aId, bId } },
      create: { aId, bId, aAlias: randomAlias(), bAlias: randomAlias() },
      update: {},
      select: { aId: true, bId: true, aAlias: true, bAlias: true },
    })
  }

  async friends(device: string) {
    const friendships = await this.prisma.friendship.findMany({
      where: { OR: [{ aId: device }, { bId: device }] },
      select: { aId: true, bId: true, aAlias: true, bAlias: true },
    })
    return friendships.map((friendship) => ({
      deviceId: friendship.aId === device ? friendship.bId : friendship.aId,
      alias: friendship.aId === device ? friendship.bAlias : friendship.aAlias,
    }))
  }

  async areFriends(a: string, b: string) {
    return Boolean(await this.prisma.friendship.findFirst({ where: { OR: [{ aId: a, bId: b }, { aId: b, bId: a }] }, select: { id: true } }))
  }

  async allBlockedPairs() {
    return this.prisma.blockedPeer.findMany({ select: { blockerId: true, blockedId: true } })
  }

  async close() { await this.prisma.$disconnect() }
}
