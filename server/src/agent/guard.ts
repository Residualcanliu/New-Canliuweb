import crypto from 'node:crypto';
import type { DB } from '../db.ts';
import type { Cfg } from '../config.ts';

/* 额度控制：按 IP 与全局各记一份，按北京时间的自然日重置。
   IP 只存哈希，和留言表的做法一致。 */

export function ensureUsageTable(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_usage (
      day TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, ip_hash)
    )
  `);
}

export function hashIp(ip: string, salt: string): string {
  return crypto.createHash('sha256').update(ip + salt).digest('hex').slice(0, 16);
}

function todayCN(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

type Quota = { ok: true; day: string } | { ok: false; scope: 'ip' | 'total' };

export function takeQuota(db: DB, cfg: Cfg, ipHash: string): Quota {
  const day = todayCN();

  const total = (db.prepare('SELECT COALESCE(SUM(n), 0) AS t FROM agent_usage WHERE day = ?').get(day) as { t: number }).t;
  if (total >= cfg.agent.dailyTotal) return { ok: false, scope: 'total' };

  const mine = (db
    .prepare('SELECT COALESCE(n, 0) AS n FROM agent_usage WHERE day = ? AND ip_hash = ?')
    .get(day, ipHash) as { n: number } | undefined)?.n ?? 0;
  if (mine >= cfg.agent.dailyPerIp) return { ok: false, scope: 'ip' };

  db.prepare(`
    INSERT INTO agent_usage (day, ip_hash, n, tokens) VALUES (?, ?, 1, 0)
    ON CONFLICT(day, ip_hash) DO UPDATE SET n = n + 1
  `).run(day, ipHash);

  return { ok: true, day };
}

export function addTokens(db: DB, day: string, ipHash: string, tokens: number): void {
  db.prepare('UPDATE agent_usage SET tokens = tokens + ? WHERE day = ? AND ip_hash = ?')
    .run(tokens, day, ipHash);
}
