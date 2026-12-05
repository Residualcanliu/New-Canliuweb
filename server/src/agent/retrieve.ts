import type { Cfg } from '../config.ts';
import { agentStore, type Chunk } from './store.ts';

/* 检索：问题向量化 → 与库里的块算余弦 → 取 topK。
   查询向量做一个小缓存，相同问题不重复花钱。 */

const cache = new Map<string, number[]>();
const CACHE_MAX = 300;

function remember(key: string, vec: number[]): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, vec);
}

export async function embed(text: string, cfg: Cfg): Promise<number[]> {
  const key = text.trim();
  const hit = cache.get(key);
  if (hit) return hit;

  if (!cfg.agent.embedBase || !cfg.agent.embedKey) throw new Error('embedding 未配置');

  const res = await fetch(`${cfg.agent.embedBase}/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.agent.embedKey}` },
    body: JSON.stringify({ model: cfg.agent.embedModel, input: [key], encoding_format: 'float' }),
    signal: AbortSignal.timeout(12_000)
  });

  if (!res.ok) throw new Error(`embedding HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { embedding?: number[] }[] };
  const vec = json.data?.[0]?.embedding;
  if (!Array.isArray(vec) || vec.length === 0) throw new Error('embedding 返回为空');

  remember(key, vec);
  return vec;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-8);
}

export type Hit = { chunk: Chunk; score: number };

export async function retrieve(question: string, cfg: Cfg, k = 5): Promise<Hit[]> {
  const qvec = await embed(question, cfg);
  return agentStore.vectors
    .map((it) => ({ chunk: agentStore.byId.get(it.chunk_id), score: cosine(qvec, it.vector) }))
    .filter((x): x is Hit => Boolean(x.chunk))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
