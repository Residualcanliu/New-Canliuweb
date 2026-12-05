import type { DB } from '../db.ts';

/* 运行期开关：存在 settings 表，后台可改，不用重启进程。 */

export function ensureSettings(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    INSERT OR IGNORE INTO settings (key, value) VALUES ('agent_enabled', '1');
  `);
}

export function isAgentEnabled(db: DB): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'agent_enabled'").get() as { value: string } | undefined;
  return (row?.value ?? '1') !== '0';
}

export function setAgentEnabled(db: DB, on: boolean): void {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('agent_enabled', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(on ? '1' : '0');
}
