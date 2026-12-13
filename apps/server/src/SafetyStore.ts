import { Pool } from 'pg'

export type ReportReason = 'nudity' | 'harassment' | 'underage' | 'spam'
const schema = `
CREATE TABLE IF NOT EXISTS "BlockedPeer" ("blockerId" TEXT NOT NULL, "blockedId" TEXT NOT NULL, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY ("blockerId", "blockedId"));
CREATE TABLE IF NOT EXISTS "Report" ("id" BIGSERIAL PRIMARY KEY, "reporterId" TEXT NOT NULL, "targetId" TEXT NOT NULL, "reason" TEXT NOT NULL, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS "Report_target_created_idx" ON "Report" ("targetId", "createdAt");
CREATE TABLE IF NOT EXISTS "DeviceBan" ("deviceId" TEXT PRIMARY KEY, "subnetHash" TEXT, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "reason" TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS "DeviceBan_subnet_idx" ON "DeviceBan" ("subnetHash");
CREATE TABLE IF NOT EXISTS "Friendship" ("id" BIGSERIAL PRIMARY KEY, "aId" TEXT NOT NULL, "bId" TEXT NOT NULL, "aAlias" TEXT NOT NULL, "bAlias" TEXT NOT NULL, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE ("aId", "bId"));
`
export class SafetyStore {
  private pool: Pool
  constructor(connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/strangerly') { this.pool = new Pool({ connectionString, max: 10 }) }
  async ready() { await this.pool.query(schema) }
  async block(a: string, b: string) { await this.pool.query('INSERT INTO "BlockedPeer" ("blockerId", "blockedId") VALUES ($1, $2) ON CONFLICT DO NOTHING', [a, b]) }
  async isBlocked(a: string, b: string) { const r = await this.pool.query('SELECT 1 FROM "BlockedPeer" WHERE ("blockerId"=$1 AND "blockedId"=$2) OR ("blockerId"=$2 AND "blockedId"=$1) LIMIT 1', [a,b]); return r.rowCount! > 0 }
  async report(reporter: string, target: string, reason: ReportReason, subnetHash: string | null) {
    const c = await this.pool.connect()
    try {
      await c.query('BEGIN')
      await c.query('INSERT INTO "Report" ("reporterId", "targetId", "reason") VALUES ($1,$2,$3)', [reporter,target,reason])
      await c.query('COMMIT')
      const count = await this.pool.query('SELECT COUNT(DISTINCT "reporterId")::int AS count FROM "Report" WHERE "targetId"=$1 AND "createdAt">NOW()-INTERVAL \'15 minutes\'', [target])
      const banned = count.rows[0].count >= 3
      if (banned) await this.pool.query('INSERT INTO "DeviceBan" ("deviceId", "subnetHash", "reason") VALUES ($1,$2,\'three reports in 15 minutes\') ON CONFLICT ("deviceId") DO UPDATE SET "subnetHash"=EXCLUDED."subnetHash"', [target,subnetHash])
      return banned
    } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  }
  async isBanned(device: string, subnetHash: string | null) { const r = await this.pool.query('SELECT 1 FROM "DeviceBan" WHERE "deviceId"=$1 OR ($2::text IS NOT NULL AND "subnetHash"=$2) LIMIT 1', [device, subnetHash]); return r.rowCount! > 0 }
  async friendship(a: string,b: string) {
    const [aId,bId] = [a,b].sort();
    const animal = ['Fox','Owl','Otter','Wolf','Panda','Robin','Lynx','Dolphin','Badger','Heron','Koala','Swan']
    const color = ['Blue','Amber','Silver','Coral','Violet','Golden','Indigo','Jade','Crimson','Teal','Misty','Sunny']
    const alias = () => `${color[Math.floor(Math.random()*color.length)]} ${animal[Math.floor(Math.random()*animal.length)]}`
    await this.pool.query('INSERT INTO "Friendship" ("aId","bId","aAlias","bAlias") VALUES ($1,$2,$3,$4) ON CONFLICT ("aId","bId") DO NOTHING', [aId,bId,alias(),alias()])
    const r = await this.pool.query('SELECT "aId","bId","aAlias","bAlias" FROM "Friendship" WHERE "aId"=$1 AND "bId"=$2', [aId,bId])
    return r.rows[0]
  }
  async friends(device: string) { const r = await this.pool.query('SELECT "aId","bId","aAlias","bAlias" FROM "Friendship" WHERE "aId"=$1 OR "bId"=$1', [device]); return r.rows.map((row) => ({ deviceId: row.aId === device ? row.bId : row.aId, alias: row.aId === device ? row.bAlias : row.aAlias })) }
  async areFriends(a: string,b: string) { const r = await this.pool.query('SELECT 1 FROM "Friendship" WHERE ("aId"=$1 AND "bId"=$2) OR ("aId"=$2 AND "bId"=$1)', [a,b]); return r.rowCount! > 0 }
  async allBlockedPairs() { const r = await this.pool.query('SELECT "blockerId","blockedId" FROM "BlockedPeer"'); return r.rows as { blockerId: string; blockedId: string }[] }
  async close() { await this.pool.end() }
}
