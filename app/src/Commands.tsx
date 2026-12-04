import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { api, type Box, type SlashCmd } from './api';
import { Card } from './Card';
import { Ring } from './icons';
import './commands.css';

// ---- the "/" list: what he can run in the open box ------------------------

const USED = 'cm-slash-used';
const used: Record<string, number> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(USED) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
})();

// The commands each box offers, read again after 30 seconds.
const lists = new Map<string, { at: number; list: SlashCmd[] }>();
const known = (paneId: string, name: string) => lists.get(paneId)?.list.find((c) => c.name === name);

// "/name" at the start of what he sends: counted, for most used first.
function countUse(name: string) {
  used[name] = (used[name] || 0) + 1;
  try {
    localStorage.setItem(USED, JSON.stringify(used));
  } catch {}
}

// How well a command fits what he typed after "/": lower is better, -1 not at all.
function fit(c: SlashCmd, q: string) {
  if (!q) return 0;
  const n = c.name.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  const base = n.slice(n.indexOf(':') + 1);
  if (base.startsWith(q)) return 1;
  if (n.split(/[:-]/).some((p) => p.startsWith(q))) return 2;
  if (n.includes(q)) return 3;
  if (q.length >= 5 && c.desc.toLowerCase().includes(q)) return 4;
  return -1;
}

// The list opens on "/" at the start of the message box and follows what he
// types until a space. Up and Down move, Enter runs the command, Tab or a
// click puts it in the box for words after it, Esc closes the list.
export function useSlash({ paneId, draft, onFill, onRun }: { paneId: string | null | undefined; draft: string; onFill: (text: string) => void; onRun: (text: string) => void }) {
  const m = /^\/([\w:.-]*)$/.exec(draft);
  const q = m ? m[1].toLowerCase() : null;
  const [cmds, setCmds] = useState<SlashCmd[]>(() => (paneId ? lists.get(paneId)?.list ?? [] : []));
  const [at, setAt] = useState(0);
  const [shut, setShut] = useState<string | null>(null);
  const items = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q == null || !paneId) return;
    const have = lists.get(paneId);
    if (have && Date.now() - have.at < 30000) return void setCmds(have.list);
    let live = true;
    api()
      .commands(paneId)
      .then((list) => {
        lists.set(paneId, { at: Date.now(), list });
        if (live) setCmds(list);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [q != null, paneId]);

  useEffect(() => setAt(0), [q]);
  // A draft that changed opens the list again after Esc.
  useEffect(() => {
    if (shut != null && shut !== draft) setShut(null);
  }, [draft]);

  const shown = useMemo(() => {
    if (q == null) return [];
    return cmds
      .map((c) => ({ c, f: fit(c, q) }))
      .filter((x) => x.f >= 0)
      .sort((a, b) => a.f - b.f || (used[b.c.name] || 0) - (used[a.c.name] || 0) || (q ? a.c.name.length - b.c.name.length : 0) || a.c.name.localeCompare(b.c.name))
      .slice(0, 300)
      .map((x) => x.c);
  }, [cmds, q]);

  const open = q != null && shut !== draft && shown.length > 0 && !!paneId;
  const now = Math.min(at, Math.max(0, shown.length - 1));

  useLayoutEffect(() => {
    if (!open) return;
    items.current?.querySelector('.slash-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [open, now]);

  function key(e: KeyboardEvent) {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return false;
    const n = shown.length;
    if (e.key === 'ArrowDown') setAt((now + 1) % n);
    else if (e.key === 'ArrowUp') setAt((now - 1 + n) % n);
    else if (e.key === 'Tab' && !e.shiftKey) onFill('/' + shown[now].name + ' ');
    else if (e.key === 'Enter' && !e.shiftKey) onRun('/' + shown[now].name);
    else if (e.key === 'Escape') setShut(draft);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  const list = open ? (
    <div className="pop-list slash-list" role="listbox" aria-label="Commands and skills">
      <div className="pop-items slash-items" ref={items}>
        {shown.map((c, i) => (
          <button
            key={c.name}
            role="option"
            aria-selected={i === now}
            className={'pop-item slash-item' + (i === now ? ' on' : '')}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => i !== now && setAt(i)}
            onClick={() => onFill('/' + c.name + ' ')}
          >
            <span className="slash-name">/{c.name}</span>
            {c.desc && <span className="slash-desc">{c.desc}</span>}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  return { open, key, list };
}

// ---- a command whose answer is a panel in the terminal --------------------

// The app's own commands: their answer shows in the chat (its buttons, a
// card) or the box ends.
const IN_CHAT = /^(clear|compact|context|model|effort|rename|rewind|remote-control|exit|quit)$/;

// After he sends a command, the terminal shows while its panel is up (/mcp,
// /status), and the chat comes back once the panel closes. A known panel
// command switches at once; any other command switches only when a panel
// shows within 4 seconds. A command with a text answer stays in the chat.
export function useAutoTerminal(box: Box | undefined, view: 'chat' | 'terminal', setView: (v: 'chat' | 'terminal') => void) {
  const want = useRef<{ paneId: string; at: number; shown: boolean; seen: boolean } | null>(null);
  const [, setTick] = useState(0);
  const latest = useRef(box);
  latest.current = box;
  const soon = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const w = want.current;
    if (!w) return;
    if (!box || box.paneId !== w.paneId) return void (want.current = null);
    const up = !!box.panel || !!box.menu;
    if (!w.shown) {
      if (Date.now() - w.at > 4000) return void (want.current = null);
      if (!box.panel || soon.current) return;
      // A panel that stays up 600 ms, not a screen caught mid-redraw.
      soon.current = setTimeout(() => {
        soon.current = null;
        const b = latest.current;
        if (want.current !== w || !b?.panel || b.paneId !== w.paneId) return;
        w.shown = w.seen = true;
        setView('terminal');
      }, 600);
      return;
    }
    // He went back to the chat himself.
    if (view !== 'terminal') return void (want.current = null);
    if (up) w.seen = true;
    else if (w.seen || Date.now() - w.at > 6000) {
      want.current = null;
      setView('chat');
    }
  });

  // queued: it runs once the box's turn ends; the field says if a panel opens then.
  return (paneId: string, text: string, queued: boolean) => {
    const m = /^\/([\w:.-]+)/.exec(text);
    if (!m) return;
    countUse(m[1]);
    const c = known(paneId, m[1]);
    if (queued || IN_CHAT.test(m[1]) || (c && c.kind !== 'built-in')) return;
    const w = { paneId, at: Date.now(), shown: !!c?.panel, seen: false };
    want.current = w;
    if (w.shown) setView('terminal');
    // The checks above run again once the waits are over.
    setTimeout(() => setTick((n) => n + 1), 4100);
    setTimeout(() => setTick((n) => n + 1), 6100);
  };
}

// ---- Stop, in the send button's place while the box works ----------------

export function StopButton({ paneId, onError }: { paneId: string; onError: (t: string) => void }) {
  return (
    <button
      aria-label="Stop"
      data-tip="Stop  Esc"
      className="send tip up ready stop"
      onClick={async () => {
        const r = await api().interrupt(paneId);
        if (!r.ok && r.reason) onError(r.reason);
      }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" />
      </svg>
    </button>
  );
}

// ---- /context, in the app's own look ---------------------------------------

interface Part {
  name: string;
  amount: string;
  pct: number;
}

// /context's answer: tokens used of the most, its share, and each part.
export function contextOf(t: string) {
  if (!/context usage/i.test(t.slice(0, 300))) return null;
  const total = /([\d.,]+[kKmM]?)\s*\/\s*([\d.,]+[kKmM]?)\s+tokens\s*\(([\d.]+)%\)/.exec(t);
  if (!total) return null;
  const parts: Part[] = [];
  for (const m of t.matchAll(/([A-Z][A-Za-z ]*?):\s+([\d.,]+[kKmM]?)\s+(?:tokens\s+)?\(([\d.]+)%\)/g)) parts.push({ name: m[1].trim(), amount: m[2], pct: Number(m[3]) });
  // The same in a table: | Part | Tokens | Share |
  if (!parts.length)
    for (const m of t.matchAll(/^\|\s*([A-Z][^|]*?)\s*\|\s*([\d.,]+[kKmM]?)\s*\|\s*([\d.]+)%\s*\|/gm)) parts.push({ name: m[1].trim(), amount: m[2], pct: Number(m[3]) });
  return { used: total[1], max: total[2], pct: Number(total[3]), parts };
}

const FREE = /^free space$/i;
const BUFFER = /buffer/i;

export function ContextCard({ text, fresh }: { text: string; fresh: boolean }) {
  const c = contextOf(text)!;
  const taken = c.parts.filter((p) => !FREE.test(p.name) && !BUFFER.test(p.name));
  const buffer = c.parts.find((p) => BUFFER.test(p.name));
  const free = c.parts.find((p) => FREE.test(p.name));
  return (
    <div className={'reply-group ctx-card' + (fresh ? ' rise' : '')}>
      <Card icon={<Ring share={c.pct / 100} className={'ring-ctx' + (c.pct >= 80 ? ' high' : '')} />} title="Context" state={`${c.used} of ${c.max} · ${Math.round(c.pct)}% full`} fixed>
        <div className="ctx-bar" aria-hidden="true">
          {taken.map((p, i) => (
            <span key={p.name} className="ctx-seg" style={{ width: `${p.pct}%`, opacity: Math.max(0.25, 1 - i * 0.11) }} />
          ))}
          {buffer && <span className="ctx-seg ctx-buffer" style={{ width: `${buffer.pct}%`, marginLeft: 'auto' }} />}
        </div>
        <div className="ctx-parts">
          {taken.map((p) => (
            <div key={p.name} className="ctx-part">
              <span>{p.name}</span>
              <span className="ctx-n">{p.amount}</span>
            </div>
          ))}
          {free && (
            <div className="ctx-part ctx-free">
              <span>Free</span>
              <span className="ctx-n">{free.amount}</span>
            </div>
          )}
          {buffer && (
            <div className="ctx-part ctx-free">
              <span>Kept for compacting</span>
              <span className="ctx-n">{buffer.amount}</span>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
