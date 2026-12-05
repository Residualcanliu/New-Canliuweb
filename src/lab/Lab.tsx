import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { profile as P, works } from '../site/profile.ts';
import { CHAPTERS, NOTE_TOTAL } from './knowledge.ts';

/* ── 卡片外壳：编号 + 标题 + 用到的 hook 标签 ── */
function Card({ title, en, children, grow }: {
  title: string; en: ReactNode;
  children: ReactNode; grow?: boolean;
}) {
  return (
    <section className={`lab-card${grow ? ' grow' : ''}`}>
      <header className="lab-card-head">
        <h3>{title}{en}</h3>
      </header>
      <div className="lab-card-body">{children}</div>
    </section>
  );
}

/* ── 在线状态：轮询 /api/agent/status，绿=在线，红=离线 ── */
function AiStatus() {
  const [state, setState] = useState<'checking' | 'online' | 'offline'>('checking');

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch('/api/agent/status', { cache: 'no-store' });
        const data = (await res.json()) as { enabled?: boolean; ready?: boolean };
        if (alive) setState(data.enabled && data.ready ? 'online' : 'offline');
      } catch {
        if (alive) setState('offline');
      }
    };
    void check();
    const timer = setInterval(check, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const label = state === 'online' ? '在线' : state === 'offline' ? '离线' : '检测中';
  return (
    <em className={`tm-status ${state}`} title={state === 'online' ? '问答服务可用' : '问答服务不可用'}>
      <i aria-hidden="true" />{label}
    </em>
  );
}

/* ── 终端：useState / useRef / useEffect ── */
type Line = { k: 'sys' | 'menu' | 'in' | 'out' | 'src'; t: string; id?: string; sources?: { no: number; label: string }[] };



const ASCII = [
  '█   █   ███   ████     ██   █████                 ███   █████',
  '██ ██  █   █  █   █   ███   █                    █   █    █  ',
  '█ █ █  █████  ████     ██   ████                 █████    █  ',
  '█   █  █   █  █        ██   █                    █   █    █  ',
  '█   █  █   █  █       ████  █████                █   █  █████'
];

function AsciiMark({ rows }: { rows: string[] }) {
  return <pre className="tm-banner" role="img" aria-label="XIAOLIU AI">{rows.join(String.fromCharCode(10))}</pre>;
}

/* 致谢名单：名字按显示宽度补空格（中文算 2 格），等宽字体下才对得齐 */
const CREDITS: [string, string][] = [
  ['繁星#3377', '美术指导'],
  ['Funkierry', '美术指导'],
  ['DeepSeek-V4.1', '技术指导'],
  ['Claude', '框架支持'],
  ['GPT-6 Sol', '美术支持'],
  ['WorkBuddy', '经费支持']
];
const dw = (s: string) => [...s].reduce((n, c) => n + (/[\u2e80-\u9fff\uff00-\uffef]/.test(c) ? 2 : 1), 0);
const creditsLines = (): Line[] => [
  { k: 'out', t: 'CREDITS / 致谢' },
  ...CREDITS.map(([who, role]) => ({
    k: 'out' as const,
    t: `${who}${' '.repeat(Math.max(2, 15 - dw(who)))}${role}`
  })),
  { k: 'out', t: '' },
  { k: 'out', t: '模板参考  https://github.com/Funkierry/the-masses-travels' },
  { k: 'out', t: '感谢你的访问，致以最高的感谢。' }
];

function Terminal() {
  const [lines, setLines] = useState<Line[]>([
    { k: 'menu', t: 'help      列出全部命令' },
    { k: 'menu', t: 'works     项目清单' },
    { k: 'menu', t: 'contact   邮箱与链接' },
    { k: 'menu', t: 'about     关于我' },
    { k: 'menu', t: 'credits   致谢名单' },
    { k: 'menu', t: 'date      当前时间' },
    { k: 'menu', t: '/ask 问题  站内问答，检索笔记与项目文档' },
    { k: 'menu', t: 'clear     清屏' },
    { k: 'sys', t: `GCH LAB · 2026 · 已载入 ${works.length} 个项目 / ${NOTE_TOTAL} 条笔记` }
  ]);
  const [val, setVal] = useState('');
  const [expanded, setExpanded] = useState(false);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const ask = async (q: string): Promise<void> => {
    const id = `ask-${Date.now()}`;
    setLines(v => [...v, { k: 'in', t: `/ask ${q}` }, { k: 'out', t: '…', id }]);

    let text = '';
    let sources: { no: number; label: string }[] = [];
    const paint = (t: string) => setLines(v => v.map(l => (l.id === id ? { ...l, t } : l)));

    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ messages: [{ role: 'user', content: q }] })
      });

      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        paint(`失败（${res.status}）：${j.error ?? '未知错误'}`);
        return;
      }
      if (!res.body) {
        paint('当前浏览器不支持流式读取');
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        let cut: number;
        while ((cut = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const ev = block.match(/^event: (.+)$/m)?.[1];
          const dataLine = block.match(/^data: (.+)$/m)?.[1];
          if (!ev || !dataLine) continue;

          const data = JSON.parse(dataLine) as {
            text?: string; error?: string; sources?: { no: number; heading: string }[]; score?: number;
          };
          if (ev === 'meta') {
            sources = (data.sources ?? []).map(s => ({ no: s.no, label: s.heading.split(' > ').slice(-1)[0] }));
          } else if (ev === 'delta' && data.text) {
            text += data.text;
            paint(text);
          } else if (ev === 'error') {
            text += `${text ? '\n' : ''}（${data.error ?? '生成失败'}）`;
            paint(text);
          }
        }
      }

      if (text.trim() === '') paint('（没有返回内容）');
      if (sources.length) setLines(v => [...v, { k: 'src', t: '', sources }]);
    } catch {
      paint('网络错误，稍后再试');
    }
  };

  const run = (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    const [head, ...rest] = cmd.split(/\s+/);
    const arg = rest.join(' ');
    let out = '';
    switch (head.toLowerCase()) {
      case 'help':
        out = 'help · about · works · contact · credits · whoami · date · /ask 问题 · clear';
        break;
      case 'about':
        out = P.bio;
        break;
      case 'works':
        out = works.map((w, i) => `${String(i + 1).padStart(2, '0')}  ${w.code.padEnd(8)} ${w.title.replace(/\n/g, ' ')}`).join('\n');
        break;
      case 'contact':
        out = `${P.contact.email}\n${P.contact.links.map(l => `${l.label}  ${l.url}`).join('\n')}`;
        break;
      case 'whoami':
        out = `${P.name.cn} / ${P.name.latin} — ${P.role}`;
        break;
      case 'date':
        out = new Date().toLocaleString('zh-CN');
        break;
      case 'ask':
      case '/ask':
        if (!arg) {
          out = '用法：/ask 你的问题，例如 /ask ComfyPortal 的队列是怎么设计的';
          break;
        }
        void ask(arg);
        setVal('');
        return;
      case 'credits':
      case 'thanks':
        setLines(v => [...v, { k: 'in', t: cmd }, ...creditsLines()]);
        setVal('');
        return;
      case 'sudo':
        out = '权限不足。不过可以先去看看作品集。';
        break;
      case 'clear':
        setLines([]);
        setVal('');
        return;
      default:
        out = arg ? `未知命令：${head} ${arg}` : `未知命令：${head} · 试试 help`;
    }
    setLines(v => [...v, { k: 'in', t: cmd }, { k: 'out', t: out }]);
    setVal('');
  };

  const view = (
    <>
      {expanded && <div className="tm-veil" onClick={() => setExpanded(false)} />}
      <div
        className={`tm${expanded ? ' is-expanded' : ''}`}
        onClick={() => document.getElementById('lab-cmd')?.focus()}
      >
      <header className="tm-xhead">
        <h3>AI_Lab<AiStatus /></h3>
      </header>
      <div className="tm-head">
        <AsciiMark rows={ASCII} />
      </div>
      <div className="tm-log" ref={log}>
        {lines.map((l, i) => l.k === 'src' ? (
          <details key={i} className="tm-src">
            <summary>来源 · {(l.sources ?? []).length} 条</summary>
            <div className="tm-src-list">
              {(l.sources ?? []).map(s => (
                <span key={s.no}>[#{s.no}] {s.label}</span>
              ))}
            </div>
          </details>
        ) : (
          <p key={i} className={`tm-line ${l.k}`}>
            <span className="tm-mark">{l.k === 'in' ? '›' : l.k === 'sys' ? '·' : ' '}</span>
            <span>{l.t}</span>
          </p>
        ))}
      </div>
      <div className="tm-quick">
        {['help', 'works', 'contact', 'credits', 'clear'].map(c => (
          <button key={c} type="button" onClick={() => run(c)}>{c}</button>
        ))}
        <button
          type="button"
          className="tm-expand"
          onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
          aria-label={expanded ? '收起终端' : '放大终端'}
        >
          {expanded ? '✕ 收起' : '⤢ 展开'}
        </button>
      </div>
      <form className="tm-prompt" onSubmit={e => { e.preventDefault(); run(val); }}>
        <span>›</span>
        <input
          id="lab-cmd"
          value={val}
          onChange={e => setVal(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          aria-label="终端命令输入"
          placeholder="help 或 /ask 你的问题"
        />
      </form>
      </div>
    </>
  );

  return expanded ? createPortal(view, document.body) : view;
}

/* ── 右侧：个人学习笔记（手风琴 + 分类 + 搜索） ── */
function Notes() {
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string[]>(['ag-1']);

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return CHAPTERS
      .filter(c => cat === 'all' || c.id === cat)
      .flatMap(c => c.notes.map(n => ({ ...n, chapter: c.label })))
      .filter(n => !kw || `${n.q} ${n.a} ${n.tag} ${n.chapter}`.toLowerCase().includes(kw));
  }, [cat, q]);

  const toggle = (id: string) => setOpen(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]);

  return (
    <section className="notes">
      <header className="notes-head">
        <div>
          <span className="notes-kicker">NOTES / 学习记录</span>
          <h3>个人学习笔记<em>{NOTE_TOTAL} 题 · 持续补</em></h3>
        </div>
        <label className="notes-search">
          <span>/</span>
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="搜：索引 / ReAct / 闭包"
            aria-label="搜索笔记"
            spellCheck={false}
          />
        </label>
      </header>

      <nav className="notes-tabs" aria-label="笔记分类">
        <button type="button" className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>
          全部<i>{NOTE_TOTAL}</i>
        </button>
        {CHAPTERS.map(c => (
          <button key={c.id} type="button" className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>
            {c.label}<i>{c.notes.length}</i>
          </button>
        ))}
      </nav>

      <div className="notes-list">
        {list.length === 0 && <p className="notes-empty">没有匹配的题。换个关键词，或点「全部」。</p>}
        {list.map((n, i) => {
          const isOpen = open.includes(n.id);
          return (
            <article key={n.id} className={`note${isOpen ? ' open' : ''}`}>
              <button type="button" className="note-head" onClick={() => toggle(n.id)} aria-expanded={isOpen}>
                <span className="note-idx">{String(i + 1).padStart(2, '0')}</span>
                <span className="note-q">{n.q}</span>
                <span className="note-tag">{n.tag}</span>
                <i className="note-plus" aria-hidden="true" />
              </button>
              <div className="note-body">
                <div><p>{n.a}</p></div>
              </div>
            </article>
          );
        })}
      </div>

      <footer className="notes-foot">
        <span>{cat === 'all' ? 'ALL CHAPTERS' : CHAPTERS.find(c => c.id === cat)?.en}</span>
        <span>点标题展开 · 可同时开多条</span>
      </footer>
    </section>
  );
}

export default function Lab() {
  return (
    <div className="lab">
      <div className="lab-left">
        <Card
          title="AI_Lab"
          en={<AiStatus />}
          grow
        >
          <Terminal />
        </Card>
      </div>
      <Notes />
    </div>
  );
}
