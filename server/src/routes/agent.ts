import type { FastifyInstance } from 'fastify';
import type { DB } from '../db.ts';
import type { Cfg } from '../config.ts';
import { retrieve, type Hit } from '../agent/retrieve.ts';
import { buildPrompt, streamDeepSeek } from '../agent/llm.ts';
import { addTokens, ensureUsageTable, hashIp, takeQuota } from '../agent/guard.ts';
import { agentStore } from '../agent/store.ts';
import { ensureLogTable, logAgent, maskIp } from '../agent/log.ts';
import { ensureSettings, isAgentEnabled } from '../agent/settings.ts';
import { ensureBanTable, isBanned } from '../agent/ban.ts';

/* 站内问答：限流 → 额度 → 检索 → 流式生成（SSE）
   安全：密钥只在服务端；单 IP 与全局每日额度；命中分过低直接给兜底话术，不调模型。 */

type Msg = { role: 'user' | 'assistant'; content: string };

const MAX_QUESTION = 500;

/* 自我介绍不走向量检索，直接让模型按人设回答 */
const IDENTITY = /(你是谁|你叫什么|自我介绍|介绍一下你自己|小留)/;

function fallbackText(): string {
  const docs = [...new Set(agentStore.chunks.map((c) => c.title.split('：')[0]))];
  return `站内资料没有直接写到这个。我主要能聊 ${docs.slice(0, 3).join('、')}，以及站内学习笔记和站点规则，换个问法试试？`;
}

export function agentRoutes(app: FastifyInstance, db: DB, cfg: Cfg): void {
  ensureUsageTable(db);
  ensureLogTable(db);
  ensureSettings(db);
  ensureBanTable(db);

  app.get('/api/agent/status', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return {
      enabled: isAgentEnabled(db),
      ready: Boolean(cfg.agent.deepseekKey && cfg.agent.embedKey)
    };
  });

  app.post('/api/agent', {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } }
  }, async (req, reply) => {
    if (!isAgentEnabled(db)) {
      return reply.code(503).send({ error: '问答功能暂时关闭' });
    }
    if (!cfg.agent.deepseekKey || !cfg.agent.embedKey) {
      return reply.code(503).send({ error: '问答服务尚未配置' });
    }

    const body = (req.body ?? {}) as { messages?: Msg[] };
    const list = Array.isArray(body.messages) ? body.messages : [];
    const question = String(list.at(-1)?.content ?? '').trim();

    if (!question) return reply.code(400).send({ error: '问题不能为空' });
    if (question.length > MAX_QUESTION) return reply.code(413).send({ error: '问题太长' });

    const t0 = Date.now();
    const ip = (req.ip ?? '').replace(/^::ffff:/, '');
    const ipHash = hashIp(ip, cfg.hashSalt);
    const ipMask = maskIp(ip);

    if (isBanned(db, ipHash)) {
      logAgent(db, { ipHash, ipMask, question, ms: Date.now() - t0, ok: false, error: 'banned' });
      return reply.code(403).send({ error: '该地址暂时无法使用问答' });
    }

    const quota = takeQuota(db, cfg, ipHash);
    if (!quota.ok) {
      const msg = quota.scope === 'ip'
        ? `今天的问题额度用完了（${cfg.agent.dailyPerIp} 次），明天再来`
        : '今天的问答总量已用完，明天再来';
      logAgent(db, { ipHash, ipMask, question, ms: Date.now() - t0, ok: false, error: `quota:${quota.scope}` });
      return reply.code(429).send({ error: msg });
    }

    const identity = IDENTITY.test(question) && question.length <= 20;

    let hits: Hit[] = [];
    if (!identity) {
      try {
        hits = await retrieve(question, cfg, 5);
      } catch (err) {
        console.error('[agent] retrieve failed:', (err as Error).message);
        logAgent(db, { ipHash, ipMask, question, ms: Date.now() - t0, ok: false, error: `retrieve:${(err as Error).message}` });
        return reply.code(503).send({ error: '检索服务暂时不可用' });
      }
    }

    const best = hits[0]?.score ?? 0;
    const enough = identity || best >= cfg.agent.minScore;

    /* SSE：先给 meta（来源），再逐块 delta，最后 done */
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    const send = (event: string, data: unknown) => {
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const ac = new AbortController();
    raw.on('close', () => {
      if (!raw.writableEnded) ac.abort();
    });

    if (!enough) {
      const text = fallbackText();
      send('meta', { sources: [] });
      send('delta', { text });
      send('done', { tokens: 0, score: Number(best.toFixed(3)) });
      logAgent(db, {
        ipHash, ipMask, question, answer: text,
        ms: Date.now() - t0, ok: true, error: `fallback:${best.toFixed(3)}`
      });
      raw.end();
      return;
    }

    send('meta', {
      sources: hits.map((h, i) => ({
        no: i + 1,
        id: h.chunk.chunk_id,
        title: h.chunk.title,
        heading: h.chunk.heading,
        score: Number(h.score.toFixed(3))
      }))
    });

    const { system, user } = buildPrompt(question, hits);
    const srcIds = hits.map((h) => h.chunk.chunk_id).join(',');
    let answer = '';
    try {
      const usage = await streamDeepSeek(system, user, cfg, (text) => {
        answer += text;
        send('delta', { text });
      }, ac.signal);
      addTokens(db, quota.day, ipHash, usage.in + usage.out);
      send('done', { tokens: usage.in + usage.out });
      logAgent(db, {
        ipHash, ipMask, question, answer, sources: srcIds,
        tokensIn: usage.in, tokensOut: usage.out,
        ms: Date.now() - t0, ok: true
      });
    } catch (err) {
      console.error('[agent] llm failed:', (err as Error).message);
      if (!ac.signal.aborted) send('error', { error: '生成服务暂时不可用，稍后再试' });
      logAgent(db, {
        ipHash, ipMask, question, answer, sources: srcIds,
        ms: Date.now() - t0, ok: false,
        error: ac.signal.aborted ? 'client aborted' : `llm:${(err as Error).message}`
      });
    } finally {
      if (!raw.writableEnded) raw.end();
    }
  });
}
