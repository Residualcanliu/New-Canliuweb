import type { DB } from '../db.ts';

/* IP 封禁：按哈希存，不保存原始地址；到期自动失效。 */

export type BanRow = {
  ip_hash: string;
  ip_mask: string;
  reason: string;
  created_at: number;
  expires_at: number;
};

export function ensureBanTable(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_bans (
      ip_hash TEXT PRIMARY KEY,
      ip_mask TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    DELETE FROM agent_bans WHERE expires_at < ?;
  `.replace('?', String(Date.now())));
}

export function isBanned(db: DB, ipHash: string): boolean {
  const row = db.prepare('SELECT expires_at FROM agent_bans WHERE ip_hash = ?').get(ipHash) as
    | { expires_at: number }
    | undefined;
  return Boolean(row && row.expires_at > Date.now());
}

export function addBan(db: DB, ipHash: string, ipMask: string, hours = 168, reason = ''): void {
  const now = Date.now();
  const expires = now + Math.max(1, hours) * 3600_000;
  db.prepare(`
    INSERT INTO agent_bans (ip_hash, ip_mask, reason, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(ip_hash) DO UPDATE SET
      ip_mask = excluded.ip_mask,
      reason = excluded.reason,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at
  `).run(ipHash, ipMask, reason.slice(0, 120), now, expires);
}

export function removeBan(db: DB, ipHash: string): void {
  db.prepare('DELETE FROM agent_bans WHERE ip_hash = ?').run(ipHash);
}

export function listBans(db: DB): BanRow[] {
  return db.prepare('SELECT * FROM agent_bans WHERE expires_at > ? ORDER BY created_at DESC LIMIT 50')
    .all(Date.now()) as BanRow[];
}
