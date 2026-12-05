import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/* 启动时把切片与向量读进内存。约 45 条、300 KB，常驻不会造成压力。
   注意：agent-data 更新后需要重启进程才会重新载入。
   数据文件放在 server/agent-data/，跟着代码一起部署。 */

export type Chunk = {
  chunk_id: string;
  doc_id: string;
  title: string;
  heading: string;
  text: string;
  chars: number;
};

const dir = fileURLToPath(new URL('../../agent-data/', import.meta.url));

function readJsonl<T>(file: string): T[] {
  return fs
    .readFileSync(dir + file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

const chunks = readJsonl<Chunk>('chunks.jsonl');
const byId = new Map(chunks.map((c) => [c.chunk_id, c]));

type VectorFile = { model: string; dim: number; items: { chunk_id: string; vector: number[] }[] };
const vectorFile = JSON.parse(fs.readFileSync(dir + 'vectors.json', 'utf8')) as VectorFile;
const vectors = vectorFile.items;

export const agentStore = {
  chunks,
  byId,
  vectors,
  dim: vectorFile.dim,
  model: vectorFile.model,
  get size() {
    return chunks.length;
  }
};
