import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api } from './api';
import type { Bundle, Entry } from './Answers';
import { Check, Icon } from './icons';
import { picUrl } from './Markdown';
import './viewer.css';

// A longer quote is cut: the box already has the whole text.
const MAX = 1500;

export function cleanQuote(s: string) {
  const t = s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return t.length > MAX ? t.slice(0, MAX).trimEnd() + '…' : t;
}

// His quote replies in the bundle, in the order he made them.
export const quotesOf = (b: Bundle | undefined) => Object.entries(b || {}).filter(([, e]) => e.quote != null);

export const quoteKey = () => 'quote:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Each quote as plain quoted lines with his reply under it, so the box reads
// them the same in the terminal.
export function quoteText(b: Bundle | undefined) {
  return quotesOf(b)
    .map(([, e]) => [...e.quote!.split('\n').map((l) => '> ' + l), e.text.trim()].filter(Boolean).join('\n'))
    .join('\n\n');
}

// A note on a picture quotes the picture: its path, for the box to open,
// and the spot he pinned, if any.
export function imageQuote(path: string, spot?: { x: number; y: number } | null) {
  const pin = spot ? ` · pin at ${Math.round(spot.x * 100)}% from the left, ${Math.round(spot.y * 100)}% from the top` : '';
  return `Image: ${path}${pin}`;
}

const IMAGE_QUOTE = /^Image: (\S+\.(?:png|jpe?g|gif|webp))( · pin at .+)?$/i;

// A quoted picture shows as itself, small, with "Image" or "Pinned spot".
export function QuoteHead({ quote }: { quote: string }) {
  const m = IMAGE_QUOTE.exec(quote);
  if (!m) return <>{quote}</>;
  return (
    <span className="quote-pic" title={m[1]}>
      <img src={picUrl(m[1])} alt="" />
      {m[2] ? 'Pinned spot' : 'Image'}
    </span>
  );
}

interface Pick {
  text: string;
  range: Range;
}

// The selection, when it lies inside one of the box's replies and not in the
// answer widgets under it.
function readPick(root: HTMLElement): Pick | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const host = el?.closest('[data-quote]');
  if (!host || !root.contains(host)) return null;
  const text = cleanQuote(withAddresses(sel.toString(), range, host));
  return text ? { text, range: range.cloneRange() } : null;
}

// A whole reply, as if he selected all of it.
function wholePick(host: HTMLElement): Pick | null {
  const range = document.createRange();
  range.selectNodeContents(host);
  const sel = window.getSelection();
  let raw = '';
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
    raw = sel.toString();
    sel.removeAllRanges();
  }
  const text = cleanQuote(withAddresses(raw || range.toString(), range, host));
  return text ? { text, range } : null;
}

// The box's replies in the chat, top to bottom.
const repliesIn = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-quote]'));

// A link or a file in the picked text goes to the box as its whole address,
// not the short words shown for it. One the pick cuts through counts too.
function withAddresses(text: string, range: Range, host: Element) {
  let out = text;
  let from = 0;
  for (const a of Array.from(host.querySelectorAll('a[title], code.md-file[title]'))) {
    if (!range.intersectsNode(a)) continue;
    const full = a.getAttribute('title') || '';
    const shown = a.textContent || '';
    if (!full || !shown || full === shown) continue;
    const at = out.indexOf(shown, from);
    if (at >= 0) {
      out = out.slice(0, at) + full + out.slice(at + shown.length);
      from = at + full.length;
    } else if (a.contains(range.startContainer)) {
      // The pick starts inside it: the text starts with its tail.
      for (let k = Math.min(shown.length, out.length); k > 0; k--)
        if (out.startsWith(shown.slice(-k))) {
          out = full + out.slice(k);
          from = full.length;
          break;
        }
    } else if (a.contains(range.endContainer)) {
      // The pick ends inside it: the text ends with its head.
      for (let k = Math.min(shown.length, out.length); k > 0; k--)
        if (out.endsWith(shown.slice(0, k))) {
          out = out.slice(0, out.length - k) + full;
          break;
        }
    }
  }
  return out;
}

// Where the range ends, in the chat's scrolled content. Null once its text
// is gone from the page.
function endOf(range: Range, root: HTMLElement) {
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  const last = rects[rects.length - 1];
  if (!last) return null;
  const o = root.getBoundingClientRect();
  return { x: last.right - o.left + root.scrollLeft, y: last.bottom - o.top + root.scrollTop };
}

// A small text field: Enter keeps, Escape closes, Shift or Option+Enter
// makes a new line.
function Field({
  value,
  label,
  placeholder,
  onChange,
  onKeep,
  onDrop,
  onBlur,
}: {
  value: string;
  label: string;
  placeholder?: string;
  onChange: (t: string) => void;
  onKeep: () => void;
  onDrop: () => void;
  onBlur?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = Math.min(120, el.scrollHeight) + 'px';
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      spellCheck={false}
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onDrop();
        } else if (e.key === 'Enter' && e.altKey) {
          e.preventDefault();
          document.execCommand('insertText', false, '\n');
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onKeep();
        }
      }}
    />
  );
}

// Lives inside the scrolling chat. A selection in a box's reply gets a small
// Reply button at its end; Reply opens a bubble there for his words. A reply
// under the pointer gets a reply button and a copy button just outside its
// right edge, for the whole reply; the keyboard reaches them with Tab, and Up
// and Down move them. Copy takes the reply's Markdown, which its bubble
// carries in data-quote.
export function Quoter({
  scroller,
  on,
  onKeep,
  onLeave,
  onDone,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  on: boolean;
  onKeep: (quote: string, reply: string) => void;
  // The chat goes away with words still in the bubble: keep them.
  onLeave: (quote: string, reply: string) => void;
  onDone: () => void;
}) {
  const [pick, setPick] = useState<Pick | null>(null);
  const [open, setOpen] = useState<Pick | null>(null);
  const [reply, setReply] = useState('');
  // The reply the whole-reply button is on.
  const [over, setOver] = useState<HTMLElement | null>(null);
  // The reply just copied, while its tick shows.
  const [copied, setCopied] = useState<HTMLElement | null>(null);
  const tick = useRef(0);
  const btn = useRef<HTMLButtonElement>(null);
  const whole = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const now = useRef({ open, reply, onKeep, onLeave, onDone, over });
  now.current = { open, reply, onKeep, onLeave, onDone, over };

  function finish(keep: boolean, refocus = true) {
    const { open: o, reply: r } = now.current;
    if (!o) return;
    if (keep) now.current.onKeep(o.text, r.trim());
    setOpen(null);
    setReply('');
    if (refocus) now.current.onDone();
  }

  useEffect(() => {
    const root = scroller.current;
    if (!on || !root) {
      setPick(null);
      if (now.current.open) finish(!!now.current.reply.trim(), false);
      return;
    }
    const inside = (el: HTMLElement | null, t: EventTarget | null) => !!el && t instanceof Node && el.contains(t);
    const up = (e: MouseEvent) => {
      if (inside(bubble.current, e.target) || inside(btn.current, e.target)) return;
      setTimeout(() => setPick(readPick(root)), 0);
    };
    // A click elsewhere closes the bubble: his words are kept, an empty one goes.
    const down = (e: MouseEvent) => {
      if (inside(btn.current, e.target)) return;
      setPick(null);
      if (now.current.open && !inside(bubble.current, e.target)) finish(!!now.current.reply.trim(), false);
    };
    const change = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed) setPick(null);
    };
    document.addEventListener('mouseup', up);
    document.addEventListener('mousedown', down, true);
    document.addEventListener('selectionchange', change);
    return () => {
      document.removeEventListener('mouseup', up);
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('selectionchange', change);
    };
  }, [on]);

  // The reply under the pointer. On the way from it to its button, and while
  // the keyboard is on the button, it stays.
  useEffect(() => {
    const root = scroller.current;
    if (!on || !root) {
      setOver(null);
      return;
    }
    const keyboard = () => !!whole.current?.contains(document.activeElement);
    const move = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || whole.current?.contains(t)) return;
      const host = t.closest?.('[data-quote]') as HTMLElement | null;
      if (host && root.contains(host)) {
        if (host !== now.current.over) setOver(host);
        return;
      }
      const h = now.current.over;
      if (!h || keyboard()) return;
      const r = h.getBoundingClientRect();
      const end = whole.current ? whole.current.getBoundingClientRect().right + 4 : r.right + 44;
      if (e.clientX >= r.right - 2 && e.clientX <= end && e.clientY >= r.top - 6 && e.clientY <= r.top + 40) return;
      setOver(null);
    };
    const leave = () => {
      if (!keyboard()) setOver(null);
    };
    root.addEventListener('mousemove', move);
    root.addEventListener('mouseleave', leave);
    return () => {
      root.removeEventListener('mousemove', move);
      root.removeEventListener('mouseleave', leave);
    };
  }, [on]);

  // The whole-reply button sits just outside its reply's right edge, at its
  // top, as far right as the chat allows.
  useLayoutEffect(() => {
    const root = scroller.current;
    const el = whole.current;
    if (!root || !el || !over || !over.isConnected) return;
    const r = over.getBoundingClientRect();
    const o = root.getBoundingClientRect();
    el.style.left = Math.min(r.right - o.left + root.scrollLeft + 6, root.clientWidth - el.offsetWidth - 4) + 'px';
    el.style.top = r.top - o.top + root.scrollTop + 'px';
  });

  const target = () => {
    const root = scroller.current;
    const o = now.current.over;
    return o?.isConnected ? o : root ? repliesIn(root).pop() : undefined;
  };

  function copyWhole() {
    const host = target();
    const md = host?.dataset.quote;
    if (!host || !md) return;
    api().copy(md);
    setCopied(host);
    clearTimeout(tick.current);
    tick.current = window.setTimeout(() => setCopied(null), 800);
  }
  useEffect(() => () => clearTimeout(tick.current), []);

  function quoteWhole() {
    const host = target();
    const p = host && wholePick(host);
    if (!p) return;
    setOver(null);
    setPick(null);
    setReply('');
    setOpen(p);
  }

  useEffect(
    () => () => {
      const { open: o, reply: r } = now.current;
      if (o && r.trim()) now.current.onLeave(o.text, r.trim());
    },
    [],
  );

  // The button or bubble follows its text when the chat moves under it.
  useLayoutEffect(() => {
    const root = scroller.current;
    const cur = open ?? pick;
    const el = open ? bubble.current : btn.current;
    if (!root || !cur || !el) return;
    const end = endOf(cur.range, root);
    if (!end) return;
    const left = Math.max(12, Math.min(end.x - (open ? 40 : 6), root.clientWidth - el.offsetWidth - 12));
    el.style.left = left + 'px';
    el.style.top = end.y + 6 + 'px';
  });

  // A bubble opened low in the chat scrolls into view.
  useLayoutEffect(() => {
    const root = scroller.current;
    const el = bubble.current;
    if (!open || !root || !el) return;
    const bottom = el.offsetTop + el.offsetHeight + 12;
    if (bottom > root.scrollTop + root.clientHeight) root.scrollTop = bottom - root.clientHeight;
  }, [open]);

  // The quoted piece stays marked while he writes.
  useEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const Mark = (window as unknown as { Highlight?: new (r: Range) => unknown }).Highlight;
    if (!open || !reg || !Mark) return;
    reg.set('cm-quote', new Mark(open.range));
    return () => {
      reg.delete('cm-quote');
    };
  }, [open]);

  return (
    <>
      {pick && !open && (
        <button
          ref={btn}
          className="quote-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setOpen(pick);
            setPick(null);
            setReply('');
          }}
        >
          <Icon name="reply" />
          Reply
        </button>
      )}
      {on && !open && !pick && (
        <div
          ref={whole}
          className={'say-tools' + (over?.isConnected ? ' on' : '')}
          onMouseDown={(e) => e.preventDefault()}
          onFocus={() => {
            const root = scroller.current;
            if (root && !now.current.over) setOver(repliesIn(root).pop() ?? null);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
          }}
          onKeyDown={(e) => {
            const root = scroller.current;
            if (!root || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            const list = repliesIn(root);
            const at = list.indexOf(now.current.over as HTMLElement);
            const next = list[Math.max(0, Math.min(list.length - 1, (at < 0 ? list.length : at) + (e.key === 'ArrowUp' ? -1 : 1)))];
            if (!next) return;
            setOver(next);
            next.scrollIntoView({ block: 'nearest' });
          }}
        >
          <button className="icon-btn tip" aria-label="Reply to this message" data-tip="Reply" onClick={quoteWhole}>
            <Icon name="reply" />
          </button>
          <button className="icon-btn tip" aria-label="Copy this reply" data-tip="Copy" onClick={copyWhole}>
            {copied && copied === over ? <Check snap /> : <Icon name="copy" />}
          </button>
        </div>
      )}
      {open && (
        <div ref={bubble} className="quote-bubble">
          {/* Escape closes it; his words, if any, go in the tray as with Enter. */}
          <Field value={reply} label="Your reply to the quote" placeholder="Reply" onChange={setReply} onKeep={() => finish(true)} onDrop={() => finish(!!now.current.reply.trim())} />
          <button className="qb-add tip up" aria-label="Add this reply" data-tip="Add this reply" onClick={() => finish(true)}>
            <Check />
          </button>
        </div>
      )}
    </>
  );
}

// What waits for Send, just above the message field: one line per quote
// reply. A click on a reply edits it. His picks show on their card only.
export function Tray({
  quotes,
  onReply,
  onRemove,
  onDone,
}: {
  quotes: [string, Entry][];
  onReply: (key: string, text: string) => void;
  onRemove: (key: string) => void;
  onDone: () => void;
}) {
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  // Leaving the field saves, and so do Enter and Escape: his words are kept.
  const cur = useRef(editing);
  cur.current = editing;
  if (!quotes.length) return null;
  const save = () => {
    const e = cur.current;
    if (!e) return;
    cur.current = null;
    onReply(e.key, e.text.trim());
    setEditing(null);
  };
  return (
    <div className="quote-tray">
      {quotes.map(([key, e]) =>
        editing?.key === key ? (
          <div key={key} className="qt-line editing">
            <span className="qt-quote">
              <QuoteHead quote={e.quote!} />
            </span>
            <Field
              value={editing.text}
              label="Your reply to the quote"
              placeholder="Reply"
              onChange={(t) => setEditing({ key, text: t })}
              onKeep={() => {
                save();
                onDone();
              }}
              onDrop={() => {
                save();
                onDone();
              }}
              onBlur={save}
            />
          </div>
        ) : (
          <div key={key} className="qt-line">
            <button className="qt-main" title="Edit your reply" onClick={() => setEditing({ key, text: e.text })}>
              <span className="qt-quote">
                <QuoteHead quote={e.quote!} />
              </span>
              {e.text && <span className="qt-reply">{e.text}</span>}
            </button>
            <button className="qt-x" aria-label="Remove this reply" title="Remove this reply" onClick={() => onRemove(key)}>
              ×
            </button>
          </div>
        ),
      )}
    </div>
  );
}
