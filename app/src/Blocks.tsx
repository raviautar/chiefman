import { useContext, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { api, Widget } from './api';
import { Card, type CardButton } from './Card';
import { BoxLinks, Markdown, shortUrl } from './Markdown';
import { Check, KindIcon, Ring, Spinner } from './icons';
import { Mins } from './Live';
import { waitingOn } from './plain';
import { typeFor, typingOf, useTyping, type Job } from './Typer';
import './blocks.css';

// The cards a box's blocks make under its reply (electron/blocks.js reads
// them). Each replaces text he would have read or typed. A card is open
// until he sends something after its reply; then it is one grey line, or
// gone where his own message already says it.

// What a card under a reply shows; hint: the line an inferred button row
// replaced, shown on hover.
export type CardData = Widget & { hint?: string };

// The newest open card takes the keys while the message field is empty:
// 1 to 9 pick, Enter the main button, Escape puts it away.
export interface CardKeys {
  // False when the card has no such pick.
  pick?: (n: number) => boolean;
  main?: () => void;
  dismiss: () => void;
}

// Cards he put away with Escape, while the app runs.
const dismissed = new Set<string>();
export const isDismissed = (key: string) => dismissed.has(key);

// A last line shaped 'Reply "post it" to go ahead.' (older replies, and
// boxes that never got the rules): its words become buttons, the line goes.
const SAY = /^(?:reply|say|type|answer|send)(?:\s+with)?\s+((?:["“][^"”\n]{1,40}["”](?:\s*,?\s*(?:or\s+)?)?){1,4})(?:\s+(?:to|and|if|when|so|once|for)\b.*|[.!]?)$/i;

export function inferActions(text: string) {
  const t = text.replace(/\s+$/, '');
  const at = t.lastIndexOf('\n');
  const last = t
    .slice(at + 1)
    .replace(/\*\*|__/g, '')
    .trim();
  const m = SAY.exec(last);
  if (!m) return null;
  const buttons = [...new Set([...m[1].matchAll(/["“]([^"”]+)["”]/g)].map((x) => x[1].trim()).filter(Boolean))].slice(0, 4);
  return buttons.length ? { text: at < 0 ? '' : t.slice(0, at).trimEnd(), buttons, line: last } : null;
}

// The card that takes the keys hands them over while it is shown.
function useKeys(keys: MutableRefObject<CardKeys | null> | undefined, k: CardKeys) {
  const cur = useRef(k);
  cur.current = k;
  useEffect(() => {
    if (!keys) return;
    const own: CardKeys = {
      pick: (n) => cur.current.pick?.(n) ?? false,
      main: () => cur.current.main?.(),
      dismiss: () => cur.current.dismiss(),
    };
    keys.current = own;
    return () => {
      if (keys.current === own) keys.current = null;
    };
  }, [keys]);
}

// Which card a message comes from, so it folds that card alone: its place
// under the reply, its kind and the button's words.
export interface CardSend {
  card: number;
  kind: 'turn' | 'actions' | 'waiting';
  label: string;
}
type Send = (text: string, s?: CardSend) => Promise<boolean>;

// One send per card: a second click waits for the first.
function useSend(onSend: (text: string, label: string) => Promise<boolean>) {
  const [busy, setBusy] = useState(false);
  const go = async (text: string, label = text) => {
    if (busy) return;
    setBusy(true);
    if (!(await onSend(text, label))) setBusy(false);
  };
  return { busy, go };
}

const PEN = <KindIcon kind="draft" />;
const HAND = <KindIcon kind="turn" />;
const CLOCK = <KindIcon kind="waiting" />;

interface Common {
  live: boolean;
  keys?: MutableRefObject<CardKeys | null>;
  onDismiss: () => void;
}

const enter = (keys: unknown) => (keys ? 'Enter' : undefined);
const away = (keys: unknown) => (keys ? 'Esc puts it away' : undefined);

// What each card's quiet hand-back sends: the box takes its own call.
export const YOU_DECIDE = 'You decide: take the option you think best, and go on.';
const FOR_ME = 'or find a way that does not need me.';

// Up to four buttons under the reply, the first the main one; a click sends
// its words. You decide hands the pick back. Once he answered, his own
// message says it: the row goes.
function Actions({ buttons, hint, live, keys, onDismiss, onSend }: Common & { buttons: string[]; hint?: string; onSend: (t: string, label: string) => Promise<boolean> }) {
  const { busy, go } = useSend(onSend);
  useKeys(keys, {
    pick: (n) => {
      if (!buttons[n - 1]) return false;
      go(buttons[n - 1]);
      return true;
    },
    main: () => go(buttons[0]),
    dismiss: onDismiss,
  });
  if (!live) return null;
  const list: CardButton[] = buttons.map((b, i) => ({
    label: b,
    main: i === 0,
    disabled: busy,
    title: keys && i === 0 ? 'Enter' : undefined,
    k: keys ? String(i + 1) : undefined,
    onClick: () => go(b),
  }));
  list.push({ label: 'You decide', quiet: true, disabled: busy, title: 'Let it pick and go on', onClick: () => go(YOU_DECIDE, 'You decide') });
  return <Card hint={hint} buttons={list} />;
}

const WHERE: Record<string, string> = { slack: 'Slack', ticket: 'Ticket', pr: 'Pull request', email: 'Email', mail: 'Email', jira: 'Jira', github: 'GitHub', notion: 'Notion', linear: 'Linear', confluence: 'Confluence' };

function whereTitle(where: string) {
  const [w, ...rest] = where.split(/\s+/).filter(Boolean);
  if (!w) return 'Draft';
  const head = WHERE[w.toLowerCase()] || w.charAt(0).toUpperCase() + w.slice(1);
  return rest.length ? `${head} · ${rest.join(' ')}` : head;
}

// Text he posts himself: where it goes, the text, Copy and Change.
function Draft({ where, text, live, keys, onDismiss, onQuote }: Common & { where: string; text: string; onQuote: (q: string) => void }) {
  const [copied, setCopied] = useState(false);
  const title = whereTitle(where);
  const copy = () => {
    api().copy(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  // Change: a quote reply on the draft, his words go in the message field.
  const first = text.split('\n').find((l) => l.trim()) || '';
  const change = () => onQuote(`${title} draft: ${first.length > 120 ? first.slice(0, 117).trimEnd() + '…' : first}`);
  useKeys(keys, { main: copy, dismiss: onDismiss });
  const buttons: CardButton[] = [
    { label: 'Change', onClick: change },
    { label: copied ? 'Copied' : 'Copy', main: true, onClick: copy, title: enter(keys) },
  ];
  return (
    <Card icon={PEN} title={title} done={!live} line={`${title} draft`} hint={away(keys)} buttons={buttons}>
      <div className="bk-draft">
        <Markdown text={text} fold={false} />
      </div>
    </Card>
  );
}

// What a your-turn card's own message says happened, for its finished line:
// "done", "done, not 2", "done by chiefman", "handed back"; null for words
// of his own.
export function turnDid(text: string) {
  const t = text.trim();
  if (/^done$/i.test(t)) return 'done';
  const not = /^done, not ([\d, ]+)$/i.exec(t);
  if (not) return `done, not ${not[1].trim()}`;
  if (/^(steps? [\d, and]+ (is|are) done\. )?done: chiefman typed /i.test(t)) return 'done by chiefman';
  if (/do it for me: /i.test(t)) return /chiefman typed /i.test(t) ? 'partly done by chiefman' : 'handed back';
  return null;
}

// "step 2", "steps 1 and 3".
function stepsWord(ns: number[]) {
  return ns.length === 1 ? `step ${ns[0]}` : `steps ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
}

// What Do it for me sends once the app typed its steps: what it typed, what
// it could not, and the steps the box does itself or finds a way around.
function forMeText(n: number, ticked: number[], jobs: { n: number; job: Job }[], left: number[]) {
  const typed = jobs.filter((x) => x.job.state === 'typed');
  const failed = jobs.filter((x) => x.job.state !== 'typed');
  const back = [...left, ...failed.map((x) => x.n)].sort((a, b) => a - b);
  const out: string[] = [];
  if (ticked.length) out.push(`${stepsWord(ticked).replace(/^s/, 'S')} ${ticked.length === 1 ? 'is' : 'are'} done.`);
  if (typed.length) out.push(`${back.length ? '' : 'done: '}chiefman typed ${typed.map((x) => `${x.job.text} in ${x.job.box}`).join(' and ')}.`);
  for (const x of failed) out.push(`chiefman could not type ${x.job.text} in ${x.job.box}: ${x.job.why || 'it did not go'}.`);
  if (back.length) out.push(`Do it for me: do ${back.length === n ? (n === 1 ? 'this step' : 'these steps') : stepsWord(back)} yourself, ${FOR_ME}`);
  return out.join(' ');
}

// Steps only he can do: a checklist; Done says which he left. Do it for me
// hands them back: a step that is a command or words for one of his boxes
// the app types there itself and ticks; the rest the box does or finds a
// way around.
// did: what happened once it is finished ("done", "done by chiefman").
function Turn({ id, steps, live, did, keys, onDismiss, onSend }: Common & { id: string; steps: { text: string; url?: string }[]; did?: string; onSend: (t: string, label: string) => Promise<boolean> }) {
  const [on, setOn] = useState<Set<number>>(() => new Set());
  const { busy, go } = useSend(onSend);
  const links = useContext(BoxLinks);
  const job = useTyping();
  const keyOf = (i: number) => `${id}:${i}`;
  const typed = (i: number) => job(keyOf(i))?.state === 'typed';
  const ticked = (i: number) => on.has(i) || typed(i);
  const pending = steps.map((_s, i) => job(keyOf(i))).find((j) => j && (j.state === 'waiting' || j.state === 'typing'));
  const doing = busy || !!pending;
  const toggle = (i: number) =>
    !typed(i) &&
    !waits(i) &&
    setOn((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  // Nothing ticked reads as all done; a step left unticked is named.
  const done = () => {
    if (doing) return;
    const not = steps.map((_s, i) => i + 1).filter((n) => !ticked(n - 1));
    const any = steps.some((_s, i) => ticked(i));
    go(any && not.length ? `done, not ${not.join(', ')}` : 'done', 'Done');
  };
  // A step with a link is for a browser: never typed.
  const typingFor = (i: number) => (steps[i].url ? null : typingOf(steps[i].text, links?.boxes ?? [], links?.here));
  async function forMe() {
    if (doing) return;
    const boxes = links?.boxes ?? [];
    const open = steps.map((_s, i) => i).filter((i) => !ticked(i));
    const plan = open.map((i) => ({ i, t: typingFor(i) }));
    const mine = steps.map((_s, i) => i + 1).filter((n) => on.has(n - 1));
    const left = plan.filter((p) => !p.t).map((p) => p.i + 1);
    const app = plan.filter((p) => p.t);
    if (!app.length) return go(forMeText(steps.length, mine, [], left), 'Do it for me');
    const got = await Promise.all(app.map((p) => typeFor(keyOf(p.i), p.t!, boxes).then((j) => ({ n: p.i + 1, job: j }))));
    // Sent from here even when the card has gone: the box waits for it.
    await onSend(forMeText(steps.length, mine, got, left), 'Do it for me');
  }
  const waits = (i: number) => {
    const j = job(keyOf(i));
    return !!j && (j.state === 'waiting' || j.state === 'typing');
  };
  useKeys(keys, {
    pick: (n) => {
      if (n > steps.length) return false;
      toggle(n - 1);
      return true;
    },
    main: done,
    dismiss: onDismiss,
  });
  const n = steps.length;
  const count = steps.filter((_s, i) => ticked(i)).length;
  // Open, the head says only what the list does not: how far he got, or
  // which box it waits for.
  return (
    <Card
      icon={HAND}
      title="Your turn"
      state={live ? (pending ? `Waits for ${pending.box}` : count ? `${count} of ${n}` : undefined) : undefined}
      tone={live ? 'asks' : undefined}
      done={!live}
      line={did ? `Your turn · ${did}` : 'Your turn'}
      hint={away(keys)}
      buttons={
        live
          ? [
              { label: 'Do it for me', quiet: true, left: true, onClick: () => void forMe(), disabled: doing, title: 'It does these itself, or finds a way without you' },
              { label: 'Done', main: true, onClick: done, disabled: doing, title: enter(keys) },
            ]
          : undefined
      }
    >
      <ol className="bk-steps">
        {steps.map((s, i) => (
          <li
            key={i}
            className={ticked(i) ? 'on' : undefined}
            onClick={(e) => live && !(e.target as Element).closest('a, button, .md-file') && toggle(i)}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={ticked(i)}
              aria-label={`Step ${i + 1}`}
              className={'bk-tick' + (waits(i) ? ' wait' : '')}
              disabled={!live || typed(i) || waits(i)}
              title={waits(i) ? `chiefman types this in ${job(keyOf(i))!.box} once it is idle` : keys ? String(i + 1) : undefined}
              onClick={() => toggle(i)}
            >
              {ticked(i) ? <Check snap /> : waits(i) ? <Spinner /> : null}
            </button>
            <span className="bk-step">
              <Markdown text={s.text} fold={false} />
            </span>
            {s.url && (
              <a className="bk-open" title={s.url} onClick={() => api().openUrl(s.url!)}>
                {shortUrl(s.url)}
              </a>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

// A test run: a ring of the passed share in green over red, one count line,
// the failed names, a reason under a name on a click, and the run.
function Result({ label, passed, failed, fails, url, live, keys, onDismiss }: Common & Extract<Widget, { kind: 'result' }>) {
  const [why, setWhy] = useState<number | null>(null);
  const bad = (failed ?? 0) > 0;
  const count = [bad ? `${failed} failed` : '', passed != null ? `${passed} passed` : bad ? '' : 'none failed'].filter(Boolean).join(' · ');
  const all = (passed ?? 0) + (failed ?? 0);
  const share = bad ? (all ? (passed ?? 0) / all : 0) : 1;
  const open = () => url && api().openUrl(url);
  useKeys(keys, { main: url ? open : undefined, dismiss: onDismiss });
  return (
    <Card
      icon={<Ring share={share} tick={!bad} className="ring-result" />}
      title={label || 'Test run'}
      state={count}
      tone={bad ? 'failed' : 'passed'}
      done={!live}
      hint={away(keys)}
      buttons={url ? [{ label: 'Open run', onClick: open, title: enter(keys) }] : undefined}
    >
      {fails.length > 0 ? (
        <ul className="bk-fails">
          {fails.map((f, i) => (
            <li key={i}>
              {f.why ? (
                <button type="button" className="bk-fail more" aria-expanded={why === i} onClick={() => setWhy(why === i ? null : i)}>
                  {f.name}
                </button>
              ) : (
                <span className="bk-fail">{f.name}</span>
              )}
              {why === i && f.why && <div className="bk-why">{f.why}</div>}
            </li>
          ))}
        </ul>
      ) : undefined}
    </Card>
  );
}

function ago(ms: number) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d`;
}

// "Merge it" reads "then merge it"; "PR 12 …" keeps its capitals.
const lead = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const CHECK_NOW = 'Check it again now and tell me where it stands.';

// What the box waits on, for how long, what it does after; Check now asks
// for a fresh look. Once the wait is over the card goes, unless it keeps a
// link.
function Waiting({ on, then, url, since, live, keys, onDismiss, onSend }: Common & Extract<Widget, { kind: 'waiting' }> & { since: number | null; onSend: (t: string, label: string) => Promise<boolean> }) {
  const { busy, go } = useSend(onSend);
  useKeys(keys, { main: () => go(CHECK_NOW, 'Check now'), dismiss: onDismiss });
  if (!live && !url) return null;
  const buttons: CardButton[] = [];
  if (url) buttons.push({ label: 'Open', onClick: () => api().openUrl(url) });
  if (live) buttons.push({ label: 'Check now', main: true, onClick: () => go(CHECK_NOW, 'Check now'), disabled: busy, title: enter(keys) });
  return (
    <Card
      icon={CLOCK}
      title={waitingOn(on)}
      state={live && since != null ? <Mins since={since} fmt={ago} /> : undefined}
      tone={live ? 'waiting' : undefined}
      done={!live}
      line={waitingOn(on, true)}
      hint={away(keys)}
      buttons={buttons}
    >
      {then ? <div className="bk-then">Then {lead(then)}</div> : undefined}
    </Card>
  );
}

// The cards under one reply, in the order written. live: he has not sent
// anything of his own since the reply; waitLive: nor has the box said more;
// shut: the cards whose own button sent a message, with its words; after:
// his own next message. keys: this reply's newest open card takes the keys.
export function Cards({
  id,
  cards,
  live,
  waitLive,
  shut,
  after,
  since,
  keys,
  onSend,
  onQuote,
  onDismiss,
}: {
  id: string;
  cards: CardData[];
  live: boolean;
  waitLive: boolean;
  shut: Map<number, string>;
  after?: string;
  since: number | null;
  keys?: MutableRefObject<CardKeys | null>;
  onSend: Send;
  onQuote: (quote: string) => void;
  onDismiss: () => void;
}) {
  const [, setTick] = useState(0);
  const open = (i: number) => (cards[i].kind === 'waiting' ? waitLive : live) && !shut.has(i) && !dismissed.has(`${id}:${i}`);
  // What a finished your-turn card says happened.
  const did = (i: number) => {
    if (open(i)) return undefined;
    const own = shut.get(i);
    if (own != null) return turnDid(own) ?? 'done';
    if (dismissed.has(`${id}:${i}`)) return 'put away';
    return after != null ? turnDid(after) ?? 'skipped' : undefined;
  };
  const send = (i: number, kind: CardSend['kind']) => (text: string, label: string) => onSend(text, { card: i, kind, label });
  let newest = -1;
  cards.forEach((_c, i) => {
    if (open(i)) newest = i;
  });
  return (
    <div className="bk-cards">
      {cards.map((c, i) => {
        const common: Common = {
          live: open(i),
          keys: i === newest ? keys : undefined,
          onDismiss: () => {
            dismissed.add(`${id}:${i}`);
            setTick((t) => t + 1);
            onDismiss();
          },
        };
        if (c.kind === 'actions') return <Actions key={i} {...common} buttons={c.buttons} hint={c.hint} onSend={send(i, 'actions')} />;
        if (c.kind === 'draft') return <Draft key={i} {...common} where={c.where} text={c.text} onQuote={onQuote} />;
        if (c.kind === 'turn') return <Turn key={i} {...common} id={`${id}:${i}`} steps={c.steps} did={did(i)} onSend={send(i, 'turn')} />;
        if (c.kind === 'result') return <Result key={i} {...common} {...c} />;
        return <Waiting key={i} {...common} {...c} since={since} onSend={send(i, 'waiting')} />;
      })}
    </div>
  );
}
