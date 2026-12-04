import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Drill, DrillItem } from './api';
import { BoxIcon, Check, Icon } from './icons';
import { arrange } from './Chat';
import { answerText, choiceOf, currentRow, DECIDE_TAIL, Field, keyPick, QRow, QuestionRow, recommendedPick, WAKE, type Kind } from './Answers';
import { handBack, offerUndo, putAway, Swipe } from './Card';
import { shortUrl } from './Markdown';

// His answer to one item so far: his picks, his words, or You decide.
interface Pick {
  picks: string[];
  words: string;
  decide?: boolean;
}

const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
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

// What one row's answer says: You decide, else his words or picks.
const said = (r: QRow, p: Pick | undefined) => (p?.decide ? 'you decide' : answerText(r.kind, r.picks, r.words));

// One fact about an item, for its chip: a PR, a ticket or a link in it.
function factOf(full: string) {
  const pr = /\bPR\s*#?(\d+)/i.exec(full);
  if (pr) return `PR ${pr[1]}`;
  const ticket = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(full);
  if (ticket) return ticket[1];
  const url = /https?:\/\/[^\s)]+/.exec(full);
  return url ? shortUrl(url[0]) : undefined;
}

// His picks, his words, what he skipped and the items shown outlive the
// panel, which mounts again when the window narrows (dock to float) or he
// hides it. seen: every item this list showed, so the answered ones keep
// their row.
const kept: { picks: Record<string, Pick>; skipped: Set<string>; words: string; seen: { id: string; items: Map<number, DrillItem> } } = {
  picks: {},
  skipped: new Set(),
  words: '',
  seen: { id: '', items: new Map() },
};

// The chief's items, each its own card row: a number, one line, a fact
// chip, and its widget. His picks gather in the tray at the foot, and one
// Send that says how many goes with exactly those. A sent row folds to one
// grey line that says exactly what went. A row swipes right to hand it back
// (You decide) and left to skip it.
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
  // His answers by number, and his own words after them.
  onSend: (list: { n: number; text: string }[], words?: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, Pick>>(kept.picks);
  const [skipped, setSkipped] = useState<Set<string>>(kept.skipped);
  const [words, setWords] = useState(kept.words);
  const [writing, setWriting] = useState(!!kept.words);
  const [sending, setSending] = useState(false);
  const [handing, setHanding] = useState(false);
  const born = useRef(Date.now());
  useEffect(() => {
    kept.picks = picks;
    kept.skipped = skipped;
    kept.words = words;
  }, [picks, skipped, words]);
  const seen = useRef(kept.seen);
  if (drill && seen.current.id !== drill.id) seen.current = kept.seen = { id: drill.id, items: new Map() };
  if (drill) for (const it of drill.items) seen.current.items.set(it.n, it);
  const told = ((drill as (Drill & { said?: Record<number, string> }) | null)?.said ?? {}) as Record<number, string>;
  const sentOf = (n: number) => sent[`${drill?.id}:${n}`] ?? told[n];

  const items = !drill ? [] : [...seen.current.items.values()].sort((a, b) => a.n - b.n);
  const rows = items.map((it) => {
    const open = sent[`${drill!.id}:${it.n}`] == null && drill!.items.some((x) => x.n === it.n);
    const r = rowOf(it, picks[itemKey(it)]);
    return { it, r, open, skip: open && skipped.has(r.key), p: picks[r.key] };
  });
  const open = rows.filter((x) => x.open && !x.skip);
  const given = open.filter((x) => x.p?.decide || !!said(x.r, x.p));
  const live = open.filter((x) => !x.p?.decide).map((x) => x.r);
  const cur = live.length ? currentRow(live) : undefined;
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

  // Exactly what he gave goes, by number; his words after them.
  async function send(list = given.map((x) => ({ n: x.r.n, text: said(x.r, x.p), key: x.r.key })), tail = '') {
    const w = [words.trim(), list.some((a) => a.text === 'you decide') ? DECIDE_TAIL : '', tail].filter(Boolean).join('\n');
    if ((!list.length && !words.trim()) || sending) return false;
    setSending(true);
    const ok = await onSend(
      list.map(({ n, text }) => ({ n, text })),
      w || undefined,
    );
    setSending(false);
    if (!ok) return false;
    setWords('');
    setWriting(false);
    setPicks((all) => {
      const next = { ...all };
      for (const a of list) delete next[a.key];
      return next;
    });
    return true;
  }

  // Now, for the undo bar's end: the rows as they are then.
  const now = useRef({ open, send });
  now.current = { open, send };

  // You decide on the whole panel: his own answers go as they are, every
  // other open item back to the chief, once the undo bar ends.
  function decideAll() {
    if (!open.length || sending || handing) return;
    setHanding(true);
    offerUndo({
      text: 'Handed back to the chief',
      run: () => {
        const n = now.current;
        void n.send(n.open.map((x) => ({ n: x.r.n, text: said(x.r, x.p) || 'you decide', key: x.r.key }))).finally(() => setHanding(false));
      },
      undo: () => setHanding(false),
    });
  }

  // A swipe right: this item is the chief's call; it joins the tray.
  function decideOne(key: string, n: number) {
    const was = picks[key];
    setPick(key, { picks: [], words: '', decide: true });
    offerUndo({ text: `${n} · You decide`, run: () => {}, undo: () => setPick(key, was ?? null) });
  }
  // A swipe left: skipped here; the chief still has it.
  function skipOne(key: string, n: number) {
    setSkip(key, true);
    offerUndo({ text: `${n} · Skipped`, run: () => {}, undo: () => setSkip(key, false) });
  }

  // Keys inside the panel: 1 to 9 pick on the current item, Enter on a
  // choice takes the blue one, else sends.
  function key(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || handing) return;
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
    if (/^[1-9]$/.test(e.key) && !typing && cur) {
      const p = keyPick(cur, Number(e.key));
      if (p && awake()) setPick(cur.key, { picks: p, words: cur.words });
      e.preventDefault();
    } else if (e.key === 'Enter' && !typing && t.closest('.q-chip')) {
      e.preventDefault();
      const rec = recommendedPick(cur);
      if (rec && cur) setPick(cur.key, { picks: rec, words: cur.words });
      else void send();
    }
  }

  const count = given.length;
  const sendLabel = count ? `Send ${count} answer${count === 1 ? '' : 's'}` : words.trim() ? 'Send' : 'Send answers';
  return (
    <aside className={'drill' + (floating ? ' float' : '')} aria-label="From the chief" onKeyDown={key}>
      <div className="drill-head">
        <span className="drill-crown" aria-hidden="true">
          <BoxIcon icon="crown" />
        </span>
        <span className="drill-name">Chief</span>
        {/* What else the chief has on shows on the chip's hover only. */}
        {open.length > 0 && (
          <span className="drill-asks" tabIndex={drill?.also ? 0 : undefined}>
            <span className="state-chip asks">{open.length} ask</span>
            {drill?.also && <span className="drill-also-tip">Also: {drill.also}</span>}
          </span>
        )}
        <button className="icon-btn tip drill-hide" aria-label="Hide" data-tip="Hide" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {rows.length ? (
        <div className="drill-list">
          {rows.map(({ it, r, open: isOpen, skip, p }) => {
            if (!isOpen)
              return (
                <div key={r.key} className="drill-line done" title={`${it.full} · ${sentOf(it.n) ?? 'answered'}`}>
                  <Check />
                  <span className="drill-n">{it.n}</span>
                  <span className="drill-line-t">{it.text}</span>
                  <b className="drill-said">{sentOf(it.n) ?? 'answered'}</b>
                </div>
              );
            if (skip || p?.decide || handing)
              return (
                <button key={r.key} type="button" className="drill-line" title={handing ? it.full : 'Open it again'} disabled={handing} onClick={() => (skip ? setSkip(r.key, false) : setPick(r.key, null))}>
                  {skip ? <Icon name="down" /> : <Check />}
                  <span className="drill-n">{it.n}</span>
                  <span className="drill-line-t">{it.text}</span>
                  <b className="drill-said">{skip ? 'skipped' : p?.decide || !said(r, p) ? 'you decide' : said(r, p)}</b>
                </button>
              );
            return (
              <Swipe key={r.key} className="drill-swipe" right={handBack('You decide', () => decideOne(r.key, it.n))} left={putAway(() => skipOne(r.key, it.n), 'Skip')}>
                <div className={'drill-row' + (cur === r ? ' cur' : '')} title={it.full !== it.text ? it.full : undefined}>
                  <QuestionRow
                    r={r}
                    live
                    now={cur === r && live.length > 1}
                    keys={cur === r}
                    fact={factOf(it.full)}
                    onPick={(next) => awake() && setPick(r.key, { picks: next, words: '' })}
                    onField={(t) => setPick(r.key, { picks: r.picks, words: t })}
                    onEnter={() => void send()}
                  />
                </div>
              </Swipe>
            );
          })}
        </div>
      ) : (
        <div className="drill-empty">
          <span className="drill-hammock" aria-hidden="true" />
          Nothing needs you
        </div>
      )}
      {open.length > 0 && (
        <div className="drill-foot">
          {count > 0 && (
            <div className="drill-tray" aria-label="Your answers">
              {given.map((x) => (
                <span key={x.r.key} className="tray-chip" title={said(x.r, x.p) || 'you decide'}>
                  {x.r.n}. {said(x.r, x.p) || 'you decide'}
                  <Check />
                </span>
              ))}
            </div>
          )}
          {writing && (
            <Field
              className="drill-words"
              autoFocus
              value={words}
              placeholder="Your words for the chief"
              label="Your words for the chief"
              onText={setWords}
              onEnter={() => void send()}
              onKey={(e) => {
                if (e.key === 'Escape' && !words) {
                  e.stopPropagation();
                  setWriting(false);
                }
              }}
            />
          )}
          <div className="drill-buttons">
            <button type="button" className="btn quiet" disabled={sending || handing} title="The chief takes its recommended choice, else its own best call, on each item you left" onClick={decideAll}>
              You decide
            </button>
            {!writing && (
              <button type="button" className="icon-btn tip up" aria-label="In your words" data-tip="In your words" onClick={() => setWriting(true)}>
                <Icon name="pen" />
              </button>
            )}
            <button type="button" className="btn dark drill-send" disabled={sending || handing || (!count && !words.trim())} onClick={() => void send()}>
              {sendLabel}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
