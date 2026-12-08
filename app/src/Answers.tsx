import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, type Menu } from './api';
import { Card, handBack, offerUndo, putAway, useAlive, usePutAway, type CardButton } from './Card';
import { Check, KindIcon } from './icons';
import { BoxLinks, Markdown } from './Markdown';
import { plainText } from './plain';

// His answers waiting to go, by key: a question's answer (n), his own words
// for a whole card (no n), or a quote reply (quote: the piece of the box's
// text, text: his words). One Send sends them all in one message: numbered
// answers first, as "n. text", by number; the rest after.
export interface Entry {
  n?: number;
  text: string;
  picks?: string[];
  words?: string;
  quote?: string;
}
export type Bundle = Record<string, Entry>;

export function compose(b: Bundle, keys: string[]) {
  const list = keys.map((k) => b[k]).filter((e): e is Entry => !!e && !!e.text.trim());
  const num = list.filter((e) => e.n != null).sort((x, y) => x.n! - y.n!);
  const rest = list.filter((e) => e.n == null);
  return [...num.map((e) => `${e.n}. ${e.text}`), ...rest.map((e) => e.text)].join('\n');
}

// One line of what goes, for the tray above the field.
export const oneLine = (text: string) => text.split('\n').filter(Boolean).join(' · ');

// yesno: Yes and No; one: pick one; any: pick several; words and text: a
// one-line field.
export type Kind = 'yesno' | 'one' | 'any' | 'words' | 'text';

// The answer a question gives: his words in its field, else his picks.
export function answerText(kind: string, picks: string[], words: string) {
  const w = words.replace(/\s+/g, ' ').trim();
  if (w) return w;
  if (kind === 'any') return picks.join(', ');
  return picks[0] || '';
}

export function entryFor(n: number, kind: string, picks: string[], words: string): Entry | null {
  const text = answerText(kind, picks, words);
  return text || words ? { n, text, picks, words } : null;
}

// A choice as the block reader gives it: plain words, or with a mark that
// it is the recommended one (a trailing *, or Claude's "(Recommended)") and
// a note (after " · ", or a note field).
export interface Choice {
  label: string;
  recommended?: boolean;
  note?: string;
}

export function choiceOf(o: unknown): Choice {
  if (o && typeof o === 'object') {
    const c = o as Record<string, unknown>;
    const base = choiceOf(String(c.label ?? c.text ?? c.value ?? ''));
    const note = typeof c.note === 'string' && c.note.trim() ? c.note.trim() : base.note;
    return { label: base.label, ...(c.recommended || base.recommended ? { recommended: true } : {}), ...(note ? { note } : {}) };
  }
  let s = String(o ?? '').trim();
  let note: string | undefined;
  const dot = s.indexOf(' · ');
  if (dot > 0) {
    note = s.slice(dot + 3).trim() || undefined;
    s = s.slice(0, dot).trim();
  }
  let recommended = false;
  if (/\s*\*$/.test(s) || /\s*\(recommended\)$/i.test(s)) {
    recommended = true;
    s = s.replace(/\s*(\*|\(recommended\))$/i, '');
  }
  return { label: s, ...(recommended ? { recommended } : {}), ...(note ? { note } : {}) };
}

// One question on a card: its number and words, what kind of answer it
// takes, and what he gave so far. done: the answer it went with, once sent
// ("skipped" when he moved past it).
export interface QRow {
  key: string;
  n: number;
  q: string;
  kind: Kind;
  choices: Choice[];
  picks: string[];
  words: string;
  done?: string;
}

const YESNO: Choice[] = [{ label: 'yes' }, { label: 'no' }];
const choicesOf = (r: QRow) => (r.kind === 'yesno' ? (r.choices.length ? r.choices : YESNO) : r.kind === 'one' || r.kind === 'any' ? r.choices : []);
const shown = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);
// An open question he gave an answer to, not sent yet.
export const given = (r: QRow) => r.done == null && (r.picks.length > 0 || !!r.words.trim());
const unanswered = (r: QRow) => r.done === 'skipped' || r.done === 'asked again';
const counts = (r: QRow) => (r.done != null ? !unanswered(r) : given(r));

// The question the keys go to: the first open one without an answer, else
// the last open one.
export const currentRow = (rows: QRow[]) => {
  const open = rows.filter((r) => r.done == null);
  return open.find((r) => !given(r)) ?? open[open.length - 1] ?? rows[rows.length - 1];
};

// What key 1 to 9 picks on a question: its choice by number; a second press
// takes it back. Null when it has no such choice.
export function keyPick(r: QRow, d: number): string[] | null {
  const c = choicesOf(r)[d - 1];
  if (!c || r.done != null) return null;
  const on = r.picks.includes(c.label);
  if (r.kind === 'any') return on ? r.picks.filter((p) => p !== c.label) : [...r.picks, c.label];
  return on ? [] : [c.label];
}

// What Enter picks on a question not answered yet: its recommended choice
// (once he took that back).
export function recommendedPick(r: QRow | undefined): string[] | null {
  if (!r || r.done != null || given(r)) return null;
  const c = choicesOf(r).find((x) => x.recommended);
  return c ? [c.label] : null;
}

// You decide on a card: what he answered himself goes as it is; every other
// open question goes back to the box as "n. you decide", and the tail says
// what that means.
export const DECIDE_TAIL = 'You decide: your recommended choice, else your best call. Then go on.';
export function decided(rows: QRow[]) {
  const list = rows.filter((r) => r.done == null).map((r) => ({ n: r.n, text: (given(r) && answerText(r.kind, r.picks, r.words)) || 'you decide' }));
  return { list, tail: list.some((a) => a.text === 'you decide') ? DECIDE_TAIL : '' };
}

// One fact about a question or a step, for its chip: what the box wrote
// after " · " ("Ship today? · Typical review: 1 day"), else a PR or a ticket
// it names. text: its words without that fact.
export function factIn(raw: string): { text: string; fact?: string } {
  const dot = raw.lastIndexOf(' · ');
  const after = dot > 0 ? raw.slice(dot + 3).trim() : '';
  if (after && after.length <= 48 && !/[?\n]/.test(after)) return { text: raw.slice(0, dot).trim(), fact: after };
  const pr = /\bPR\s*#?(\d+)/i.exec(raw);
  if (pr) return { text: raw, fact: `PR ${pr[1]}` };
  const ticket = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(raw);
  return ticket ? { text: raw, fact: ticket[1] } : { text: raw };
}

// One click answers once: a new card ignores clicks for its first 250 ms, so
// the second half of a double click that sent the last one cannot answer it.
export const WAKE = 250;

// A field for his words: one line, the full width, that grows a line at a
// time as his words wrap (up to 6, then it scrolls). Enter sends.
export function Field({
  value,
  onText,
  onEnter,
  onKey,
  className,
  placeholder,
  label,
  autoFocus,
}: {
  value: string;
  onText: (t: string) => void;
  onEnter: () => void;
  onKey?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  className?: string;
  placeholder?: string;
  label?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measured with no scroll bar, which would wrap his words a line early.
    el.style.overflowY = 'hidden';
    el.style.height = '';
    const most = parseFloat(getComputedStyle(el).lineHeight) * 6 + 16 || 124;
    const need = el.scrollHeight;
    el.style.height = `${Math.min(need, most)}px`;
    el.style.overflowY = need > most ? 'auto' : 'hidden';
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={'q-field grow' + (className ? ' ' + className : '')}
      value={value}
      autoFocus={autoFocus}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => onText(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onEnter();
        } else onKey?.(e);
      }}
    />
  );
}

// What he set on a live card, by box and question, so a switch to another
// box and back finds it as he left it, as the message box keeps his draft.
// Kept for an hour.
const held = new Map<string, { words: string; picks: Record<string, string[]>; at: number }>();

// How long ago, in a few characters: "now", "12m", "3h", "2d".
export function useAge(at?: string | number | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (at == null) return;
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [at]);
  if (at == null) return undefined;
  const m = Math.floor((Date.now() - (typeof at === 'number' ? at : Date.parse(at))) / 60000);
  if (!isFinite(m)) return undefined;
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

// One question: its number, its words, and its choices as chips (or a line
// for words). Nothing starts picked; the recommended choice is a hint.
export function QuestionRow({
  r,
  live,
  now,
  keys,
  onPick,
  onField,
  onEnter,
  fact,
  placeholder,
  solo,
  own,
  children,
}: {
  r: QRow;
  live: boolean;
  now: boolean;
  // One fact about it, in a chip after its words.
  fact?: string;
  // The keys 1 to 9 pick here: each choice shows its number on hover.
  keys: boolean;
  onPick: (picks: string[]) => void;
  onField: (text: string) => void;
  onEnter: () => void;
  // What its field for words says while empty.
  placeholder?: string;
  // The card's title says the question: the row is its answer only.
  solo?: boolean;
  // A row of choices also takes his own words, which win over a pick.
  own?: boolean;
  // Under its widget, in its column.
  children?: ReactNode;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const choices = choicesOf(r);
  live = live && r.done == null;
  const lit = hover != null ? choices.filter((c) => c.label === hover) : choices.filter((c) => r.picks.includes(c.label));
  const note = lit
    .map((c) => c.note)
    .filter(Boolean)
    .join(' · ');
  const gave = r.done ?? answerText(r.kind, r.picks, r.words);
  // Its own fact when the caller gives none.
  const part = fact !== undefined ? { text: r.q, fact } : factIn(r.q);
  return (
    <div className={'q-row' + (now ? ' q-cur' : '') + (solo ? ' q-solo' : '')}>
      {!solo && <span className="q-n">{r.n}</span>}
      <div className="q-main">
        {!solo && (
          <div className="q-q">
            <Markdown text={part.text} fold={false} />
          </div>
        )}
        {part.fact && <span className="fact-chip">{part.fact}</span>}
        {!live ? (
          gave && <span className={'q-ans' + (unanswered(r) ? ' skipped' : '')}>{gave}</span>
        ) : choices.length ? (
          <span className={'q-chips' + (keys ? ' keys' : '')} role="group" aria-label={`Answers to ${r.n}`}>
            {choices.map((c, i) => {
              const on = r.picks.includes(c.label);
              const next = r.kind === 'any' ? (on ? r.picks.filter((p) => p !== c.label) : [...r.picks, c.label]) : on ? [] : [c.label];
              return (
                <button
                  key={c.label}
                  type="button"
                  className={'btn q-chip' + (on ? ' on' : '') + (c.recommended ? ' rec' : '') + (r.kind === 'any' ? ' check' : '')}
                  aria-pressed={on}
                  title={c.recommended ? 'Recommended' : undefined}
                  onMouseEnter={() => setHover(c.label)}
                  onMouseLeave={() => setHover(null)}
                  onClick={(e) => e.detail < 2 && onPick(next)}
                >
                  {r.kind === 'any' && <span className="q-box">{on && <Check snap />}</span>}
                  {r.kind === 'yesno' ? shown(c.label) : c.label}
                  {keys && i < 9 && <kbd className="btn-key">{i + 1}</kbd>}
                </button>
              );
            })}
          </span>
        ) : (
          <Field value={r.words} placeholder={placeholder ?? 'Your answer'} label={`Your answer to ${r.n}`} onText={onField} onEnter={onEnter} />
        )}
        {live && own && choices.length > 0 && (writing || r.words ? (
          <Field value={r.words} autoFocus={writing && !r.words} placeholder="In your words" label={`Your own words for ${r.n}`} onText={onField} onEnter={onEnter} />
        ) : (
          <button type="button" className="q-own-link" onClick={() => setWriting(true)}>
            In your words
          </button>
        ))}
        {children}
      </div>
      {live && note && <div className="q-note">{note}</div>}
    </div>
  );
}

// Questions as one card. One question: the card's title asks it and its
// choices sit under it. Several: a row each with its number, its words and
// its choices, and "n of m" says how many he answered. "In your words" for
// an answer of his own. One Send, dim until there is something to send;
// the message box's arrow and Enter send the same (onSend). Sent, the card
// is grey rows, "question · answer", and a click opens it again.
export function QuestionCard({
  rows,
  live,
  done,
  title,
  words,
  onWords,
  onPick,
  onField,
  onSend,
  onDecide,
  onCancel,
  onClear,
  sending,
  at,
  own,
  all,
}: {
  rows: QRow[];
  live: boolean;
  done?: boolean;
  title?: string;
  // The card's own words; undefined: the card has no "In your words".
  words?: string;
  onWords?: (text: string) => void;
  onPick?: (r: QRow, picks: string[]) => void;
  onField?: (r: QRow, text: string) => void;
  onSend?: () => void;
  // You decide: the box takes its own call on each open question.
  onDecide?: () => void;
  onCancel?: () => void;
  onClear?: () => void;
  sending?: boolean;
  // When it asked: the card says how long ago.
  at?: string | number | null;
  // Each row of choices also takes his own words.
  own?: boolean;
  // Send waits until every question has an answer.
  all?: boolean;
}) {
  const [writing, setWriting] = useState(false);
  const [handing, setHanding] = useState(false);
  const born = useRef(Date.now());
  const alive = useAlive();
  const here = useContext(BoxLinks)?.here;
  const away = usePutAway(`q:${here ?? ''}|${rows[0]?.key ?? ''}|${rows[0]?.q ?? ''}`);
  const on = live && !done;
  const age = useAge(on ? at : null);
  const solo = rows.length === 1 && title == null && !done;
  const count = rows.filter(counts).length;
  const ready = all ? rows.every(given) : rows.some(given) || !!words?.trim();
  const head = title ?? (rows.length === 1 && (done || !count) ? (done ? (count ? 'Answered' : 'Skipped') : 'One question') : `${count} of ${rows.length} answered`);
  const label = rows.length > 1 ? 'Questions' : 'Question';
  const cur = on ? currentRow(rows) : undefined;
  const awake = () => Date.now() - born.current >= WAKE;
  // What a grey line names: the one question's words, or how many.
  const what = rows.length > 1 ? `${rows.length} questions` : plainText(factIn(rows[0]?.q ?? 'A question').text);

  // His words and picks outlive a switch to another box: kept as he sets
  // them, and given back when the card comes again with nothing set. What
  // he sent or handed back is never given back.
  const memo = `${here ?? ''}|${rows.map((r) => `${r.key}:${r.q}`).join('|')}`;
  const picked = rows.map((r) => r.picks.join('\u0001')).join('\u0002');
  const first = useRef(true);
  useEffect(() => {
    if (!on) return;
    if (sending) {
      held.delete(memo);
      return;
    }
    if (first.current) {
      first.current = false;
      const h = held.get(memo);
      if (h && Date.now() - h.at < 3600000) {
        if (h.words && !words && onWords) onWords(h.words);
        for (const r of rows) if (!r.picks.length && h.picks[r.key]?.length) onPick?.(r, h.picks[r.key]);
        return;
      }
    }
    const picks = Object.fromEntries(rows.filter((r) => r.picks.length).map((r) => [r.key, r.picks]));
    if (words?.trim() || Object.keys(picks).length) held.set(memo, { words: words ?? '', picks, at: Date.now() });
    else held.delete(memo);
  }, [on, memo, words, picked, sending]);

  const send = () => {
    if (sending || !ready) return;
    held.delete(memo);
    onSend?.();
  };
  const cancel = () => {
    held.delete(memo);
    onCancel?.();
  };
  // You decide, or a swipe right: the card folds at once and the undo bar
  // shows; the box gets it only once the bar ends.
  const decide = () => {
    if (!onDecide || sending || handing || !awake()) return;
    setHanding(true);
    offerUndo({
      text: `Handed back to ${here || 'the box'}`,
      run: () => {
        held.delete(memo);
        onDecide();
        if (alive.current) setHanding(false);
      },
      undo: () => alive.current && setHanding(false),
    });
  };
  // A swipe left: one grey line until he opens it again; Undo brings it back.
  const putItAway = () => {
    away.set(true);
    offerUndo({ text: 'Put away', run: () => {}, undo: () => away.set(false) });
  };

  // Keys on the card itself: 1 to 9 pick on the current question, Enter on
  // a choice takes the recommended one or sends, Escape clears the picks.
  function key(e: KeyboardEvent) {
    if (!on || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
    if (/^[1-9]$/.test(e.key) && !typing && cur) {
      const p = keyPick(cur, Number(e.key));
      if (p && awake()) onPick?.(cur, p);
      e.preventDefault();
    } else if (e.key === 'Enter' && !typing && t.closest('.q-chip')) {
      e.preventDefault();
      const rec = recommendedPick(cur);
      if (rec && cur) onPick?.(cur, rec);
      else send();
    } else if (e.key === 'Escape' && (!typing || !(t as HTMLInputElement).value) && (ready || writing)) {
      e.preventDefault();
      e.stopPropagation();
      setWriting(false);
      onClear?.();
    }
  }

  const list = (
    <div className="q-rows">
      {rows.map((r) => (
        <QuestionRow
          key={r.key}
          r={r}
          live={on}
          now={!!cur && r === cur && rows.length > 1}
          keys={!!cur && r === cur}
          solo={solo}
          own={own}
          onPick={(p) => awake() && onPick?.(r, p)}
          onField={(t) => onField?.(r, t)}
          onEnter={send}
        />
      ))}
      {on && words != null && (writing || !!words) && (
        <Field className="q-own" autoFocus={writing} value={words} placeholder="In your words" label="Your answer in your words" onText={(t) => onWords?.(t)} onEnter={send} />
      )}
    </div>
  );

  // Sent: one grey line per question, exactly what went.
  if (done)
    return (
      <div className="qcard-wrap">
        <Card
          className="qcard"
          done
          lines
          label={label}
          icon={<KindIcon kind="ask" />}
          lineIcon={<Check />}
          title={head}
          hint="Show the questions"
          line={
            <span className="q-lines">
              {rows.map((r) => (
                <span key={r.key} className="q-line">
                  {plainText(factIn(r.q).text)} · {r.done || 'skipped'}
                </span>
              ))}
            </span>
          }
        >
          {list}
        </Card>
      </div>
    );

  if (on && handing)
    return (
      <div className="qcard-wrap">
        <div className="wcard-line still" role="status">
          <span className="wcard-icon">
            <Check />
          </span>
          <span className="wcard-line-t">{what} · you decide</span>
        </div>
      </div>
    );

  if (on && away.gone)
    return (
      <div className="qcard-wrap">
        <button type="button" className="wcard-line" title="Show the questions" onClick={() => away.set(false)}>
          <span className="wcard-icon">
            <KindIcon kind="ask" />
          </span>
          <span className="wcard-line-t">{what} · put away</span>
        </button>
      </div>
    );

  const buttons: CardButton[] = [];
  if (on && onDecide) buttons.push({ label: 'You decide', quiet: true, onClick: decide, disabled: sending, title: 'It takes its recommended choice, else its own best call, and goes on' });
  if (on && onCancel) buttons.push({ label: 'Cancel', quiet: true, onClick: cancel, title: 'Esc' });
  if (on && onSend) buttons.push({ label: 'Send', right: true, main: ready, dim: !ready, onClick: send, disabled: sending || !ready, title: ready ? 'Enter' : all ? 'Answer each question first, or press You decide' : 'Pick an answer first' });
  const many = rows.length > 1;
  return (
    <div className="qcard-wrap" onKeyDown={key}>
      <Card
        className={'qcard' + (on ? '' : ' still') + (solo ? ' qsolo' : '')}
        icon={<KindIcon kind="ask" />}
        label={label}
        title={title ?? (solo && rows[0] ? <Markdown text={factIn(rows[0].q).text} fold={false} /> : '')}
        state={many ? `${count} of ${rows.length}` : age ? <span className="wcard-time">{age}</span> : undefined}
        tone={many ? 'asks' : undefined}
        hint={on ? '1 to 9 picks, Enter takes the blue one, Esc clears' : undefined}
        buttons={buttons}
        fixed
        swipe={on ? { right: onDecide ? handBack('You decide', decide) : undefined, left: putAway(putItAway) } : undefined}
      >
        {list}
      </Card>
    </div>
  );
}

// ---- Claude Code's own questions, several in one ask ----

// One of the questions the box waits on (electron/transcript.js, now.ask).
export interface MenuAsk {
  q: string;
  multi?: boolean;
  options: { label: string; note?: string }[];
}

// The same words Chat.tsx sends for You decide on one question.
const MENU_DECIDE = 'You decide: take your recommended choice, else your own best call, and go on.';

// What he set on the card and how far its Send got, by box and ask, so a
// switch to another box and back finds both. last: the screen the newest
// answer went to. over: the last question is answered.
interface MenuHeld {
  picks: Record<number, string[]>;
  words: Record<number, string>;
  run: { last: string; over?: boolean } | null;
  at: number;
}
const menus = new Map<string, MenuHeld>();
const flying = new Set<string>();
const wake = new Set<() => void>();
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const wakeAll = () => wake.forEach((f) => f());

// Which of the questions the terminal shows now: by its words, else by its
// choices. -1: none of them (the review step, or another menu).
function onScreen(asks: MenuAsk[], menu: Menu) {
  const q = plain(menu.question || '');
  let i = q ? asks.findIndex((a) => plain(a.q) === q) : -1;
  if (i < 0 && q.length > 12)
    i = asks.findIndex((a) => {
      const p = plain(a.q);
      return p.length > 12 && (p.startsWith(q) || q.startsWith(p) || q.includes(p));
    });
  if (i >= 0) return i;
  const labels = new Set(menu.options.map((o) => plain(choiceOf(o.label).label)));
  const hits = asks.map((a, k) => (a.options.length && a.options.every((o) => labels.has(plain(choiceOf(o.label).label))) ? k : -1)).filter((k) => k >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

// Every question of one ask on one card, with one Send. Claude Code shows
// them one at a time in the terminal: Send answers the one on screen, then
// each next one as it comes up, with what he set here. You decide answers
// the ones he left open with the hand-back words.
export function MenuQuestions({
  paneId,
  asks,
  menu,
  live,
  onCancel,
  onError,
}: {
  paneId: string;
  asks: MenuAsk[];
  menu: Menu;
  live: boolean;
  onCancel?: () => void;
  onError: (text: string) => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    wake.add(f);
    return () => {
      wake.delete(f);
    };
  }, []);
  const key = `${paneId}|${asks.map((a) => a.q).join('|')}`;
  const old = menus.get(key);
  const st: MenuHeld = old && Date.now() - old.at < (old.run?.over ? 15000 : 3600000) ? old : { picks: {}, words: {}, run: null, at: Date.now() };
  const set = (next: Partial<MenuHeld>) => {
    menus.set(key, { ...st, ...next, at: Date.now() });
    wakeAll();
  };
  const at = onScreen(asks, menu);
  const screen = `${menu.question}|${menu.options.map((o) => `${o.n}.${o.label}`).join('|')}`;
  const rows: QRow[] = asks.map((a, i) => ({
    key: `mq:${i}`,
    n: i + 1,
    q: a.q,
    kind: a.multi ? 'any' : 'one',
    choices: a.options.map(choiceOf),
    picks: st.picks[i] ?? [],
    words: st.words[i] ?? '',
  }));

  // The question on screen gets its answer, once, while a Send runs.
  useEffect(() => {
    const cur = menus.get(key);
    if (!cur?.run || cur.run.over || !live || at < 0 || flying.has(key) || cur.run.last === screen) return;
    flying.add(key);
    void (async () => {
      const mine = cur.picks[at] ?? [];
      const words = (cur.words[at] ?? '').replace(/\s+/g, ' ').trim() || (mine.length ? '' : MENU_DECIDE);
      const nums = mine.map((l) => menu.options.find((o) => plain(choiceOf(o.label).label) === plain(l))?.n).filter((n): n is number => n != null);
      const ask = `${menu.question}|${menu.options.length}`;
      let r: { ok: boolean; stale?: boolean; reason?: string };
      try {
        if (menu.multi) r = await api().submitMenu(paneId, nums, words || undefined, ask);
        else if (words || !nums.length) r = await api().answer(paneId, words || mine[0], ask);
        else r = await api().choose(paneId, nums[0], ask);
      } catch {
        r = { ok: false, reason: 'Not sent.' };
      }
      flying.delete(key);
      const now = menus.get(key) ?? cur;
      if (!r.ok && !r.stale) {
        onError(r.reason || 'Not sent.');
        menus.set(key, { ...now, run: null, at: Date.now() });
      } else menus.set(key, { ...now, run: { last: screen, over: r.ok && at === asks.length - 1 }, at: Date.now() });
      wakeAll();
    })();
  });

  // A Send that stands still for 10 s gives the card back to him.
  const stuck = st.run && !st.run.over ? `${st.run.last}|${screen}|${at}` : '';
  useEffect(() => {
    if (!stuck) return;
    const t = setTimeout(() => {
      const cur = menus.get(key);
      if (!cur?.run || cur.run.over || flying.has(key)) return;
      menus.set(key, { ...cur, run: null, at: Date.now() });
      onError('Not every answer went. Check the question in Terminal.');
      wakeAll();
    }, 10000);
    return () => clearTimeout(t);
  }, [stuck, key]);

  return (
    <QuestionCard
      rows={rows}
      live={live}
      own={menu.free != null}
      all
      onPick={(r, p) => set({ picks: { ...st.picks, [r.n - 1]: p }, words: { ...st.words, [r.n - 1]: r.kind === 'any' ? st.words[r.n - 1] ?? '' : '' } })}
      onField={(r, t) => set({ words: { ...st.words, [r.n - 1]: t } })}
      onSend={() => set({ run: { last: '' } })}
      onDecide={menu.free != null ? () => set({ run: { last: '' } }) : undefined}
      onCancel={
        onCancel
          ? () => {
              menus.delete(key);
              onCancel();
            }
          : undefined
      }
      onClear={() => set({ picks: {}, words: {} })}
      sending={!!st.run}
    />
  );
}
