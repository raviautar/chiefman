import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Drill, DrillItem } from './api';
import { Check, Icon, KindIcon, Logo } from './icons';
import { arrange } from './Chat';
import { answerText, choiceOf, keyPick, QRow, QuestionRow, recommendedPick, WAKE, type Kind } from './Answers';
import { handBack, putAway, Swipe } from './Card';
import { shortUrl } from './Markdown';

// His answer to one item so far: his picks, his words, or You decide.
interface Pick {
  picks: string[];
  words: string;
  decide?: boolean;
}

// What the list reader adds to an item and a list (electron/drilldown.js).
type Item = DrillItem & { ctx?: string; boxes?: string[] };
type List = Drill & { said?: Record<number, string>; lead?: string | null; asked?: { n: number; text: string; ctx?: string }[] };

const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
// The app's own answer words start with a capital; a choice and his own
// words stay as they are written.
const shown = (s: string) => (/^(yes|no|you decide|answered)$/i.test(s) ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);
// An item's own key is its words, so his picks stay while a newer list
// still has the item, whatever its number there.
const itemKey = (it: DrillItem) => 'i:' + same(it.full || it.text);

// An item as a row. One with its own widget (ask) keeps it; the words the
// chief offers ("merge it", "wait") are choices to pick one; an item with
// neither takes a line of his words. Nothing starts picked.
function rowOf(it: DrillItem, p: Pick | undefined): QRow {
  const kind: Kind = it.ask ? it.ask.kind : it.words.length ? 'one' : 'text';
  const labels: unknown[] = it.ask ? it.ask.options : arrange(it.words.map((w, i) => ({ n: i, label: w }))).map((o) => o.label);
  const choices = labels.map(choiceOf);
  const ok = new Set(choices.map((c) => c.label));
  const picks = (p?.picks ?? []).filter((x) => ok.has(x) || (kind === 'yesno' && !choices.length));
  return { key: itemKey(it), n: it.n, q: it.text, kind, choices, picks, words: p?.words ?? '' };
}

// One fact about an item, for its chip: the boxes it names, else a PR, a
// ticket or a link in it.
function factOf(it: Item) {
  if (it.boxes?.length) return it.boxes.join(' · ');
  const pr = /\bPR\s*#?(\d+)/i.exec(it.full);
  if (pr) return `PR ${pr[1]}`;
  const ticket = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(it.full);
  if (ticket) return ticket[1];
  const url = /https?:\/\/[^\s)]+/.exec(it.full);
  return url ? shortUrl(url[0]) : undefined;
}

// His picks, his words, what he skipped and the items shown outlive the
// panel, which mounts again when the window narrows (dock to float), when
// he hides it, and when he goes to a box and comes back. seen: every item
// this list showed, so the answered ones keep their row.
const kept: { picks: Record<string, Pick>; skipped: Set<string>; seen: { id: string; items: Map<number, DrillItem> } } = {
  picks: {},
  skipped: new Set(),
  seen: { id: '', items: new Map() },
};

const Hammock = () => (
  <svg className="dp-art" width="280" height="150" viewBox="0 0 280 150" aria-hidden="true">
    <defs>
      <linearGradient id="dp-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fbe3c8" />
        <stop offset="1" stopColor="#f7ead6" />
      </linearGradient>
    </defs>
    <rect width="280" height="150" rx="24" fill="url(#dp-sky)" />
    <circle cx="214" cy="42" r="17" fill="#f59a4a" opacity="0.9" />
    <path d="M0 116q70-18 140-6t140-8v24a24 24 0 0 1-24 24H24A24 24 0 0 1 0 126z" fill="#3b5b9a" opacity="0.22" />
    <path d="M52 136C50 104 54 74 48 42M228 136C230 104 226 76 232 46" stroke="#1f2a48" strokeWidth="7" fill="none" strokeLinecap="round" />
    <path d="M48 44q-18-6-30 4M48 44q14-12 30-6M48 44q-8 6-10 20M232 48q-16-8-30 0M232 48q16-10 30-2M232 48q6 8 6 20" stroke="#1f2a48" strokeWidth="5" fill="none" strokeLinecap="round" />
    <path d="M50 64L80 88M230 66L200 88" stroke="#1f2a48" strokeWidth="2" />
    <path d="M98 94q42 22 88-2" stroke="#3b5b9a" strokeWidth="13" strokeLinecap="round" fill="none" />
    <circle cx="93" cy="88" r="8.5" fill="#f6c493" />
    <path d="M85 89a8.5 8.5 0 0 1 15-5.5q-9 0-15 5.5z" fill="#1f2a48" />
    <path d="M80 88Q140 130 200 88Q140 112 80 88z" fill="#f59a4a" />
  </svg>
);

// The chief's items, each its own card row: a number, the question's own
// words, a fact chip, and its widget. The row the keys go to has a ring and
// the two quiet ways out, You decide and Skip. A row he answered folds to
// one grey line at once, and his answer joins the tray at the foot, where
// one Send takes exactly what is in it. A row swipes right to hand it back
// (You decide) and left to skip it. Nothing open: the hammock.
export function DrillPanel({
  drill,
  sent,
  floating,
  onSend,
  onClose,
}: {
  drill: Drill | null;
  sent: Record<string, string>;
  floating: boolean;
  // His answers by number, and words after them.
  onSend: (list: { n: number; text: string }[], words?: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, Pick>>(kept.picks);
  const [skipped, setSkipped] = useState<Set<string>>(kept.skipped);
  // The row he works on, by key; none: the first one without an answer.
  const [focus, setFocus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const born = useRef(Date.now());
  useEffect(() => {
    kept.picks = picks;
    kept.skipped = skipped;
  }, [picks, skipped]);
  const seen = useRef(kept.seen);
  if (drill && seen.current.id !== drill.id) seen.current = kept.seen = { id: drill.id, items: new Map() };
  if (drill) for (const it of drill.items) seen.current.items.set(it.n, it);
  const told = (drill as List | null)?.said ?? {};
  const sentOf = (n: number) => sent[`${drill?.id}:${n}`] ?? told[n];

  const items: Item[] = !drill ? [] : [...seen.current.items.values()].sort((a, b) => a.n - b.n);
  const rows = items.map((it) => {
    const open = sent[`${drill!.id}:${it.n}`] == null && drill!.items.some((x) => x.n === it.n);
    const p = picks[itemKey(it)];
    const r = rowOf(it, p);
    // What his answer says, as it goes to the chief: You decide, else his
    // words or picks.
    const ans = p?.decide ? 'You decide' : shown(answerText(r.kind, r.picks, r.words));
    return { it, r, p, open, ans, skip: open && skipped.has(r.key) };
  });
  const open = rows.filter((x) => x.open && !x.skip);
  const given = open.filter((x) => !!x.ans);
  const left = open.filter((x) => !x.ans);
  const cur = open.find((x) => x.r.key === focus) ?? left[0];
  // How many still ask: every open item that has not folded to a grey line.
  const asking = rows.filter((x) => x.open && (x.skip || !x.ans || x === cur)).length;
  const awake = () => Date.now() - born.current >= WAKE;

  const setPick = (key: string, p: Pick | null) =>
    setPicks((all) => {
      const next = { ...all };
      if (p && (p.decide || p.picks.length || p.words)) next[key] = p;
      else delete next[key];
      return next;
    });
  const setSkip = (key: string, on: boolean) =>
    setSkipped((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  // Exactly what the tray holds goes, by number, and no line he did not give.
  async function send() {
    const list = given.map((x) => ({ n: x.r.n, text: x.ans, key: x.r.key }));
    if (!list.length || sending) return false;
    setSending(true);
    const ok = await onSend(list.map(({ n, text }) => ({ n, text })));
    setSending(false);
    if (!ok) return false;
    setFocus(null);
    setPicks((all) => {
      const next = { ...all };
      for (const a of list) delete next[a.key];
      return next;
    });
    return true;
  }

  // One pick answers a row and the next one is up; a row of several picks
  // stays open while he picks.
  function pick(r: QRow, next: string[]) {
    if (!awake()) return;
    setPick(r.key, { picks: next, words: '' });
    setFocus(r.kind === 'any' && next.length ? r.key : null);
  }
  // This item is the chief's call; it joins the tray.
  function decide(key: string) {
    setPick(key, { picks: [], words: '', decide: true });
    setFocus(null);
  }
  // Skipped here; the chief still has it.
  function skip(key: string) {
    setSkip(key, true);
    setFocus(null);
  }
  // A grey line he clicks opens again as he left it.
  function reopen(x: (typeof rows)[number]) {
    if (x.skip) setSkip(x.r.key, false);
    if (x.p?.decide) setPick(x.r.key, null);
    setFocus(x.r.key);
  }
  // Enter in a row's field: on to the next row, or Send once none is left.
  function onward(r: QRow) {
    if (!r.words.trim()) return;
    if (left.some((x) => x.r.key !== r.key)) setFocus(null);
    else void send();
  }

  // Keys inside the panel: 1 to 9 pick on the current item, Enter on a
  // choice takes the blue one, else sends.
  function key(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
    if (/^[1-9]$/.test(e.key) && !typing && cur) {
      const p = keyPick(cur.r, Number(e.key));
      if (p) pick(cur.r, p);
      e.preventDefault();
    } else if (e.key === 'Enter' && !typing && t.closest('.q-chip')) {
      e.preventDefault();
      const rec = cur && recommendedPick(cur.r);
      if (rec && cur) pick(cur.r, rec);
      else if (cur && cur.ans && left.length) setFocus(null);
      else void send();
    }
  }

  const all = left.length === 0;
  return (
    <aside className={'drill dp' + (floating ? ' float' : '')} aria-label="From the chief" onKeyDown={key}>
      <div className="dp-head">
        <Logo size={22} />
        <span className="dp-name">Chief</span>
        {/* What else the chief has on shows on the chip's hover only. */}
        {asking > 0 && (
          <span className="dp-count" tabIndex={drill?.also ? 0 : undefined}>
            {asking} ask
            {drill?.also && <span className="dp-also">Also: {drill.also}</span>}
          </span>
        )}
        <button type="button" className="dp-close" aria-label="Hide" title="Hide" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {rows.some((x) => x.open) ? (
        <div className="dp-list">
          {rows.map((x) => {
            const { it, r } = x;
            if (!x.open)
              return (
                <div key={r.key} className="dp-line done" title={it.full}>
                  <Check />
                  <span className="dp-line-q">{it.text}</span>
                  <span className="dp-line-a">{shown(sentOf(it.n) ?? 'answered')}</span>
                </div>
              );
            if (x.skip || (x.ans && x !== cur))
              return (
                <button key={r.key} type="button" className="dp-line" title="Open it again" onClick={() => reopen(x)}>
                  {x.skip ? <Icon name="skip" /> : <Check />}
                  <span className="dp-line-q">{it.text}</span>
                  <span className="dp-line-a">{x.skip ? 'Skipped' : x.ans}</span>
                </button>
              );
            return (
              <Swipe key={r.key} className="dp-swipe" right={handBack('You decide', () => decide(r.key))} left={putAway(() => skip(r.key), 'Skip')}>
                <div className={'dp-row' + (x === cur ? ' cur' : '')} title={it.ctx || (it.full !== it.text ? it.full : undefined)}>
                  <QuestionRow
                    r={r}
                    live
                    now={false}
                    keys={x === cur}
                    fact={factOf(it)}
                    placeholder="In your words"
                    onPick={(p) => pick(r, p)}
                    onField={(t) => {
                      setPick(r.key, { picks: [], words: t });
                      setFocus(r.key);
                    }}
                    onEnter={() => onward(r)}
                  >
                    {x === cur && (
                      <span className="dp-ways">
                        <button type="button" title="The chief takes its recommended choice, else its own best call" onClick={() => decide(r.key)}>
                          You decide
                        </button>
                        <button type="button" title="Leave it for later; the chief still has it" onClick={() => skip(r.key)}>
                          Skip
                        </button>
                      </span>
                    )}
                  </QuestionRow>
                </div>
              </Swipe>
            );
          })}
        </div>
      ) : (
        <div className="dp-empty" role="status">
          <Hammock />
          <span className="dp-empty-head">Nothing needs you</span>
          <span className="dp-empty-line">The chief brings the next ask here.</span>
        </div>
      )}
      {given.length > 0 && (
        <div className="dp-tray" aria-label="Your answers">
          <div className="dp-tray-chips">
            {given.map((x) => (
              <span key={x.r.key} className="dp-ans">
                {x.r.n}. {x.ans}
              </span>
            ))}
          </div>
          <button type="button" className={'dp-send' + (all ? ' all' : '')} disabled={sending} onClick={() => void send()}>
            {all ? (open.length > 1 ? 'Send all' : 'Send') : `Send ${given.length} of ${open.length}`}
          </button>
        </div>
      )}
    </aside>
  );
}

// The chief's list as one card in its chat: how many items need him, the
// chief's own line (else the first item), and what the items say in three
// lines at most. The answers are given in the panel; with the panel hidden,
// Answer shows it. More opens the whole message.
export function DrillCard({ drill, asks, shown: panel, onShow, onMore }: { drill: Drill; asks: number; shown: boolean; onShow: () => void; onMore: () => void }) {
  const d = drill as List;
  const items: { text: string; ctx?: string }[] = d.asked ?? (d.items as Item[]);
  const total = d.total ?? items.length;
  const head = d.lead || items[0]?.text || 'Drill-down';
  const said = items
    .slice(d.lead ? 0 : 1)
    .map((it) => it.ctx || it.text)
    .filter(Boolean)
    .join(' ');
  const whole = [said, d.also ? `Also: ${d.also}` : ''].filter(Boolean).join(' ');
  // About three lines; More has the rest.
  const body = whole.length > 240 ? whole.slice(0, 237).replace(/\s+\S*$/, '') + '…' : whole;
  const at = d.at ? new Date(d.at) : null;
  const time = at && !isNaN(at.getTime()) ? at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : undefined;
  return (
    <section className="wcard wcard-k-ask dcard">
      <div className="dcard-top">
        <span className="wcard-icon">
          <KindIcon kind="ask" />
        </span>
        <span className="wcard-label">Drill-down</span>
        {time && <span className="dcard-time">{time}</span>}
      </div>
      <div className="dcard-num">
        <span className="dcard-n">{total}</span>
        <span className="wcard-label">{total === 1 ? 'needs you' : 'need you'}</span>
      </div>
      <div className="dcard-head">{head}</div>
      <p className="dcard-say">
        {body && <span className="dcard-text">{body} </span>}
        <button type="button" className="dcard-more" onClick={onMore}>
          More
        </button>
      </p>
      {asks > 0 && !panel && (
        <div className="dcard-buttons">
          <button type="button" className="btn dark" onClick={onShow}>
            Answer
          </button>
        </div>
      )}
    </section>
  );
}
