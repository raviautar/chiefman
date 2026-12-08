import { cloneElement, isValidElement, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { api, Ask, Box, Draft, Item, MAX_SEND, Menu, Result, tooLong, type TurnNow } from './api';
import { Arrow, Check, Icon } from './icons';
import { Markdown, More, PictureOpen, picsOf, picUrl, Unfolded, useFold } from './Markdown';
import { ImageStack, type Pic } from './ImageStack';
import { ImageViewer } from './ImageViewer';
import { FindBar, findAll, paint, unpaint } from './Find';
import { Bundle, choiceOf, compose, currentRow, DECIDE_TAIL, decided, Entry, entryFor, keyPick, MenuQuestions, oneLine, QRow, QuestionCard, recommendedPick, type Kind } from './Answers';
import { QuoteHead, quoteKey, quotesOf, quoteText, Quoter, Tray } from './Quotes';
import { LiveTimeline, NowFailed, NowLine, SaveProtocol, StartLine, TurnCard } from './Turn';
import { Jump, NEW_LINE, usePlace } from './Place';
import { WinLine } from './Wins';
import { CardData, CardKeys, Cards, CHECK_NOW, inferActions, isDismissed, turnDid, type CardSend } from './Blocks';
import { LiveDock } from './Live';
import { PermCard, permOptions, PlanCard } from './Approve';
import { feedbackBusy } from './Feedback';
import { ContextCard, contextOf, QuickSheet, Spark, StopButton, useSlash, type Quick } from './Commands';
import { MadeCard } from './Made';
import './chat.css';

export interface ChatState {
  items: Item[];
  fresh: Set<string>;
  // The turn that runs now, if any.
  now: TurnNow | null;
  loaded: boolean;
  // How many full loads this chat had.
  reset?: number;
}

export interface Pending {
  id: string;
  t: string;
  n: string;
  base: number;
  queued: boolean;
  // A skill button's run: a quiet line, not his bubble.
  skill?: boolean;
  // His answers from the widgets: one folded line, not his bubble.
  answer?: boolean;
}

// A message of his that answers a reply's questions by number, its first
// lines "n. ...": the one line those fold to, each answer by its number,
// and what he wrote after them (rest), or null.
export function answerLine(text: string, asks?: Ask[]) {
  const lines = text.split('\n');
  const nums: string[] = [];
  const by: Record<number, string> = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    const m = /^(\d{1,2})[.)]\s+(\S.*)$/.exec(l);
    if (!m || (asks && !asks.some((a) => a.n === Number(m[1])))) break;
    nums.push(l);
    by[Number(m[1])] = m[2].trim();
  }
  if (!nums.length) return null;
  return { line: oneLine(nums.join('\n')), by, rest: lines.slice(i).join('\n').trim() };
}

// How a reply's questions closed: answered by number from the card (by:
// each answer), in his own words, or skipped.
// again: the questions a newer reply asked again (all of them: how is
// 'again').
interface Closed {
  how: 'answered' | 'words' | 'skipped' | 'again';
  by?: Record<number, string>;
  again?: string[];
}

// His messages sent with a card's "In your words", as the log will keep
// them, so that card closes as answered in his words. The newest 300 are
// kept across restarts.
const OWN = 'cm-own-words';
const ownWords: string[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(OWN) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
})();
const plainWords = (s: string) =>
  s
    .replace(/[*_`#>|[\]()~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
export function keepOwnWords(text: string) {
  const n = plainWords(text);
  if (!n) return;
  const i = ownWords.indexOf(n);
  if (i >= 0) ownWords.splice(i, 1);
  ownWords.push(n);
  if (ownWords.length > 300) ownWords.splice(0, ownWords.length - 300);
  try {
    localStorage.setItem(OWN, JSON.stringify(ownWords));
  } catch {}
}

// Messages a card's button sent (Done, Do it for me, Check now, an action),
// as the log will keep them: the item the card sits under (at), the card
// (`${at}:${index}`, `${at}:asks`), its kind and the button's words. Such a
// message folds only its own card; every other card stays as it was. The
// newest 300 are kept across restarts.
export type SentKind = 'asks' | 'turn' | 'actions' | 'waiting' | 'fix';
interface CardSent {
  t: string;
  at: string;
  card: string;
  kind: SentKind;
  label: string;
}
const SENT = 'cm-card-sent';
const cardSent: CardSent[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(SENT) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.t === 'string' && typeof x.at === 'string' && typeof x.card === 'string') : [];
  } catch {
    return [];
  }
})();
export function keepCardSent(text: string, at: string, card: string, kind: SentKind, label: string) {
  const t = plainWords(text);
  if (!t) return;
  cardSent.push({ t, at, card, kind, label });
  if (cardSent.length > 300) cardSent.splice(0, cardSent.length - 300);
  try {
    localStorage.setItem(SENT, JSON.stringify(cardSent));
  } catch {}
}

// Which of his messages (and of those still waiting to go) a card sent: a
// message whose words a card sent, after that card's item and after his own
// last message (a card sends only while it is open).
export function cardSends(items: Item[], pending: Pending[] = []) {
  const out = new Map<string, CardSent>();
  if (!cardSent.length) return out;
  const index = new Map(items.map((x, i) => [x.id, i]));
  let own = -1;
  const look = (t: string, j: number) => {
    const w = plainWords(t);
    for (let k = cardSent.length - 1; k >= 0; k--) {
      const e = cardSent[k];
      if (e.t !== w) continue;
      const i = index.get(e.at);
      if (i != null && i > own && i < j) return e;
    }
    return null;
  };
  items.forEach((x, j) => {
    if (x.k === 'work' && x.id.startsWith('u:')) own = j;
    if (x.k !== 'you') return;
    const e = look(x.t, j);
    if (e) out.set(x.id, e);
    else own = j;
  });
  for (const p of pending) {
    if (p.skill) continue;
    const e = look(p.t, items.length);
    if (e) out.set(p.id, e);
    else break;
  }
  return out;
}

// One suggested next message, for a reply that ends offering the next step
// ("Want me to merge it?" suggests "Yes, merge it"). None for a choice
// between two things ("… or wait?"). Tab takes it.
const OFFER = /(?:^|[.!:]\s+|\n)\s*(?:(?:do you )?want me to|should I|shall I|would you like me to|ready for me to|can I go ahead and)\s+([^?\n]{2,90})\?\s*$/i;
const SWAP: Record<string, string> = { i: 'you', "i'm": "you're", "i've": "you've", "i'll": "you'll", my: 'your', mine: 'yours', myself: 'yourself', your: 'my', yours: 'mine' };
export function suggestOf(text: string) {
  const m = OFFER.exec(text.replace(/\*\*|__|`/g, '').trimEnd());
  if (!m || /\bor\b/i.test(m[1])) return null;
  const rest = m[1]
    .replace(/\b(I'm|I've|I'll|I|my|mine|myself|your|yours)\b/g, (w) => SWAP[w.toLowerCase()] ?? w)
    .replace(/\b(tell|show|send|ping|give|remind|let|notify|update|ask|message) you\b/gi, '$1 me')
    .trim();
  return rest ? `Yes, ${rest}` : null;
}

// His message quotes a piece of the reply (its "> " lines).
function quotes(msg: string, reply: string) {
  const q = plainWords(
    msg
      .split('\n')
      .filter((l) => /^\s*>/.test(l))
      .map((l) => l.replace(/^\s*>\s?/, ''))
      .join(' '),
  );
  return q.length >= 3 && plainWords(reply).includes(q.slice(0, 60));
}

// Which reply's questions are still open (live), which of his messages
// answered questions (only what he wrote after the answers shows), and how
// the other questions closed. His message right after them answers them by
// number from the card (answered), or in his own words (words) when he used
// the card's "In your words" or quoted the reply. Any other message, a skill
// run, a command, a shell line or a newer reply with questions of its own
// moves past them (skipped). A message another card sent (Do it for me on a
// your-turn card) leaves them open. pending: what waits to go, in line.
export function askState(items: Item[], pending: Pending[] = []) {
  const answers: Record<string, string> = {};
  const closed: Record<string, Closed> = {};
  let live: string | null = null;
  const sends = cardSends(items, pending);
  const turn = (i: Item) => i.k === 'you' || (i.k === 'work' && i.id.startsWith('u:'));
  const asks = (i: Item) => i.k === 'box' && !!i.asks?.length;
  const said = (t: string) => !/^\s*[/!]/.test(t);
  const own = (t: string, reply: Item) => said(t) && (ownWords.includes(plainWords(t)) || quotes(t, reply.t));
  // His You decide's closing words show on the card, not as his bubble.
  const rest = (t: string) => t.replace(DECIDE_TAIL, '').trim();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!asks(it)) continue;
    const other = (id: string) => {
      const s = sends.get(id);
      return !!s && s.card !== `${it.id}:asks`;
    };
    const after = items.slice(i + 1).find((x) => (turn(x) && !other(x.id)) || asks(x));
    const next = pending.find((p) => !other(p.id));
    if (after && !turn(after)) {
      // A newer reply that asks the same again: those rows say so.
      const later = new Set(after.asks!.map((a) => plainWords(a.q)));
      const again = it.asks!.map((a) => plainWords(a.q)).filter((q) => later.has(q));
      closed[it.id] = { how: again.length === it.asks!.length ? 'again' : 'skipped', again };
    }
    else if (!after) {
      const a = next?.answer ? answerLine(next.t, it.asks!) : null;
      if (!next) live = it.id;
      else if (next.skill || !said(next.t)) closed[it.id] = { how: 'skipped' };
      else closed[it.id] = a ? { how: 'answered', by: a.by } : { how: next.answer || own(next.t, it) ? 'words' : 'skipped' };
    } else {
      const a = after.k === 'you' ? answerLine(after.t, it.asks!) : null;
      if (a) {
        answers[after.id] = rest(a.rest);
        closed[it.id] = { how: 'answered', by: a.by };
      } else closed[it.id] = { how: after.k === 'you' && own(after.t, it) ? 'words' : 'skipped' };
    }
  }
  return { live, answers, closed };
}

// A reply's questions as card rows, with his picks so far, or once closed
// with what each went with. Nothing starts picked: a send carries only what
// he picked or typed; You decide takes the recommended choice.
function askRows(id: string, asks: Ask[], bundle: Bundle, closed?: Closed): QRow[] {
  return asks.map((a) => {
    const key = `${id}:${a.n}`;
    const e = closed ? undefined : bundle[key];
    const done = !closed ? undefined : closed.how === 'words' ? 'in your words' : closed.again?.includes(plainWords(a.q)) ? 'asked again' : closed.by?.[a.n] || 'skipped';
    const choices = (a.options as unknown[]).map(choiceOf);
    return { key, n: a.n, q: a.q, kind: a.kind as Kind, choices, picks: e?.picks ?? [], words: e?.words ?? '', done };
  });
}

// How each of the box's replies shows: its text, and the cards under it.
// The cards are open (live) until he sends something of his own after the
// reply; a card's own button folds only that card (shut: by its index, the
// message it sent). A waiting card also closes when the box says more. A
// last line shaped 'Reply "X" to …' on the newest reply becomes a button. A
// block not closed yet shows only once the box is done. owner: the reply
// whose newest open card takes the keys. after: his own next message.
interface ReplyView {
  text: string;
  cards: CardData[];
  live: boolean;
  waitLive: boolean;
  shut: Map<number, string>;
  after?: string;
}
function replyViews(items: Item[], open: boolean, busy: boolean, pending: Pending[], sends: Map<string, CardSent>) {
  let lastTurn = -1;
  let lastReply = -1;
  const shutBy = new Map<string, Map<number, string>>();
  const shutOne = (id: string, text: string) => {
    const s = sends.get(id);
    const n = s ? Number(s.card.slice(s.at.length + 1)) : NaN;
    if (!s || !Number.isInteger(n)) return;
    if (!shutBy.has(s.at)) shutBy.set(s.at, new Map());
    shutBy.get(s.at)!.set(n, text);
  };
  items.forEach((x, i) => {
    if ((x.k === 'you' && !sends.has(x.id)) || (x.k === 'work' && x.id.startsWith('u:'))) lastTurn = i;
    if (x.k === 'box' && !x.mono && !x.id.startsWith('o:')) lastReply = i;
    if (x.k === 'you') shutOne(x.id, x.t);
  });
  for (const p of pending) shutOne(p.id, p.t);
  if (pending.some((p) => !sends.has(p.id))) open = false;
  // His own next message after each place.
  const next: (string | undefined)[] = new Array(items.length);
  for (let i = items.length - 1, t: string | undefined; i >= 0; i--) {
    next[i] = t;
    const x = items[i];
    if (x.k === 'you' && !sends.has(x.id)) t = x.t;
  }
  const views = new Map<string, ReplyView>();
  let owner: string | null = null;
  items.forEach((m, i) => {
    if (m.k !== 'box' || m.mono) return;
    const live = open && i > lastTurn;
    const shut = shutBy.get(m.id) ?? new Map<number, string>();
    const cards: CardData[] = [...(m.cards ?? [])];
    let text = m.t;
    const inferred = live && i === lastReply && !m.asks?.length && !cards.some((c) => c.kind === 'actions') && !isDismissed(`${m.id}:${cards.length}`) ? inferActions(m.t) : null;
    if (inferred) {
      text = inferred.text;
      cards.push({ kind: 'actions', buttons: inferred.buttons, hint: inferred.line });
    }
    // A block still being written shows nothing until the turn ends.
    if (m.tail && !(busy && i > lastTurn)) text = [text, m.tail].filter(Boolean).join('\n\n');
    if (!cards.length && text === m.t) return;
    views.set(m.id, { text, cards, live, waitLive: live && i === lastReply, shut, after: next[i] });
    if (live && cards.some((c, n) => c.kind !== 'waiting' && !shut.has(n))) owner = m.id;
  });
  return { views, owner };
}

type Attachment = Draft['atts'][number];

// A shell line's output; a long one shows its last lines until he opens it.
const SHELL_SHOWN = 12;
function ShellOut({ id, text, fresh }: { id: string; text: string; fresh: boolean }) {
  const [open, setAll] = useState(false);
  const found = useContext(Unfolded) != null;
  const all = open || found;
  const ls = useMemo(() => text.split('\n'), [text]);
  const long = ls.length > SHELL_SHOWN + 8;
  return (
    <div className={'shell-wrap' + (fresh ? ' rise' : '')} data-item={id}>
      <pre className="say shell-out">{long && !all ? ls.slice(-SHELL_SHOWN).join('\n') : text}</pre>
      {long && (
        <button type="button" className="md-more" aria-expanded={all} onClick={() => setAll(!open)}>
          {all ? 'Show less' : `Show all ${ls.length} lines`}
        </button>
      )}
    </div>
  );
}

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

// A picture he attached, served by the app from its attachments folder.
export const attUrl = (p: string) => 'cm-att://f/' + encodeURIComponent(p.slice(p.lastIndexOf('/') + 1));

// His words read as the box's do (Markdown); a command or a shell line stays
// as he typed it.
function Words({ text }: { text: string }) {
  if (/^\s*[/!]/.test(text)) return <>{text}</>;
  return <Markdown text={text} fold={false} />;
}

// His quote replies: each quoted piece with his note on it (the lines right
// under it) is one small block with a rule beside both; what he wrote after
// an empty line is his message, at full size.
function Quoted({ text }: { text: string }) {
  if (!/^> /m.test(text)) return <Words text={text} />;
  const parts: { q: string[] | null; t: string[]; open: boolean }[] = [];
  for (const l of text.split('\n')) {
    const last = parts[parts.length - 1];
    if (l.startsWith('> ')) {
      if (last?.q && last.open && !last.t.length) last.q.push(l.slice(2));
      else parts.push({ q: [l.slice(2)], t: [], open: true });
    } else if (last?.q) {
      if (!l.trim()) last.open = false;
      else if (last.open) last.t.push(l);
      else parts.push({ q: null, t: [l], open: true });
    } else if (last) last.t.push(l);
    else parts.push({ q: null, t: [l], open: true });
  }
  return (
    <>
      {parts.map((p, i) => {
        const t = p.t.join('\n').replace(/^\n+|\n+$/g, '');
        const q = p.q ? p.q.join('\n').trim() : '';
        if (q)
          return (
            <div key={i} className="you-q">
              <span className="you-quote">
                <QuoteHead quote={q} />
              </span>
              {t && (
                <div className="you-note">
                  <Words text={t} />
                </div>
              )}
            </div>
          );
        return t ? (
          <div key={i} className="you-line">
            <Words text={t} />
          </div>
        ) : null;
      })}
    </>
  );
}

// His whole message as he sent it. One over about 8 lines shows its first
// lines, with Show all.
const CLIP_OVER = 8;

function Clip({ text }: { text: string }) {
  const f = useFold();
  const found = useContext(Unfolded) != null;
  const long = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 84)), 0) > CLIP_OVER;
  return (
    <>
      <div ref={f.ref} className={'you-text' + (long ? (f.open || found ? ' open' : ' cut') : '')}>
        <Quoted text={text} />
      </div>
      {long && <More open={f.open} onClick={f.toggle} />}
    </>
  );
}

// His attached files, in the order he sent them; a picture he noted is part
// of his quote, not an attachment.
const attsIn = (attachDir: string) => new RegExp(`(?<!> Image: )(${attachDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[A-Za-z0-9._-]+)`);

export function YouText({ text, attachDir, onOpen }: { text: string; attachDir: string; onOpen: (url: string) => void }) {
  if (!attachDir || !text.includes(attachDir + '/')) return <Clip text={text} />;
  const parts = text.split(attsIn(attachDir));
  const words = parts.filter((_p, i) => i % 2 === 0).join(' ').trim();
  const files = parts.filter((_p, i) => i % 2 === 1);
  // Several pictures: one stack, then any other files.
  const pics = files.filter((f) => IMAGE.test(f));
  const stacked = pics.length > 1;
  const rest = stacked ? files.filter((f) => !IMAGE.test(f)) : files;
  return (
    <>
      {words && <Clip text={words} />}
      {stacked && <ImageStack pics={pics.map((f) => ({ url: attUrl(f), path: f, name: f.slice(f.lastIndexOf('/') + 1) }))} onOpen={(p) => onOpen(p.url)} />}
      {rest.length > 0 && (
        <span className="you-atts">
          {rest.map((f) =>
            IMAGE.test(f) ? (
              <button key={f} className="you-img" onClick={() => onOpen(attUrl(f))} aria-label="Open the picture">
                <img src={attUrl(f)} alt="" />
              </button>
            ) : (
              <span key={f} className="att-doc">
                {f.slice(f.lastIndexOf('/') + 1).replace(/^[\dT-]+Z-/, '')}
              </span>
            ),
          )}
        </span>
      )}
    </>
  );
}

// Every picture in a box's chat, oldest first, once each: what its replies
// and his messages show, and the pictures he attached.
function picsOfChat(items: Item[], attachDir: string): Pic[] {
  const out: Pic[] = [];
  const add = (url: string, path: string) => {
    if (!out.some((p) => p.url === url)) out.push({ url, path, name: path.slice(path.lastIndexOf('/') + 1) });
  };
  for (const m of items) {
    if (m.k === 'work') continue;
    let text = m.k === 'box' ? [m.t, m.tail].filter(Boolean).join('\n\n') : m.t;
    const files: string[] = [];
    if (m.k === 'you') {
      // His quotes show as quiet text, without their pictures.
      text = text
        .split('\n')
        .filter((l) => !l.startsWith('> '))
        .join('\n');
      if (attachDir && text.includes(attachDir + '/')) {
        const parts = text.split(attsIn(attachDir));
        text = parts.filter((_p, i) => i % 2 === 0).join(' ');
        files.push(...parts.filter((_p, i) => i % 2 === 1));
      }
    }
    // A command or a shell line shows as he typed it.
    if (!(m.k === 'you' && /^\s*[/!]/.test(text))) for (const p of picsOf(text)) add(picUrl(p), p);
    for (const f of files) if (IMAGE.test(f)) add(attUrl(f), f);
  }
  return out;
}

// A picture opened from somewhere the chat's own list leaves out.
function picOfUrl(url: string, attachDir: string): Pic {
  let name = '';
  try {
    name = decodeURIComponent(url.replace(/^cm-att:\/\/[fp]\//, ''));
  } catch {}
  const path = url.startsWith('cm-att://f/') && attachDir ? `${attachDir}/${name}` : name;
  return { url, path, name: path.slice(path.lastIndexOf('/') + 1) };
}

type Pop =
  | { kind: 'edit'; at: number }
  | { kind: 'search'; at: number; q: string }
  | { kind: 'files'; at: number; q: string; list: string[] };

// A message as compared with its copy in the log: line endings, trailing
// spaces, empty lines, quote style and spacing do not count.
export const norm = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();

// Two copies of a message are the same when their first 200 characters
// that are not spaces are.
const sentKey = (s: string) => norm(s).slice(0, 800).replace(/\s+/g, '').slice(0, 200);

// His first message to a new box, by the box's name, from the moment he
// sends it: the chat shows it at once, as sent, until the box's log holds
// it. at: when he sent it. fresh: the chat was empty then, so the log's
// first message of his is this one. seen: when a chat last showed it held.
// gone: when the app stopped holding it; the bubble stays a moment longer,
// so it never blinks away before the log's copy shows. done: the box began
// to work on it, or said something after it.
interface First {
  raw: string;
  at: number;
  fresh: boolean;
  seen: number;
  gone?: number;
  done?: boolean;
}
const firsts = new Map<string, First>();
const LINGER = 20000;

// A first message that did not go, by box name: it stays in the chat with
// Send again, across restarts, until it is sent.
const UNSENT = 'cm-unsent';
const unsentBy: Record<string, string> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(UNSENT) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'string' && t)) as Record<string, string> : {};
  } catch {
    return {};
  }
})();
function keepUnsent(name: string, text: string | null) {
  if (text) unsentBy[name] = text;
  else delete unsentBy[name];
  try {
    localStorage.setItem(UNSENT, JSON.stringify(unsentBy));
  } catch {}
}

// The day a message is from, as the line above the day's first message
// says it: "Today", "Yesterday", the weekday within a week, else the date.
const dayKey = (ts?: string) => {
  const d = ts ? new Date(ts) : null;
  return d && !isNaN(d.getTime()) ? d.toDateString() : null;
};
function dayWord(ts: string) {
  const d = new Date(ts);
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
// A chat that began today says so only once its first message is a while
// back.
const EARLIER = 30 * 60000;

// An option that ends, exits, denies or deletes something.
const ENDING = /^\s*(no\b|never ?mind|cancel|exit|quit|deny|decline|reject|delete|remove|discard|abort|stop|don'?t|do not|go back)/i;

// The safe or continuing option is the dark one; an ending option is a plain
// button placed last. Each keeps its number for the pick.
// A list that marks the current choice (the model menu) has no dark option.
export function arrange(options: Menu['options']) {
  const keep = options.filter((o) => !ENDING.test(o.label));
  const end = options.filter((o) => ENDING.test(o.label));
  const lead = options.some((o) => o.current) ? -1 : 0;
  return [...keep.map((o, i) => ({ ...o, primary: i === lead })), ...end.map((o) => ({ ...o, primary: false }))];
}

// Claude's own way out of a menu, unless an option already is one.
const OUT = /^\s*(cancel|never ?mind|no,? go back|go back)\b/i;
export const canCancel = (menu: Menu) => !!menu.esc && !menu.options.some((o) => OUT.test(o.label));

// The options a question menu shows as buttons. His own words go in the
// message field, so "Type something" and "Chat about this" need none.
const CHAT = /^chat about this\.?$/i;
const shownOptions = (menu: Menu) => menu.options.filter((o) => o.n !== menu.free && !(menu.free != null && CHAT.test(o.label)));

// The question a click is made on, as the hub checks it (Hub.askOf).
const askOf = (menu: Menu) => `${menu.question}|${menu.options.length}`;

// You decide on Claude Code's own question, in its words box.
const MENU_DECIDE = 'You decide: take your recommended choice, else your own best call, and go on.';

function OptionLabel({ label }: { label: string }) {
  const [main, ...rest] = label.split(' · ');
  return (
    <>
      <span>{main}</span>
      {rest.length > 0 && <span className="opt-note">{rest.join(' · ')}</span>}
    </>
  );
}

const PAGE = 150;
const AT = /(^|\s)@([^\s@]*)$/;

const Chevron = () => <Icon name="right" />;

export function ChatView({
  box,
  chat,
  pending,
  quiet,
  folds,
  incoming,
  initial,
  attachDir,
  onTaken,
  onDraft,
  onRemove,
  note,
  waiting,
  onResume,
  onSend,
  onLost,
  onError,
  foot,
  tools,
  onFold,
  foldTip,
  foldCard,
}: {
  box: Box;
  chat: ChatState | undefined;
  pending: Pending[];
  quiet: Set<string>;
  folds: Record<string, string>;
  incoming: { text: string; seq: number } | undefined;
  initial: Draft | undefined;
  attachDir: string;
  onTaken: () => void;
  onDraft: (d: Draft | null) => void;
  onRemove: () => Promise<Result>;
  note?: string;
  waiting?: string;
  onResume: () => Promise<Result>;
  onOpen: (url: string) => void;
  onSend: (text: string, opts?: { answer?: boolean }) => Promise<boolean>;
  // A message that did not go, after this chat closed: back to the box's draft.
  onLost: (text: string) => void;
  onError: (text: string) => void;
  // Inside the message box, under his text: the skill buttons on the left,
  // the model and effort on the right, before Send.
  foot?: ReactNode;
  tools?: ReactNode;
  // A click on a folded line: true when it was used (the drill-down panel
  // opened) instead of showing the whole message.
  onFold?: (id: string) => boolean;
  foldTip?: (id: string) => string | undefined;
  // A card in place of a folded line (the chief's drill-down); more shows the whole message.
  foldCard?: (id: string, more: () => void) => ReactNode;
}) {
  const [draft, setDraft] = useState(initial?.text ?? '');
  const [sending, setSending] = useState(false);
  // A picture opens in the chat's own viewer, with every picture of this box.
  const [viewing, setViewing] = useState<string | null>(null);
  const onOpen = useMemo(() => (url: string) => setViewing(url), []);
  const [limit, setLimit] = useState(PAGE);
  // Once he scrolls up: the rows on screen, from and to (null: to the
  // newest), at most three pages, so a long chat stays quick.
  const [win, setWin] = useState<{ from: number; to: number | null } | null>(null);
  // Cmd+F: the words, and which place he is on.
  const [find, setFind] = useState<{ q: string; at: number; go: number } | null>(null);
  const [hist, setHist] = useState<number | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);
  const [atts, setAtts] = useState<Attachment[]>(initial?.atts ?? []);
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set());
  const [retrying, setRetrying] = useState(false);
  const [endBusy, setEndBusy] = useState(false);
  const [endWhy, setEndWhy] = useState<string | null>(null);
  // His answers to a reply's questions and his quote replies, waiting for
  // Send. Kept with the box's draft, so each box keeps its own.
  const [bundle, setBundle] = useState<Bundle>(initial?.bundle ?? {});
  // His ticks on Claude's own question with check boxes, for that question.
  // tickNow has the newest ones before they show, so two fast clicks both count.
  const [ticks, setTicks] = useState<{ key: string; on: number[] } | null>(null);
  const tickNow = useRef<{ key: string; on: number[] } | null>(null);
  const [menuBusy, setMenuBusy] = useState(false);
  // His own words on Claude Code's question card.
  const [menuWords, setMenuWords] = useState('');
  // The pill grows (the skills, the model) once he clicks it or types; ✦
  // opens the quick actions above it.
  const [poked, setPoked] = useState(false);
  const [quick, setQuick] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const scrolled = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The row at the top of the view and how far down it sat, kept while rows
  // come and go above or below it.
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const lastEsc = useRef(0);
  const shut = useRef<string | null>(null);
  const alive = useRef(true);
  const sentNow = useRef<{ draft: string; atts: Attachment[]; bundle: Bundle } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A chief's list the app folds is answered in the drill panel only: the
  // chat keeps no second copy of its questions.
  const foldIds = Object.keys(folds).join(' ');
  const items = useMemo(() => (chat?.items ?? []).map((i) => (i.asks && i.id in folds ? { ...i, asks: undefined } : i)), [chat?.items, foldIds]);
  const viewPics = useMemo(() => {
    if (!viewing) return [];
    const all = picsOfChat(chat?.items ?? [], attachDir);
    return all.some((p) => p.url === viewing) ? all : [...all, picOfUrl(viewing, attachDir)];
  }, [viewing, chat?.items, attachDir]);
  const menu = box.menu;
  const starting = box.status === 'starting';
  const resuming = box.status === 'resuming';
  const failed = box.status === 'failed';
  const working = box.status === 'working' && !menu;
  const off = box.status === 'off';
  const ended = box.status === 'ended' || !!box.ended;
  const closed = off || starting || resuming || failed || ended;
  // A box on its way up takes his messages: they wait, marked queued, and go
  // once it is ready.
  const early = starting || resuming;
  const blocked = closed && !early;
  const quotes = quotesOf(bundle);
  const typed = !!draft.trim() || atts.length > 0 || quotes.length > 0;
  // An ended box takes text for Resume and send; it does not send itself.
  const typeAhead = !!ended && !!box.ended?.start;
  // His first message to a new box shows at once, as sent, at the top of
  // the chat, until the log holds it. One that did not go stays in the chat
  // and says so, with Send again.
  const [unsent, setUnsent] = useState<string | null>(() => unsentBy[box.name] ?? null);
  const [resending, setResending] = useState(false);
  const [, setFirstTick] = useState(0);
  const fromTop = useRef(false);
  let first = firsts.get(box.name) ?? null;
  if (waiting && (!first || first.raw !== waiting || first.gone != null)) {
    first = { raw: waiting, at: Date.now(), seen: Date.now(), fresh: !!chat?.loaded && !items.length };
    firsts.set(box.name, first);
  }
  if (first && waiting) {
    first.seen = Date.now();
    first.gone = undefined;
  } else if (first && first.gone == null) first.gone = first.seen;
  const firstKey = first ? sentKey(first.raw) : '';
  const firstItem = first ? items.find((i) => i.k === 'you' && sentKey(i.t) === firstKey) ?? (first.fresh ? items.find((i) => i.k === 'you' && !/^[/!]/.test(i.t)) : undefined) : undefined;
  const firstInLog = !!firstItem;
  const lingering = !!first && !waiting && first.gone != null && Date.now() - first.gone < LINGER;
  // A box that ended as it started has his words in its field instead.
  const heldText = first && !firstInLog && !unsent && !blocked && (waiting || lingering) ? first.raw : null;
  if (first && first.fresh && (waiting || lingering)) fromTop.current = true;
  // The live line stays under his first message until the box works on it:
  // also in the moment the log has it and Claude has not begun.
  if (first && (working || (firstItem && items[items.length - 1]?.id !== firstItem.id))) first.done = true;
  const firstNew = !!first && !first.done && Date.now() - first.at < 10 * 60000;
  const firstWaits = firstNew && !!firstItem && !working && !closed;
  useEffect(() => {
    const f = first;
    if (!firstWaits || !f) return;
    const t = setTimeout(() => {
      f.done = true;
      setFirstTick((n) => n + 1);
    }, 6000);
    return () => clearTimeout(t);
  }, [firstWaits]);
  // Sent, the app was told, yet the log never got it: it did not go.
  const unsentFrom = useRef(Date.now());
  useEffect(() => {
    const f = first;
    if (!lingering || !heldText || !f) return;
    const t = setTimeout(() => {
      if (firsts.get(box.name) !== f || !box.paneId) return setFirstTick((n) => n + 1);
      firsts.delete(box.name);
      keepUnsent(box.name, f.raw);
      unsentFrom.current = f.at - 5000;
      setUnsent(f.raw);
    }, Math.max(0, f.gone! + LINGER - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [lingering, heldText]);
  // A box that takes no message has the unsent one in its field instead;
  // one the log holds after all was sent.
  const unsentKey = unsent ? sentKey(unsent) : '';
  const unsentInLog = !!unsent && items.some((i) => i.k === 'you' && !!i.ts && Date.parse(i.ts) >= unsentFrom.current && sentKey(i.t) === unsentKey);
  useEffect(() => {
    if (!unsent || (!blocked && !unsentInLog)) return;
    keepUnsent(box.name, null);
    setUnsent(null);
    if (!unsentInLog) setDraft((d) => [unsent, d].filter(Boolean).join('\n'));
  }, [unsent, blocked, unsentInLog]);
  async function sendAgain() {
    const text = unsent;
    if (!text || resending) return;
    setResending(true);
    stick.current = true;
    const ok = await onSend(text);
    if (ok) keepUnsent(box.name, null);
    if (!alive.current) return;
    setResending(false);
    if (ok) setUnsent(null);
  }
  const history = [...items.filter((i) => i.k === 'you').map((i) => i.t), ...pending.filter((p) => !p.skill).map((p) => p.t)];
  // His messages that Claude's rewind menu lists: no commands, no shell lines.
  const earlier = items.filter((i) => i.k === 'you' && !/^[/!]/.test(i.t));
  const asked = askState(items, pending);
  // The cards under the replies; the newest open one takes the keys.
  const cardKeys = useRef<CardKeys | null>(null);
  const [, setCardTick] = useState(0);
  const sends = cardSends(items, pending);
  const replies = replyViews(items, !closed, box.status === 'working', pending, sends);
  // The newest reply's open waiting card: the one line above the message
  // box says it, with what runs; the reply shows no card for it.
  const waitNow = (() => {
    for (const [id, v] of replies.views) {
      if (!v.waitLive) continue;
      const n = v.cards.findIndex((c, i) => c.kind === 'waiting' && !v.shut.has(i) && !isDismissed(`${id}:${i}`));
      const c = v.cards[n];
      if (!c || c.kind !== 'waiting') continue;
      const ts = items.find((x) => x.id === id)?.ts;
      return { at: id, card: n, on: c.on, then: c.then, url: c.url, since: ts ? Date.parse(ts) : null };
    }
    return null;
  })();
  const liveItem = asked.live ? items.find((i) => i.id === asked.live) : undefined;
  // The live card's own "In your words" waits under this key.
  const ownKey = liveItem ? `${liveItem.id}:words` : '';
  const liveKeys = liveItem?.asks ? [...liveItem.asks.map((a) => `${liveItem.id}:${a.n}`), ownKey] : [];
  const liveRows = liveItem?.asks && !closed ? askRows(liveItem.id, liveItem.asks, bundle) : [];
  const answers = compose(bundle, liveKeys);
  // The newest reply's offer of a next step, while nothing else waits on him.
  const suggest = (() => {
    if (closed || menu || box.status === 'working' || pending.length || answers || quotes.length || atts.length || draft) return null;
    const last = [...items].reverse().find((x) => x.k === 'you' || (x.k === 'box' && !x.mono && !x.id.startsWith('o:')));
    if (!last || last.k !== 'box' || last.asks?.length || replies.views.get(last.id)?.cards.length) return null;
    return suggestOf(last.t);
  })();
  // Claude Code's own question (it offers "Type something"): it works as the
  // widgets under a reply do. A click marks a pick; the field's Send sends
  // his picks or his words. Other menus answer on the click.
  const question = !!menu && (menu.free != null || !!menu.multi);
  // Claude Code's permission ask and its plan approval have cards of their own.
  const special = !!menu && (!!menu.perm || menu.plan !== undefined);
  // What is picked, his picks first; check boxes start as the box shows them.
  const menuKey = menu ? menu.question + '|' + menu.options.map((o) => `${o.n}.${o.label}`).join('|') : '';
  // One choice: nothing is picked until he picks; Enter takes the
  // recommended one.
  const ticked = !menu
    ? []
    : ticks?.key === menuKey
      ? ticks.on
      : menu.multi
        ? menu.options.filter((o) => o.box && o.checked && o.n !== menu.free).map((o) => o.n)
        : [];
  // Claude Code's question as one card row: its choices, his picks.
  const menuChoices = menu && question ? shownOptions(menu).filter((o) => !menu.multi || o.box) : [];
  const menuN = (label: string) => menuChoices.find((o) => choiceOf(o.label).label === label)?.n;
  // Several questions in one ask: one card holds them all (MenuQuestions).
  const manyAsks = menu && question && !special && (chat?.now?.ask?.length ?? 0) > 1 ? chat!.now!.ask! : null;
  const menuRow: QRow | null =
    menu && question && !special && !manyAsks
      ? {
          key: 'menu',
          n: 1,
          q: menu.question,
          kind: menu.multi ? 'any' : 'one',
          choices: menuChoices.map((o) => choiceOf(o.label)),
          picks: ticked.map((n) => choiceOf(menuChoices.find((o) => o.n === n)?.label || '').label).filter(Boolean),
          words: '',
        }
      : null;
  // The newest open card takes the keys of an empty message field.
  const cardRows = menuRow ? [menuRow] : liveRows;
  const cardHeld = menuRow ? ticked.length > 0 || !!menuWords : liveKeys.some((k) => bundle[k]);
  const at = (id: string | null) => (id ? items.findIndex((i) => i.id === id) : -1);
  const questionsFirst = !!menuRow || (liveRows.length > 0 && at(asked.live) >= at(replies.owner));
  // "/" at the start of the field: the box's commands and skills. A command
  // runs on its own only when nothing else waits to go with it.
  const slash = useSlash({
    paneId: menu || blocked ? null : box.paneId,
    draft,
    onFill: (t) => {
      setDraft(t);
      setHist(null);
      setTimeout(() => input.current?.setSelectionRange(t.length, t.length), 0);
    },
    onRun: (t) => (answers || quotes.length || atts.length ? setDraft(t + ' ') : void submit(t)),
  });

  function setEntry(key: string, e: Entry | null) {
    setBundle((b) => {
      const next = { ...b };
      if (e) next[key] = e;
      else delete next[key];
      return next;
    });
  }

  function keepQuote(quote: string, reply: string) {
    setBundle((b) => ({ ...b, [quoteKey()]: { text: reply, quote } }));
  }

  // A card's button sends its words as his message, kept as that card's own
  // so no other card folds; Change on a draft quotes it, and his words go in
  // the message field.
  const sendCard = (at: string) => (text: string, s?: CardSend) => {
    if (s) keepCardSent(text, at, `${at}:${s.card}`, s.kind, s.label);
    stick.current = true;
    return onSend(text);
  };
  function quoteCard(quote: string) {
    keepQuote(quote, '');
    input.current?.focus();
  }

  // Check now, from the line above the message box (on hover) or Cmd+K: the
  // box looks again at what it waits on. It shows as a small tag.
  function checkNow() {
    if (blocked) return;
    const at = waitNow?.at ?? [...items].reverse().find((x) => x.k === 'box' && !x.mono)?.id;
    if (at) keepCardSent(CHECK_NOW, at, waitNow ? `${at}:${waitNow.card}` : `${at}:check`, 'waiting', 'Check now');
    stick.current = true;
    void onSend(CHECK_NOW);
  }
  const checkRef = useRef(checkNow);
  checkRef.current = checkNow;

  // The chat closes (another box) with words in the reply bubble: they join
  // this box's saved draft.
  const now = useRef({ draft, atts, bundle, onDraft });
  now.current = { draft, atts, bundle, onDraft };
  function leaveQuote(quote: string, reply: string) {
    const n = now.current;
    n.onDraft({ text: n.draft, caret: n.draft.length, atts: n.atts, bundle: { ...n.bundle, [quoteKey()]: { text: reply, quote } } });
  }

  function clearTicks() {
    tickNow.current = null;
    setTicks(null);
  }

  function setPicks(on: number[]) {
    const next = { key: menuKey, on };
    tickNow.current = next;
    setTicks(next);
  }

  const picksNow = () => (tickNow.current?.key === menuKey ? tickNow.current.on : ticked);

  const setMenuPicks = (labels: string[]) => setPicks(labels.map(menuN).filter((n): n is number => n != null));

  function pickOn(r: QRow, picks: string[]) {
    if (r.key === 'menu') setMenuPicks(picks);
    else setEntry(r.key, entryFor(r.n, r.kind, picks, r.words));
  }

  function clearCard() {
    if (menuRow) {
      setPicks([]);
      setMenuWords('');
    } else for (const k of liveKeys) setEntry(k, null);
  }

  // You decide on a reply's questions: his own answers go, every other one
  // back to the box by number; what he typed in the field stays there.
  async function decideAll() {
    if (blocked || !liveRows.length) return;
    const keys = new Set(liveKeys);
    const own = bundle[ownKey]?.text.trim();
    const { list, tail } = decided(liveRows);
    const text = [...list.map((a) => `${a.n}. ${a.text}`), ...(own ? [own] : []), ...(tail ? [tail] : [])].join('\n');
    const was = Object.fromEntries(Object.entries(bundle).filter(([k]) => keys.has(k)));
    setBundle((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !keys.has(k))));
    stick.current = true;
    if (own) keepOwnWords(text);
    if (liveItem) keepCardSent(text, liveItem.id, `${liveItem.id}:asks`, 'asks', 'You decide');
    const ok = await onSend(text, { answer: true });
    if (!ok && alive.current) setBundle((b) => ({ ...was, ...b }));
  }

  // You decide on Claude Code's own question: its words box takes it.
  async function decideMenu() {
    if (!box.paneId || !menu || menuBusy || closed) return;
    setMenuBusy(true);
    stick.current = true;
    const r = await api().answer(box.paneId, MENU_DECIDE, askOf(menu));
    if (!alive.current) return;
    setMenuBusy(false);
    if (!r.ok) onError(r.reason || 'Not sent.');
    else {
      clearTicks();
      setMenuWords('');
    }
  }

  // 1 to 9 pick on the newest open card's current question, Enter takes its
  // recommended choice, Escape clears its picks. True when the key was used.
  function cardKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !cardRows.length || closed) return false;
    const cur = currentRow(cardRows);
    let p: string[] | null = null;
    if (/^[1-9]$/.test(e.key)) p = keyPick(cur, Number(e.key));
    else if (e.key === 'Enter') p = recommendedPick(cur);
    else if (e.key === 'Escape' && cardHeld) {
      e.preventDefault();
      e.stopPropagation();
      clearCard();
      return true;
    }
    if (!p) return false;
    e.preventDefault();
    pickOn(cur, p);
    return true;
  }


  async function submitTicks(words?: string) {
    if (!box.paneId || !menu?.multi || menuBusy) return false;
    setMenuBusy(true);
    const r = await api().submitMenu(box.paneId, picksNow(), words, askOf(menu));
    setMenuBusy(false);
    if (!r.ok && !r.stale) onError(r.reason || 'Not sent.');
    else clearTicks();
    return r.ok;
  }

  // The one Send on Claude Code's question: his words win over a single
  // pick, and go with the ticks where several are allowed. field: the words
  // come from the message field, not the card.
  async function answerQuestion(words: string, field = true) {
    if (!box.paneId || !menu || menuBusy) return;
    const on = picksNow();
    if (!words && !on.length) return;
    setSending(true);
    stick.current = true;
    // His words leave the field at once, as a message does.
    const was = draft;
    if (!field) words = words.trim();
    else if (words) {
      sentNow.current = { draft, atts, bundle };
      setDraft('');
      setHist(null);
    }
    let ok: boolean;
    if (menu.multi) ok = await submitTicks(words);
    else if (words) {
      const r = await api().answer(box.paneId, words, askOf(menu));
      if (!r.ok) onError(r.reason || 'Not sent.');
      ok = r.ok;
    } else ok = await choose(on[0]);
    if (!alive.current) {
      if (!ok && words && field) onLost(was);
      return;
    }
    setSending(false);
    if (ok) {
      clearTicks();
      if (!field) setMenuWords('');
    } else if (words && field) setDraft((d) => [was, d].filter(Boolean).join('\n'));
  }

  // Picks belong to the question on screen: the same question asked again
  // later starts from what the box shows.
  useEffect(() => {
    if (!question) {
      clearTicks();
      setMenuWords('');
    }
  }, [question]);

  // Claude Code's permission ask: Enter allows and Esc denies, while the
  // message field is empty.
  useEffect(() => {
    if (!menu?.perm || !box.paneId) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Escape' && feedbackBusy()) return;
      const el = document.activeElement;
      if (el !== input.current && el && el !== document.body && el.closest('input, textarea, button, select, [role="dialog"], [role="menu"], .drill')) return;
      // Esc with a menu or sheet open closes that, never denies the ask.
      if (document.querySelector('[role="menu"], [role="dialog"], .find-bar')) return;
      if ((input.current?.value || '').trim() || atts.length || pop) return;
      e.preventDefault();
      e.stopPropagation();
      if (menuBusy) return;
      const { yes, no } = permOptions(menu);
      if (e.key === 'Enter') yes && void choose(yes.n);
      else if (no) void choose(no.n);
      else void dismiss();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menuKey, box.paneId, atts.length, !!pop, menuBusy]);

  // "Made in this box" shows a question in the chat: its reply comes into
  // the list if it is further up, and the chat moves to it.
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (!showRow(id)) return;
      setJumpTo(id);
    };
    window.addEventListener('cm-jump', on);
    return () => window.removeEventListener('cm-jump', on);
  }, [items]);
  useLayoutEffect(() => {
    if (!jumpTo) return;
    const el = scroller.current?.querySelector(`[data-item="${CSS.escape(jumpTo)}"]`);
    if (!el) return;
    setJumpTo(null);
    stick.current = false;
    el.scrollIntoView({ block: 'center' });
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const a = anchor.current;
    if (a) {
      anchor.current = null;
      const r = el.querySelector(`.chat-col > [data-item="${CSS.escape(a.id)}"]`);
      if (r) el.scrollTop += r.getBoundingClientRect().top - el.getBoundingClientRect().top - a.top;
    } else if (stick.current) {
      // A message he sent shows the newest rows again.
      if (win && win.to != null) setWin(null);
      el.scrollTop = el.scrollHeight;
    }
  });

  // His place: a New line above the first reply he has not seen, and a ↓
  // with a count for replies that come while he reads higher up.
  const place = usePlace({ key: box.session || box.name, items, loaded: !!chat?.loaded, reset: chat?.reset ?? 0, fresh: chat?.fresh, scroller, stick });
  const keepN = Math.max(limit, place.need);
  const from = win ? Math.min(win.from, items.length) : Math.max(0, items.length - keepN);
  const to = win && win.to != null ? Math.min(win.to, items.length) : items.length;
  const rows = place.withLine(items.slice(from, to));
  const span = useRef({ from, to, n: items.length, items });
  span.current = { from, to, n: items.length, items };

  // The row the view is at, before rows come or go around it.
  function holdPlace() {
    const el = scroller.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    for (const r of el.querySelectorAll<HTMLElement>('.chat-col > [data-item]')) {
      const b = r.getBoundingClientRect();
      if (b.bottom > top) {
        anchor.current = { id: r.dataset.item!, top: b.top - top };
        return;
      }
    }
  }

  // A row further up or down comes on screen, with the rows around it.
  // False when the chat has no such row.
  function showRow(id: string) {
    const s = span.current;
    const i = s.items.findIndex((x) => x.id === id);
    if (i < 0) return false;
    if (i >= s.from && i < s.to) return true;
    const f = Math.max(0, i - PAGE / 2);
    const t = Math.min(s.n, f + PAGE);
    setWin({ from: f, to: t >= s.n ? null : t });
    return true;
  }

  // More rows as he scrolls toward either end; rows far from the view go.
  function moreRows(el: HTMLDivElement) {
    if (anchor.current) return;
    const n = items.length;
    const most = PAGE * 3;
    if (el.scrollTop < 300 && from > 0) {
      holdPlace();
      const f = Math.max(0, from - PAGE);
      const t = to - f > most ? f + most : win && win.to != null ? to : null;
      setWin({ from: f, to: t });
    } else if (el.scrollHeight - el.scrollTop - el.clientHeight < 300 && win && win.to != null) {
      holdPlace();
      const t = Math.min(n, to + PAGE);
      setWin({ from: t - from > most ? t - most : from, to: t >= n ? null : t });
    } else if (stick.current && win && win.to == null && n - win.from > PAGE + 50) {
      setWin(null);
      setLimit(PAGE);
    }
  }

  function jumpDown() {
    if (win) {
      setWin(null);
      setLimit(PAGE);
    }
    place.jump();
  }

  // Cmd+F: every place the words are, the one he is on, and the row that
  // holds it (a turn's facts sit in the reply they close).
  const findQ = (find?.q ?? '').trim().toLowerCase();
  const found = useMemo(() => findAll(items, findQ), [items, findQ]);
  const findAt = found.length ? Math.min(find?.at ?? 0, found.length - 1) : 0;
  const findNow = find && found.length ? found[findAt] : null;
  const stepNow = useRef<(d: 1 | -1) => void>(() => {});
  useEffect(() => {
    const open = (e: globalThis.KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f') {
        e.preventDefault();
        setFind((f) => ({ q: f?.q ?? '', at: f?.at ?? 0, go: (f?.go ?? 0) + 1 }));
        setTimeout(() => (document.querySelector('.find-q') as HTMLInputElement | null)?.select(), 0);
      } else if (k === 'g') {
        e.preventDefault();
        stepNow.current(e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', open);
    return () => window.removeEventListener('keydown', open);
  }, []);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = '0px';
    // One line at a time, up to 8 (22px each, 5px above and below).
    el.style.height = Math.min(186, el.scrollHeight) + 'px';
  }, [draft]);

  // The floating drill-down stops above the message field, so the field and
  // its send button are never under it.
  useLayoutEffect(() => {
    const el = dock.current;
    const frame = el?.closest('.app') as HTMLElement | null;
    if (!el || !frame) return;
    const ro = new ResizeObserver(() => frame.style.setProperty('--field-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A narrower window or a picture that loads late makes the chat taller;
  // a chat read at its bottom stays there.
  const hasCol = !!chat?.loaded && items.length > 0;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [hasCol, starting, resuming]);

  // A box he switches to has the cursor in its message field; a saved draft
  // comes back with the cursor where he left it. A field he types in
  // elsewhere (a sheet, the drill-down) keeps it.
  useLayoutEffect(() => {
    const el = input.current;
    const busy = document.activeElement?.closest('.drill, [role="dialog"], [role="menu"]');
    if (!el || busy) return;
    const at = initial ? Math.min(initial.caret, el.value.length) : el.value.length;
    el.focus();
    el.setSelectionRange(at, at);
  }, []);

  function report() {
    // A report still owed from before his Send must not bring back what he sent.
    const s = sentNow.current;
    if (s && s.draft === draft && s.atts === atts && s.bundle === bundle) return;
    sentNow.current = null;
    const caret = input.current ? input.current.selectionStart ?? draft.length : draft.length;
    const held = Object.keys(bundle).length > 0;
    onDraft(draft || atts.length || held ? { text: draft, caret, atts, ...(held ? { bundle } : {}) } : null);
  }

  useEffect(report, [draft, atts, bundle]);

  // His message, back from an edit, goes in the field. His first message to
  // this box that did not go stays in the chat as not sent; only what he
  // typed before it goes in the field.
  useEffect(() => {
    if (!incoming) return;
    const f = firsts.get(box.name);
    const mine = !!f && !firstInLog && (incoming.text === f.raw || incoming.text.endsWith('\n' + f.raw));
    if (mine) firsts.delete(box.name);
    if (f && mine && !blocked && box.paneId) {
      const rest = incoming.text === f.raw ? '' : incoming.text.slice(0, -(f.raw.length + 1));
      keepUnsent(box.name, f.raw);
      unsentFrom.current = f.at - 5000;
      setUnsent(f.raw);
      setDraft(rest);
      const held = Object.keys(bundle).length > 0;
      onDraft(rest || atts.length || held ? { text: rest, caret: rest.length, atts, ...(held ? { bundle } : {}) } : null);
    } else setDraft(incoming.text);
    setHist(null);
    onTaken();
    setTimeout(() => input.current?.focus(), 0);
  }, [incoming?.seq]);

  // Cmd+K opens the same lists as Esc twice and Ctrl+R, and checks a wait.
  useEffect(() => {
    const open = (e: Event) => {
      const kind = (e as CustomEvent).detail;
      if (kind === 'check') return checkRef.current();
      if (kind === 'edit') setPop({ kind: 'edit', at: 0 });
      else if (kind === 'search') setPop({ kind: 'search', q: '', at: 0 });
      if (kind === 'edit') setTimeout(() => input.current?.focus(), 0);
    };
    window.addEventListener('chiefman:pop', open);
    return () => window.removeEventListener('chiefman:pop', open);
  }, []);

  // The @ file list follows what he types after the @.
  useEffect(() => {
    const el = input.current;
    const before = el ? draft.slice(0, el.selectionStart ?? draft.length) : draft;
    const m = AT.exec(before);
    if (!m || !box.paneId) {
      shut.current = null;
      if (pop?.kind === 'files') setPop(null);
      return;
    }
    const q = m[2];
    if (shut.current === q) return;
    shut.current = null;
    const paneId = box.paneId;
    const t = setTimeout(async () => {
      const list = await api().files(paneId, q);
      setPop((p) => (p && p.kind !== 'files' ? p : { kind: 'files', at: 0, q, list }));
    }, 120);
    return () => clearTimeout(t);
  }, [draft]);

  // The one Send, the message box's arrow or Enter: widget answers by
  // number, then each quote with his reply, then what he typed, all in one
  // message. Answers alone answer only their card; the reply's other cards
  // stay open. Claude Code's question takes his picks and words; any other
  // menu is answered by its buttons, and the note above the field says so.
  async function submit(textIn?: string) {
    const typed = (textIn ?? draft).trim();
    if (menu) {
      if (question && !sending && !closed) await (typed || !menuWords.trim() ? answerQuestion(typed) : answerQuestion(menuWords, false));
      return;
    }
    const paths = atts.map((a) => a.path);
    const quoted = quoteText(bundle);
    const body = [answers, quoted, typed].filter(Boolean).join('\n\n');
    const text = [body, ...paths].filter(Boolean).join(' ');
    if (!text || blocked) return;
    if (text.length > MAX_SEND) return onError(tooLong(text.length));
    // What he sends leaves the field at once, whatever he clicks next. It
    // comes back only if it did not go: here, or in the box's saved draft
    // when he is on another box by then.
    const was = { draft, atts, bundle };
    sentNow.current = was;
    setDraft('');
    setAtts([]);
    setHist(null);
    setBundle({});
    onDraft(null);
    stick.current = true;
    if (bundle[ownKey]?.text.trim()) keepOwnWords(text);
    if (answers && text === answers && liveItem) keepCardSent(text, liveItem.id, `${liveItem.id}:asks`, 'asks', 'Send');
    const ok = await onSend(text, { answer: !!answers });
    if (ok) return;
    if (!alive.current) return onLost(text);
    setDraft((d) => [was.draft, d].filter(Boolean).join('\n'));
    setAtts((a) => [...was.atts, ...a.filter((x) => !was.atts.some((y) => y.path === x.path))]);
    setBundle((b) => ({ ...was.bundle, ...b }));
  }

  function walk(dir: -1 | 1) {
    if (!history.length) return false;
    const browsing = hist !== null && draft === history[hist];
    if (draft && !browsing) return false;
    let next = (browsing ? hist! : history.length) + dir;
    if (next < 0) next = 0;
    if (next >= history.length) {
      setHist(null);
      setDraft('');
      return true;
    }
    setHist(next);
    setDraft(history[next]);
    return true;
  }

  async function choose(n: number) {
    if (!box.paneId || !menu || menuBusy) return false;
    setMenuBusy(true);
    const r = await api().choose(box.paneId, n, askOf(menu));
    setMenuBusy(false);
    if (!r.ok && !r.stale) onError(r.reason || 'Not sent.');
    return r.ok;
  }

  // A box that ended starts again on its session, or is closed with its draft.
  // A click that does not do its job says why, on a line under the buttons.
  async function resume() {
    setEndBusy(true);
    setEndWhy(null);
    // What he typed goes with it: out of the field now, back if it did not start.
    const text = draft;
    const files = atts;
    const held = bundle;
    const p = onResume();
    setDraft('');
    setAtts([]);
    setBundle({});
    const r = await p;
    setEndBusy(false);
    if (!r.ok) {
      setEndWhy(r.reason || "Couldn't resume it.");
      setDraft(text);
      setAtts(files);
      setBundle(held);
    }
  }

  async function closeEnded() {
    setEndBusy(true);
    setEndWhy(null);
    const r = await onRemove();
    setEndBusy(false);
    if (!r.ok) setEndWhy(r.reason || "Couldn't remove it.");
  }

  async function dismiss() {
    if (!box.paneId) return;
    const r = await api().dismiss(box.paneId);
    if (!r.ok) onError(r.reason || 'Not sent.');
  }

  async function retry() {
    if (!box.paneId || retrying) return;
    setRetrying(true);
    const r = await api().retry(box.paneId);
    setRetrying(false);
    if (!r.ok) onError(r.reason || 'Could not start it again.');
  }

  // A dropped or pasted file is saved by the app and shows as a chip; its
  // path goes in the message when he sends.
  async function attach(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      const image = f.type.startsWith('image/');
      const name = f.name && f.name !== 'image.png' ? f.name : image ? 'pasted.png' : 'file';
      const r = await api().attach(name, await f.arrayBuffer());
      if (!r.ok || !r.path) {
        onError(r.reason || 'Could not add the file.');
        continue;
      }
      const path = r.path;
      setAtts((a) => [...a, { path, name, image: image && IMAGE.test(path) }]);
    }
    input.current?.focus();
  }

  async function cycleMode() {
    if (!box.paneId) return;
    const r = await api().cycleMode(box.paneId);
    if (!r.ok) onError(r.reason || 'Not changed.');
  }

  // Picks an earlier message: Claude's own rewind menu opens on it, and its
  // question shows as buttons here.
  async function editEarlier(i: number) {
    setPop(null);
    const list = [...earlier].reverse();
    const m = list[i];
    if (!m || !box.paneId) return;
    const at = earlier.indexOf(m);
    // Claude's menu shows a message's first line, so later ones that start
    // the same way are skipped on the way up.
    const head = (s: string) => norm(s.split('\n')[0]).slice(0, 60);
    const dupAfter = earlier.slice(at + 1).filter((x) => head(x.t) === head(m.t)).length;
    const r = await api().rewind(box.paneId, { text: m.t, id: m.id, dupAfter });
    if (!r.ok) onError(r.reason || 'Could not open that message.');
  }

  function searchHits(q: string) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of [...history].reverse()) {
      if (seen.has(t)) continue;
      seen.add(t);
      if (!q || t.toLowerCase().includes(q.toLowerCase())) out.push(t);
      if (out.length >= 30) break;
    }
    return out;
  }

  function insertFile(f: string) {
    const el = input.current;
    const caret = el ? el.selectionStart ?? draft.length : draft.length;
    const before = draft.slice(0, caret).replace(AT, (_m, sp) => `${sp}@${f} `);
    setDraft(before + draft.slice(caret));
    setPop(null);
    shut.current = null;
    setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    }, 0);
  }

  const popList: string[] =
    pop?.kind === 'edit' ? [...earlier].reverse().map((i) => i.t) : pop?.kind === 'search' ? searchHits(pop.q) : pop?.kind === 'files' ? pop.list : [];

  function pick(i: number) {
    if (!pop) return;
    const t = popList[i];
    if (t == null) return;
    if (pop.kind === 'edit') return editEarlier(i);
    if (pop.kind === 'files') return insertFile(t);
    setDraft(t);
    setPop(null);
    setTimeout(() => input.current?.focus(), 0);
  }

  // Up, Down, Enter and Esc inside an open list. True when the key was used.
  function popKey(e: KeyboardEvent) {
    if (!pop) return false;
    const n = popList.length;
    if (e.key === 'Escape') {
      if (pop.kind === 'files') shut.current = pop.q;
      setPop(null);
      input.current?.focus();
    } else if (e.key === 'ArrowDown' || (e.key === 'r' && e.ctrlKey && pop.kind === 'search')) {
      if (n) setPop({ ...pop, at: (pop.at + 1) % n });
    } else if (e.key === 'ArrowUp') {
      if (n) setPop({ ...pop, at: (pop.at - 1 + n) % n });
    } else if (e.key === 'Enter' || (e.key === 'Tab' && pop.kind === 'files')) {
      if (!n && pop.kind === 'files') return false;
      pick(pop.at);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  // A turn's line of facts sits above the reply it closes, in that reply's
  // column: the same left edge and width.
  const under = new Map<string, Item>();
  for (let i = 1; i < rows.length; i++) {
    const t = rows[i];
    const r = rows[i - 1];
    if (t.k === 'work' && t.turn && r.k === 'box' && !r.mono && (!folds[r.id] || unfolded.has(r.id))) under.set(r.id, t);
  }
  const taken = new Set([...under.values()].map((t) => t.id));
  // The New line goes once he answers what is under it. Above a reply with
  // a turn's line, it sits between the two.
  const lineAt = rows.findIndex((r) => r.id === NEW_LINE);
  const lineGone = lineAt >= 0 && (pending.length > 0 || rows.slice(lineAt + 1).some((r) => r.k === 'you'));
  const lineIn = lineAt >= 0 && !lineGone && rows[lineAt + 1] && under.has(rows[lineAt + 1].id) ? rows[lineAt + 1].id : null;
  const newLine = (
    <div key={NEW_LINE} className="new-line" role="separator">
      New
    </div>
  );
  // The newest turn's win shows after everything that turn left in the chat.
  const tail = to >= items.length ? rows[rows.length - 1] : undefined;
  const tailTurn = tail && tail.k === 'work' && tail.turn ? tail : null;
  // The row Cmd+F is on: the item itself, or the reply whose turn it is.
  let holder: string | null = null;
  if (findNow) {
    holder = findNow.id;
    for (const [r, t] of under) if (t.id === findNow.id) holder = r;
  }
  // The place he is on comes on screen: its rows, its fold opened.
  useEffect(() => {
    if (!findNow || !holder) return;
    showRow(holder);
    if (folds[holder] && !unfolded.has(holder)) setUnfolded((s) => new Set(s).add(holder!));
  }, [findNow?.id, findNow?.nth, find?.go]);
  // Every place marked, his own darker; the chat moves to it when he moved.
  const went = useRef(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!find || !el) return;
    const rowOf = () => (holder ? el.querySelector(`.chat-col > [data-item="${CSS.escape(holder)}"]`) : null);
    const lit = () => paint(el.querySelector('.chat-col') || el, findQ, rowOf(), findNow?.nth ?? 0);
    const now = lit();
    if (find.go === went.current || !findNow) return;
    const move = (to: Range | Element | null) => {
      const box = to?.getBoundingClientRect();
      if (!box) return;
      const top = el.getBoundingClientRect();
      if (box.top < top.top + 40 || box.bottom > top.bottom - 40) el.scrollTop += box.top - top.top - el.clientHeight / 3;
    };
    const go = find.go;
    went.current = go;
    stick.current = false;
    if (now) return move(now);
    move(rowOf());
    // A folded card opens itself a frame later: mark again, then move to
    // the place itself.
    let tries = 0;
    const again = () => {
      if (went.current !== go) return;
      const later = lit();
      if (later) move(later);
      else if (++tries < 10) requestAnimationFrame(again);
    };
    requestAnimationFrame(again);
  });
  useEffect(() => () => unpaint(), []);

  function stepFind(d: 1 | -1) {
    if (!found.length) return;
    setFind((f) => (f ? { ...f, at: (findAt + d + found.length) % found.length, go: f.go + 1 } : f));
  }
  stepNow.current = stepFind;
  function closeFind() {
    setFind(null);
    unpaint();
    input.current?.focus();
  }

  // Every row carries its item's id, for his place and for Cmd+F; the row
  // Cmd+F is on shows its folded parts.
  const mark = (m: Item, el: ReactNode) => {
    if (!isValidElement(el)) return el;
    const tagged = (el.props as Record<string, unknown>)['data-item'] ? el : cloneElement(el as ReactElement<Record<string, unknown>>, { 'data-item': m.id });
    return holder === m.id ? (
      <Unfolded.Provider key={m.id} value={findNow!.id}>
        {tagged}
      </Unfolded.Provider>
    ) : (
      tagged
    );
  };
  const turnCard = (t: Item) => (
    <TurnCard
      key={t.id}
      item={t}
      paneId={box.paneId ?? box.lastPane ?? null}
      canAsk={!blocked}
      onAsk={(x) => {
        keepCardSent(x, t.id, `${t.id}:fix`, 'fix', 'Ask it to fix');
        stick.current = true;
        onSend(x);
      }}
    />
  );

  // The day above the day's first message: "Yesterday", "Today". A chat
  // that began today says "Earlier today" once its start is a while back,
  // and nothing while it is new.
  let dayWas = from > 0 ? dayKey(items[from - 1].ts) : null;
  let dayShown = from > 0;
  const dayLine = (m: Item) => {
    const day = m.id === NEW_LINE ? null : dayKey(m.ts);
    if (!day) return null;
    const top = !dayShown;
    const changed = day !== dayWas;
    dayShown = true;
    dayWas = day;
    if (!changed) return null;
    const word = dayWord(m.ts!);
    if (top && word === 'Today' && Date.now() - Date.parse(m.ts!) < EARLIER) return null;
    return (
      <div key={'day:' + m.id} className="day-line" role="separator">
        {top && word === 'Today' ? 'Earlier today' : word}
      </div>
    );
  };

  let middle;
  if (starting && !menu && !heldText && !unsent && !pending.length && !items.length)
    middle = (
      <div className="empty">
        <NowLine text="Starting" />
      </div>
    );
  else if (chat?.loaded && !items.length && !pending.length && !working && !menu && !resuming && !failed && !ended && !heldText && !unsent && !draft.trim())
    middle = <div className="empty">{off ? 'Nothing runs in this window.' : ''}</div>;
  else
    middle = (
      <div className={'chat-col' + (fromTop.current ? ' from-top' : '')}>
        {note && <div className="ended-note">{note}</div>}
        {rows.map((m) => {
          const row = mark(m, (() => {
          if (taken.has(m.id)) return null;
          const isFresh = chat!.fresh.has(m.id);
          const folded = folds[m.id];
          // An older drill-down list: only the newest one shows.
          if (folded === '') return null;
          const inFold = folded && !unfolded.has(m.id) ? foldCard?.(m.id, () => setUnfolded((s) => new Set(s).add(m.id))) : null;
          if (inFold) return <div key={m.id} className="reply-group wide" data-item={m.id}>{inFold}</div>;
          if (folded && !unfolded.has(m.id))
            return (
              <button
                key={m.id}
                className="work fold"
                onClick={() => onFold?.(m.id) || setUnfolded((s) => new Set(s).add(m.id))}
                title={foldTip?.(m.id) || 'Show the whole message'}
              >
                <Chevron />
                {folded}
              </button>
            );
          // His answers from a card show on the card; only what he wrote
          // after them is his bubble.
          if (m.k === 'you' && asked.answers[m.id] != null)
            return asked.answers[m.id] ? (
              <div key={m.id} className={'you' + (isFresh && !quiet.has(m.id) ? ' sent' : '')}>
                <YouText text={asked.answers[m.id]} attachDir={attachDir} onOpen={onOpen} />
              </div>
            ) : null;
          // A card's button press: its card folds to a line that says what
          // he chose (your turn, buttons), or a small tag of the button on
          // his side; its words on hover.
          const byCard = m.k === 'you' ? sends.get(m.id) : undefined;
          if (byCard && byCard.kind !== 'asks')
            return byCard.kind === 'turn' || byCard.kind === 'actions' ? null : (
              <div key={m.id} className={'tag' + (isFresh && !quiet.has(m.id) ? ' rise' : '')} title={m.t}>
                {byCard.label}
              </div>
            );
          // His first message was in the chat already: its copy from the log
          // takes its place without moving.
          if (m.k === 'you')
            return (
              <div key={m.id} className={'you' + (isFresh && !quiet.has(m.id) && m.id !== firstItem?.id ? ' sent' : '')}>
                <YouText text={m.t} attachDir={attachDir} onOpen={onOpen} />
                <SaveProtocol text={m.t} id={m.id} />
              </div>
            );
          // A skill button he pressed: a small tag on his side.
          if (m.k === 'work' && m.id.startsWith('u:'))
            return (
              <div key={m.id} className={'tag' + (isFresh && !quiet.has(m.id) ? ' rise' : '')}>
                {m.t}
              </div>
            );
          // Where his unseen replies start.
          if (m.id === NEW_LINE) return lineGone || lineIn ? null : newLine;
          // A turn's one line of facts; a click opens what it did.
          if (m.k === 'work' && m.turn)
            return (
              <div key={m.id} className="reply-group wide">
                {turnCard(m)}
                {m !== tailTurn && <WinLine item={m} />}
              </div>
            );
          // Claude Code's own question or plan, answered: its rows,
          // "question · answer".
          if (m.k === 'work' && m.asked)
            return (
              <div key={m.id} className={'reply-group' + (isFresh ? ' rise' : '')} data-item={m.id}>
                <QuestionCard
                  rows={m.asked.map((r, i) => ({ key: `${m.id}:${i}`, n: i + 1, q: r.q, kind: 'words', choices: [], picks: [], words: '', done: r.a.trim() === MENU_DECIDE ? 'you decide' : r.a }))}
                  live={false}
                  done
                  title={m.t === 'Its plan' ? 'Its plan' : undefined}
                />
              </div>
            );
          // "Interrupted", "Compacted": one small centred word.
          if (m.k === 'work')
            return (
              <div key={m.id} className={'mark-word' + (isFresh && !quiet.has(m.id) ? ' rise' : '')}>
                {m.t}
              </div>
            );
          if (m.mono) return <ShellOut key={m.id} id={m.id} text={m.t} fresh={isFresh} />;
          if (m.id.startsWith('o:') && contextOf(m.t)) return <ContextCard key={m.id} text={m.t} fresh={isFresh} />;
          // The box's reply sits on a white card. The line of its turn's
          // facts sits above it; its cards (its questions, its blocks) sit
          // under it, outside the card, in its column.
          const view = replies.views.get(m.id);
          const text = view ? view.text : m.t;
          // A waiting block shows on the line above the message box only.
          const cards = view && view.cards.some((c) => c.kind !== 'waiting') ? view : null;
          const t = under.get(m.id);
          if (!m.asks?.length && !cards && !t)
            return !text.trim() ? null : (
              <div key={m.id} className={'say' + (isFresh ? ' rise' : '')} data-quote={text}>
                <Markdown text={text} />
              </div>
            );
          const isLive = m.id === asked.live && !closed;
          return (
            <div key={m.id} className={'reply-group wide' + (cards ? ' has-cards' : '') + (isFresh ? ' rise' : '')} data-item={m.id}>
              {t && turnCard(t)}
              {lineIn === m.id && newLine}
              {text.trim() && (
                <div className="say" data-quote={text}>
                  <Markdown text={text} />
                </div>
              )}
              {/* Questions a newer reply asked again show there only. */}
              {!!m.asks?.length && asked.closed[m.id]?.how !== 'again' && (
                <QuestionCard
                  rows={isLive ? liveRows : askRows(m.id, m.asks, bundle, asked.closed[m.id])}
                  live={isLive}
                  at={m.ts}
                  done={!!asked.closed[m.id]}
                  words={isLive ? bundle[ownKey]?.text ?? '' : undefined}
                  onWords={(w) => setEntry(ownKey, w ? { text: w, words: w } : null)}
                  onPick={pickOn}
                  onField={(r, w) => setEntry(r.key, entryFor(r.n, r.kind, r.picks, w))}
                  onSend={() => void submit()}
                  onDecide={decideAll}
                  onClear={() => liveKeys.forEach((k) => setEntry(k, null))}
                />
              )}
              {cards && (
                <Cards
                  id={m.id}
                  cards={cards.cards}
                  live={cards.live}
                  shut={cards.shut}
                  at={m.ts}
                  after={cards.after != null && turnDid(cards.after) != null ? cards.after : undefined}
                  keys={m.id === replies.owner ? cardKeys : undefined}
                  onSend={sendCard(m.id)}
                  onQuote={quoteCard}
                  onDismiss={() => setCardTick((n) => n + 1)}
                />
              )}
              {t && t !== tailTurn && <WinLine item={t} />}
            </div>
          );
          })());
          const day = row ? dayLine(m) : null;
          return day ? [day, row] : row;
        })}
        {!working && !menu && !pending.length && <MadeCard box={box} items={items} asked={asked} />}
        {/* The newest turn's win comes after what the turn made. */}
        {tailTurn && <WinLine key={'win:' + tailTurn.id} item={tailTurn} />}
        {/* His first message until the log holds it: it reads as sent from
            the first moment, also under a start-up question and while the
            box comes up. What he sends after it waits below it. */}
        {heldText && (
          <div className="pending first">
            <div className="you">
              <YouText text={heldText} attachDir={attachDir} onOpen={onOpen} />
            </div>
          </div>
        )}
        {/* It did not go: it says so, with the one way to send it again. */}
        {unsent && !resending && !unsentInLog && box.paneId && (
          <div className="pending unsent" role="alert">
            <div className="you">
              <YouText text={unsent} attachDir={attachDir} onOpen={onOpen} />
            </div>
            <span className="unsent-line">
              Not sent
              <button type="button" className="unsent-again" onClick={() => void sendAgain()}>
                Send again
              </button>
            </span>
          </div>
        )}
        {pending.map((p) => {
          const byCard = sends.get(p.id);
          if (byCard && byCard.kind !== 'asks')
            return (byCard.kind === 'turn' || byCard.kind === 'actions') && !p.queued ? null : (
              <div key={p.id} className="tag" title={p.t}>
                {byCard.label}
                {p.queued && <span className="queued">Queued</span>}
              </div>
            );
          return p.skill ? (
            <div key={p.id} className="tag rise">
              {p.t}
              {p.queued && <span className="queued">Queued</span>}
            </div>
          ) : p.answer ? (
            // His answers show on the card at once; only his own words after
            // them are a bubble.
            (() => {
              const a = answerLine(p.t);
              const rest = a ? a.rest.replace(DECIDE_TAIL, '').trim() : p.t;
              if (!rest && !p.queued) return null;
              return (
                <div key={p.id} className="pending">
                  {rest && (
                    <div className="you sent">
                      <YouText text={rest} attachDir={attachDir} onOpen={onOpen} />
                    </div>
                  )}
                  {p.queued && <span className="queued">{rest ? 'Queued' : 'Answers queued'}</span>}
                </div>
              );
            })()
          ) : (
            <div key={p.id} className="pending">
              <div className="you sent">
                <YouText text={p.t} attachDir={attachDir} onOpen={onOpen} />
              </div>
              {p.queued && <span className="queued">Queued</span>}
            </div>
          );
        })}
        {menu && menu.perm && <PermCard key={menuKey} menu={menu} busy={menuBusy} onPick={choose} onDeny={dismiss} />}
        {menu && menu.plan !== undefined && <PlanCard key={menuKey} menu={menu} busy={menuBusy || sending} onPick={choose} onKeep={dismiss} />}
        {manyAsks && menu && box.paneId && (
          <div className="ask rise">
            <MenuQuestions paneId={box.paneId} asks={manyAsks} menu={menu} live={!closed} onCancel={canCancel(menu) ? dismiss : undefined} onError={onError} />
          </div>
        )}
        {menuRow && menu && (
          // The same card as a reply's questions: picks mark, the message
          // box's arrow sends.
          <div className="ask rise" key={menuKey}>
            <QuestionCard
              rows={[menuRow]}
              live={!closed}
              words={menu.free != null ? menuWords : undefined}
              onWords={setMenuWords}
              onPick={(_r, p) => setMenuPicks(p)}
              onSend={() => void submit()}
              onDecide={menu.free != null ? decideMenu : undefined}
              onCancel={canCancel(menu) ? dismiss : undefined}
              onClear={clearCard}
              sending={menuBusy || sending}
            />
          </div>
        )}
        {menu && !question && !special && (
          <div className="ask rise" key={menu.question + menu.options.length}>
            {menu.question && <div className="say">{menu.question}</div>}
            <div className="choices">
              {arrange(shownOptions(menu)).map((o) => (
                <button
                  key={o.n}
                  className={'btn' + (o.primary ? ' dark' : '')}
                  aria-current={o.current ? 'true' : undefined}
                  disabled={menuBusy}
                  onClick={() => choose(o.n)}
                >
                  {o.current && <Check />}
                  <OptionLabel label={o.label} />
                </button>
              ))}
              {canCancel(menu) && (
                <button className="btn quiet" onClick={dismiss} title="Esc">
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}
        {/* Not up yet, or up with his first message on its way in: the live
            line says so. */}
        {(starting || ((!!heldText || firstWaits) && !working && !closed)) && !menu && <StartLine text="Starting" since={firstNew && first ? first.at : null} />}
        {resuming && !menu && <StartLine text="Coming back" />}
        {ended && (
          <div className="ended rise" role="status">
            {/* The reason has its own line, above the actions it explains. */}
            {(endWhy || box.ended?.why) && (
              <div className="ended-why" role="alert">
                {endWhy || box.ended?.why}
              </div>
            )}
            <div className="ended-line">
              {box.ended?.start && (
                <button className="btn dark" onClick={resume} disabled={endBusy}>
                  {typed ? 'Resume and send' : 'Resume'}
                </button>
              )}
              <button className="btn" onClick={closeEnded} disabled={endBusy}>
                Remove
              </button>
            </div>
            {!box.ended?.start && typed && <div className="ended-note">Remove takes your typed text too.</div>}
          </div>
        )}
        {failed && (
          <div className="ask rise">
            <div className="say">Didn't start. Claude did not come up in this window.</div>
            <div className="choices">
              <button className="btn dark" onClick={retry} disabled={retrying}>
                {retrying ? 'Starting…' : 'Retry'}
              </button>
            </div>
          </div>
        )}
        {/* The turn that runs: a failure shows at once, in red; then what it
            does now, in plain words. */}
        {chat?.now && chat.now.failed.length > 0 && !closed && <NowFailed now={chat.now} />}
        {working && <LiveTimeline id={box.paneId ?? box.name} paneId={box.paneId} now={chat?.now} since={box.since} />}
      </div>
    );

  const popTitle = pop?.kind === 'edit' ? 'Edit an earlier message' : pop?.kind === 'search' ? 'Search what you sent' : 'Files';

  // Something to send: his words, a file, answers, quotes, or picks on
  // Claude Code's question.
  const ready = !blocked && !!(menu ? question && !closed && (draft.trim() || ticked.length || menuWords.trim()) : draft.trim() || atts.length || answers || quotes.length);
  // The round arrow shows once there is something of his own: words, a
  // file, a quote reply, a pick on Claude Code's question. Answers alone
  // have the tray's Send.
  const arrow = ready && !!(menu || draft.trim() || atts.length || quotes.length);
  const pillOpen = poked || quick || typed;

  function takeSuggest(s: string) {
    setDraft(s);
    setHist(null);
    setTimeout(() => {
      input.current?.focus();
      input.current?.setSelectionRange(s.length, s.length);
    }, 0);
  }

  const closeQuick = useMemo(() => () => setQuick(false), []);
  async function compactBox() {
    if (!box.paneId) return;
    const r = await api().action(box.paneId, 'compact');
    if (!r.ok) onError(r.reason || 'Not sent.');
  }
  // ✦: what he does around a message, as round icons. Terminal goes through
  // the app's own ⌘T.
  const live = !!box.paneId && !blocked;
  const quickList: Quick[] = [
    { key: 'attach', label: 'Attach', run: () => fileIn.current?.click() },
    ...(live
      ? ([
          { key: 'earlier', label: 'Earlier messages', run: () => (setPop({ kind: 'edit', at: 0 }), input.current?.focus()) },
          { key: 'search', label: 'Search what you sent', run: () => setPop({ kind: 'search', q: '', at: 0 }) },
          { key: 'terminal', label: 'Terminal', run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', metaKey: true })) },
          { key: 'compact', label: 'Compact', run: () => void compactBox() },
          { key: 'commands', label: 'All commands', run: () => takeSuggest('/') },
        ] as Quick[])
      : []),
  ];

  return (
    <>
      <div
        className="chat"
        ref={scroller}
        onClick={(e) => {
          // A pick made with the mouse leaves the cursor in the message
          // field, so Enter sends it instead of taking the pick back.
          if (e.detail > 0 && (e.target as Element).closest('.q-chip')) input.current?.focus();
        }}
        onWheel={(e) => {
          // The thin scrollbar shows only while he scrolls, not when a new
          // message moves the chat down.
          const el = e.currentTarget;
          if (el.scrollHeight <= el.clientHeight) return;
          el.classList.add('scrolling');
          if (scrolled.current) clearTimeout(scrolled.current);
          scrolled.current = setTimeout(() => el.classList.remove('scrolling'), 800);
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = to >= items.length && el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          place.onScroll(stick.current);
          moreRows(el);
        }}
      >
        {find && <FindBar q={find.q} at={findAt} total={found.length} onQ={(q) => setFind((f) => ({ q, at: 0, go: (f?.go ?? 0) + 1 }))} onStep={stepFind} onClose={closeFind} />}
        <PictureOpen.Provider value={onOpen}>{middle}</PictureOpen.Provider>
        <Jump n={place.below} onClick={jumpDown} />
        <Quoter scroller={scroller} on={!closed || typeAhead} onKeep={keepQuote} onLeave={leaveQuote} onDone={() => input.current?.focus()} />
      </div>
      <div
        className="composer-wrap"
        ref={dock}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) attach(e.dataTransfer.files);
        }}
      >
        {!pop && !slash.open && !closed && <LiveDock box={box} wait={waitNow} onCheck={box.status !== 'working' && !menu ? checkNow : undefined} />}
        {!pop && slash.list}
        {pop && (
          <div className="pop-list" role="listbox" aria-label={popTitle}>
            <div className="pop-title">{popTitle}</div>
            {pop.kind === 'search' && (
              <input
                className="pop-search"
                autoFocus
                aria-expanded="true"
                placeholder="Type to filter"
                value={pop.q}
                onChange={(e) => setPop({ kind: 'search', q: e.target.value, at: 0 })}
                onKeyDown={(e) => popKey(e)}
              />
            )}
            <div className="pop-items">
              {popList.length ? (
                popList.map((t, i) => (
                  <button
                    key={i + t}
                    role="option"
                    aria-selected={pop.at === i}
                    className={'pop-item' + (pop.at === i ? ' on' : '') + (pop.kind === 'files' ? ' mono' : '')}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(i)}
                  >
                    {t}
                  </button>
                ))
              ) : (
                <div className="pop-none">{pop.kind === 'edit' ? 'No earlier messages here.' : 'Nothing matches.'}</div>
              )}
            </div>
          </div>
        )}
        {quick && <QuickSheet list={quickList} onClose={closeQuick} />}
        {/* Above the pill, only while there is something that has no card:
            his quote replies, one suggested next message. His picks show on
            their card, which has its own Send. ✦'s sheet covers it. */}
        {!quick && !pop && !slash.open && (quotes.length > 0 || !!suggest) && (
          <div className="above-pill">
            <Tray
              quotes={quotes}
              onReply={(k, text) => setBundle((b) => (b[k] ? { ...b, [k]: { ...b[k], text } } : b))}
              onRemove={(k) => setEntry(k, null)}
              onDone={() => input.current?.focus()}
            />
            {suggest && (
              <button
                type="button"
                className="suggest"
                title="Tab puts it in the message box"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => takeSuggest(suggest)}
              >
                <span className="suggest-t">{suggest}</span>
                <kbd>Tab</kbd>
              </button>
            )}
          </div>
        )}
        {/* The ask pill: ✦, his text and the round arrow; once he clicks it
            or types, a second row with the skills and the model. A click on
            its empty parts puts the cursor in. */}
        <div
          className={'composer pill' + (pillOpen ? ' open' : '') + (draft.startsWith('!') ? ' shell' : '') + (ended ? ' dim' : '')}
          onMouseDown={(e) => {
            setPoked(true);
            if (e.target === e.currentTarget || (e.target as Element).classList.contains('pill-row')) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPoked(false);
          }}
        >
          <input
            ref={fileIn}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) attach(e.target.files);
              e.target.value = '';
            }}
          />
          {atts.length > 0 && (
            <div className="att-row">
              {atts.map((a) => (
                <span key={a.path} className="att-chip" title={a.path}>
                  {a.image ? <img src={attUrl(a.path)} alt="" /> : <span className="att-doc">{a.name}</span>}
                  <button aria-label={'Remove ' + a.name} onClick={() => setAtts((l) => l.filter((x) => x.path !== a.path))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="pill-row">
          <button
            type="button"
            className={'spark tip up' + (quick ? ' on' : '')}
            aria-label="Quick actions"
            aria-haspopup="menu"
            aria-expanded={quick}
            data-tip="Quick actions"
            onClick={() => setQuick((q) => !q)}
          >
            <Spark />
          </button>
          <label htmlFor="composer" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            Message {box.name || 'a new box'}
          </label>
          <textarea
            id="composer"
            ref={input}
            rows={1}
            autoComplete="off"
            spellCheck={false}
            value={draft}
            readOnly={blocked && !typeAhead}
            aria-expanded={pop || slash.open ? 'true' : 'false'}
            // Escape here clears the newest card's picks first (App reads it).
            data-held={cardHeld && !draft ? '' : undefined}
            placeholder={box.panel && !closed ? 'Claude shows a panel in the terminal · ⌘T' : menu?.perm && !closed ? 'Enter allows · Esc denies' : menu?.plan !== undefined && !closed ? 'Or tell it what to change' : menu && (closed || !menu.free) ? 'Pick an option above' : box.name ? `Reply to ${box.name === 'chief' ? 'the chief' : box.name}` : 'Tell the new box what to do'}
            onChange={(e) => {
              setDraft(e.target.value);
              setHist(null);
            }}
            onSelect={report}
            onKeyUp={report}
            onMouseUp={report}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                attach(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.defaultPrevented) return;
              if (blocked) {
                if (e.key === 'Enter' && !e.shiftKey) e.preventDefault();
                return;
              }
              if (popKey(e) || slash.key(e)) return;
              // Tab takes the suggested next message into the empty field.
              if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey && suggest && !draft) {
                e.preventDefault();
                takeSuggest(suggest);
                return;
              }
              // Esc with a menu or sheet open only closes that.
              if (e.key === 'Escape' && document.querySelector('[role="menu"], [role="dialog"]')) return;
              // The newest open card takes the keys while the field is empty:
              // Claude's question first, then the newer of the reply's
              // questions (1 to 9 pick, Enter the recommended one, Esc
              // clears) and its other cards (1 to 9 pick, Enter the main
              // button, Esc puts it away).
              const ck = cardKeys.current;
              // Claude Code's permission ask and plan approval keep the keys.
              if (!special && !draft && !atts.length && !quotes.length && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
                if (questionsFirst) {
                  if (cardKey(e)) return;
                } else if (ck && !answers && !menu) {
                  if (/^[1-9]$/.test(e.key) && ck.pick?.(Number(e.key))) return e.preventDefault();
                  if (e.key === 'Enter' && ck.main) {
                    e.preventDefault();
                    return ck.main();
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    return ck.dismiss();
                  }
                }
              }
              if (e.key === 'Escape') {
                // Esc twice in an empty field: edit an earlier message.
                if (draft || working || menu || early || box.status === 'working') return;
                const now = Date.now();
                if (now - lastEsc.current < 600) {
                  lastEsc.current = 0;
                  setPop({ kind: 'edit', at: 0 });
                } else lastEsc.current = now;
                return;
              }
              if (e.key === 'r' && e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                setPop({ kind: 'search', q: draft, at: 0 });
                return;
              }
              if (e.key === 'Tab' && e.shiftKey && !menu) {
                e.preventDefault();
                if (!early) cycleMode();
              } else if (e.key === 'Enter' && e.altKey) {
                // Option+Enter makes a new line, as in Claude Code.
                e.preventDefault();
                document.execCommand('insertText', false, '\n');
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.metaKey && !e.altKey) {
                if (walk(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
              }
            }}
          />
          {/* While the box works, Send is Stop; Enter still queues his text.
              Otherwise the arrow shows once there is something to send. */}
          {working && box.paneId ? (
            <StopButton paneId={box.paneId} onError={onError} />
          ) : (
            arrow && (
              <button aria-label="Send" data-tip="Send" className="send tip up ready" onClick={() => submit()}>
                <Arrow />
              </button>
            )
          )}
          </div>
          <div className="tools">
            {draft.startsWith('!') && box.paneId ? <span className="shell-hint">Runs in {box.name}'s shell</span> : !closed && foot}
            <span className="tools-gap" />
            {tools}
          </div>
        </div>
      </div>
      {viewing && (
        <ImageViewer
          pics={viewPics}
          start={viewing}
          onClose={() => setViewing(null)}
          onNote={(quote, text) => {
            keepQuote(quote, text);
            setViewing(null);
            setTimeout(() => input.current?.focus(), 0);
          }}
        />
      )}
    </>
  );
}
