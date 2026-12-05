import 'dotenv/config';

const bool = (v: string | undefined, d = false) => (v === undefined ? d : v === '1' || v === 'true');

export const cfg = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '127.0.0.1',
  dbPath: process.env.DB_PATH ?? 'data/site.db',
  adminUser: process.env.ADMIN_USER ?? 'admin',
  adminPass: process.env.ADMIN_PASS ?? '',
  adminIps: (process.env.ADMIN_IPS ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  secureCookie: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === '1' : process.env.NODE_ENV === 'production',
  sessionTtlMs: Number(process.env.SESSION_TTL_HOURS ?? 12) * 3600_000,
  /* 代理信任：生产只信任本机 Caddy（配合 Caddy 覆盖 XFF），开发不信任任何代理。
     否则客户端自带 X-Forwarded-For 就能伪造 IP，绕过限流与每日额度。 */
  trustProxy: (() => {
    const v = process.env.TRUST_PROXY;
    if (v === undefined) return process.env.NODE_ENV === 'production' ? '127.0.0.1' : false;
    if (v === '1' || v === 'true') return true;
    if (v === '0' || v === 'false') return false;
    return v;
  })(),
  hashSalt: process.env.HASH_SALT ?? 'dev-salt-change-me',
  isProd: process.env.NODE_ENV === 'production',

  /* Agent：密钥只从环境变量读，代码里不出现任何默认 key */
  agent: {
    deepseekKey: process.env.DEEPSEEK_API_KEY ?? '',
    deepseekBase: (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    deepseekModel: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
    embedBase: (process.env.EMBED_BASE_URL ?? '').replace(/\/+$/, ''),
    embedKey: process.env.EMBED_API_KEY ?? '',
    embedModel: process.env.EMBED_MODEL ?? '@cf/baai/bge-m3',
    dailyPerIp: Number(process.env.AGENT_DAILY_PER_IP ?? 20),
    dailyTotal: Number(process.env.AGENT_DAILY_TOTAL ?? 300),
    minScore: Number(process.env.AGENT_MIN_SCORE ?? 0.55),
    maxTokens: Number(process.env.AGENT_MAX_TOKENS ?? 800)
  }
};

export type Cfg = typeof cfg;
