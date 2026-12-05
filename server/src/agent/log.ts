import type { DB } from '../db.ts';

/* 问答审计日志：时间、IP（掩码 + 哈希）、问题、回答、引用、token、耗时、状态。
   只用于自查与排错；不对外提供接口。保留 45 天。 */

export type LogRow = {
  ipHash: string;
  ipMask: string;
  question: string;
  answer?: string;
  sources?: string;
  tokensIn?: number;
  tokensOut?: number;
  ms?: number;
  ok?: boolean;
  error?: string;
};

export function maskIp(ip: string): string {
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return `${v4[1]}.${v4[2]}.*.*`;
  if (ip.includes(':')) {
    const parts = ip.split(':').filter(Boolean);
    return `${parts.slice(0, 4).join(':')}::`;
  }
  return 'unknown';
}

export function ensureLogTable(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      ip_hash TEXT NOT NULL,
      ip_mask TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL DEFAULT '',
      sources TEXT NOT NULL DEFAULT '',
      tokens_in INTEGER NOT NULL DEFAULT 0,
      tokens_out INTEGER NOT NULL DEFAULT 0,
      ms INTEGER NOT NULL DEFAULT 0,
      ok INTEGER NOT NULL DEFAULT 1,
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_agent_logs_ts ON agent_logs(ts);
  `);
  pruneLogs(db);
}

export function pruneLogs(db: DB, days = 45): void {
  const cut = Date.now() - days * 86400_000;
  db.prepare('DELETE FROM agent_logs WHERE ts < ?').run(cut);
}

export function logAgent(db: DB, row: LogRow): void {
  db.prepare(`
    INSERT INTO agent_logs (ts, ip_hash, ip_mask, question, answer, sources, tokens_in, tokens_out, ms, ok, error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Date.now(),
    row.ipHash,
    row.ipMask,
    row.question.slice(0, 500),
    (row.answer ?? '').slice(0, 4000),
    row.sources ?? '',
    Math.round(row.tokensIn ?? 0),
    Math.round(row.tokensOut ?? 0),
    Math.round(row.ms ?? 0),
    row.ok === false ? 0 : 1,
    (row.error ?? '').slice(0, 300)
  );
}
