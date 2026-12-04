import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, type Box, type LiveItem, type LiveSum, type Todo } from './api';
import { Card } from './Card';
import { Markdown } from './Markdown';
import { AgentIcon, Check, KindIcon, Ring, ShellIcon, STATE_WORD, stateClass, StepIcon, WatchIcon } from './icons';
import { meterOf } from './Actions';
import { plainText, waitingOn } from './plain';
import './live.css';

// The agents each box started that still run, by pane: the id of the call
// that started each and since when, and the box's state. The turn whose
// line counts an agent shows it running from this, in the box's colour.
// bg: the commands and watches that still run, by the same ids.
type AgentRuns = { tab: Box['tab']; runs: Record<string, number>; bg: string[] };
let agentRuns: Record<string, AgentRuns> = {};
const agentSubs = new Set<() => void>();
export function keepAgentRuns(boxes: Box[]) {
  const next: Record<string, AgentRuns> = {};
  for (const b of boxes)
    if (b.paneId && (b.live?.agentRuns?.length || b.live?.bgRuns?.length))
      next[b.paneId] = { tab: b.tab, runs: Object.fromEntries((b.live.agentRuns || []).map((a) => [a.id, a.since])), bg: b.live.bgRuns || [] };
  if (JSON.stringify(next) === JSON.stringify(agentRuns)) return;
  agentRuns = next;
  agentSubs.forEach((f) => f());
}
export function useAgentRuns(paneId: string | null) {
  return useSyncExternalStore(
    (f) => {
      agentSubs.add(f);
      return () => agentSubs.delete(f);
    },
    () => (paneId ? agentRuns[paneId] : undefined),
  );
}

// How long since: "4m", "1h 5m"; nothing under a minute.
export function mins(since: number, now = Date.now()) {
  const m = Math.floor((now - since) / 60000);
  if (!(m >= 1)) return '';
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Re-renders the moment another whole minute has passed since `since`.
function useMinute(since: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const arm = () => {
      const wait = 60000 - ((Date.now() - since) % 60000) + 30;
      t = setTimeout(() => {
        setNow(Date.now());
        arm();
      }, wait);
    };
    setNow(Date.now());
    arm();
    return () => clearTimeout(t);
  }, [since]);
  return now;
}

// Minutes since a time that tick over on the minute: "4m" becomes "5m" in
// place with a quick hard hop (card.css), never on first show. pre goes
// before it, only once there is a minute to show; under one it says `none`.
// className wraps both in a span.
export function Mins({
  since,
  pre = '',
  none = '',
  fmt = (ms: number) => mins(0, ms),
  className,
}: {
  since: number;
  pre?: string;
  none?: string;
  fmt?: (ms: number) => string;
  className?: string;
}) {
  const now = useMinute(since);
  const t = fmt(now - since) || none;
  const was = useRef(t);
  const hop = was.current !== t;
  useEffect(() => {
    was.current = t;
  });
  if (!t) return null;
  const body = (
    <>
      {pre}
      <span key={t} className={'tick-num' + (hop ? ' hop' : '')}>
        {t}
      </span>
    </>
  );
  return className ? <span className={className}>{body}</span> : body;
}

const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');

// "2 agents · 1 command".
export function runsText(l: LiveSum) {
  return [count(l.agents, 'agent', 'agents'), count(l.commands, 'command', 'commands'), count(l.watches, 'watch', 'watches')].filter(Boolean).join(' · ');
}

// Its words as part of a sentence: "Run the tests" reads "run the tests";
// a name such as "CI" or "PR 12" keeps its capital.
const inLine = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

// The line under a waiting box's name: "Waiting · the tests · 12m".
export function waitText(l: LiveSum, now = Date.now()) {
  const time = mins(l.since, now);
  return `${waitingOn(inLine(l.on))}${l.more ? ` and ${l.more} more` : ''}${time ? ` · ${time}` : ''}`;
}

// The line under a box that works on an agent it started: "Check the
// links · 4m".
export function runText(l: LiveSum, now = Date.now()) {
  const time = mins(l.since, now);
  return `${l.on}${l.more ? ` and ${l.more} more` : ''}${time ? ` · ${time}` : ''}`;
}

// The line under a limit, waiting or compacting box's name: "Limit · <its
// words>", "Waiting · <its words>", "Compacting"; null for any other.
export function stateLine(b: Box, now = Date.now()) {
  if (b.tab === 'compacting') return 'Compacting';
  if (b.tab === 'limit') return b.wait ? `Limit · ${b.wait}` : 'Limit';
  if (b.tab !== 'waiting') return null;
  if (b.wait) return waitingOn(b.wait);
  return b.live ? waitText(b.live, now) : 'Waiting';
}

const KIND_ICON = { agent: <AgentIcon />, command: <ShellIcon />, watch: <WatchIcon /> };

// One thing that runs, or ran in this batch: its words, its minutes, a tick
// once done; an agent's report folds under it, a command shows its last line.
function RunRow({ it }: { it: LiveItem }) {
  const [open, setOpen] = useState(false);
  const ended = it.done != null;
  const bad = it.status === 'failed';
  // A tick that came in while the list is open snaps in; older ones are there.
  const [fresh] = useState(() => !ended);
  const head = (
    <>
      <span className="live-ic">{KIND_ICON[it.kind]}</span>
      <span className="live-say">{it.say}</span>
      {ended && (bad ? <span className="live-bad">failed</span> : it.status === 'completed' ? <span className="live-tick" aria-label="done"><Check snap={fresh} /></span> : <span className="live-kind">stopped</span>)}
      <span className="live-time">{ended ? mins(it.since, it.done!) || '<1m' : <Mins since={it.since} none="<1m" />}</span>
    </>
  );
  return (
    <div className={'live-item' + (ended ? ' ended' : '')}>
      {it.report ? (
        <button type="button" className="live-row" aria-expanded={open} title={open ? undefined : 'Its report'} onClick={() => setOpen(!open)}>
          {head}
        </button>
      ) : (
        <div className="live-row still">{head}</div>
      )}
      {it.last && <div className="live-last">{it.last}</div>}
      {open && it.report && (
        <div className="live-report">
          <Markdown text={it.report} />
        </div>
      )}
    </div>
  );
}

// What runs and its minutes ("Watch the long job · 4m"), one quiet line
// above the message box while things run in the open box, after a tile in
// the box's state colour that flickers while it works, the minutes live. A
// click opens each one.
function RunsCard({ paneId, sum, state }: { paneId: string; sum: LiveSum; state: Box['tab'] }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<LiveItem[] | null>(null);
  const key = `${sum.agents}.${sum.commands}.${sum.watches}.${sum.since}`;
  useEffect(() => {
    if (!open) return;
    let on = true;
    const get = () =>
      api()
        .live(paneId)
        .then((r) => on && setItems(r || []))
        .catch(() => {});
    get();
    const t = setInterval(get, 2500);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [open, paneId, key]);
  const what = runsText(sum);
  return (
    <Card
      className="live-card"
      done
      open={open}
      onOpen={setOpen}
      icon={<KindIcon kind="runs" state={state} />}
      line={
        <span className="live-line">
          {sum.on}
          {sum.more ? ` and ${sum.more} more` : ''}
          <Mins since={sum.since} pre=" · " />
        </span>
      }
      title={what}
      state={open ? <Mins since={sum.since} /> : undefined}
      hint={open ? undefined : 'What runs now'}
    >
      <div className="live-list">{items === null ? <div className="live-note">Loading…</div> : items.length ? items.map((it) => <RunRow key={it.id} it={it} />) : <div className="live-note">Nothing runs now.</div>}</div>
    </Card>
  );
}

// Claude Code's todo list: "3 of 7 · what it does now" after a ring that
// fills as steps get done, opening to the list with ticks; a tick done
// since he last looked snaps in.
function TodoCard({ todo }: { todo: Todo }) {
  const line = `${todo.done} of ${todo.total}${todo.now ? ` · ${todo.now}` : ''}`;
  const seen = useRef<Set<string> | null>(null);
  const isDone = (x: Todo['list'][number]) => x.s === 'completed';
  useEffect(() => {
    seen.current = new Set(todo.list.filter(isDone).map((x) => x.t));
  });
  const all = todo.total > 0 && todo.done >= todo.total;
  return (
    <Card className="todo-card" done icon={<Ring share={todo.total ? todo.done / todo.total : 0} className={all ? 'ring-done' : 'ring-todo'} />} line={line} title={`${todo.done} of ${todo.total} done`} hint="Its todo list">
      <ul className="todo-list">
        {todo.list.map((x, i) => (
          <li key={i} className={'todo-' + x.s}>
            <span className="todo-box" aria-hidden="true">
              <StepIcon done={isDone(x)} snap={!!seen.current && !seen.current.has(x.t)} />
            </span>
            <span className="todo-t">{x.t}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// What the box waits on outside it (its waiting block, else its tab's own
// words) and since when.
export interface Wait {
  on: string;
  then?: string;
  url?: string;
  since: number | null;
}

// "Merge it" reads "then merge it"; "PR 12 …" keeps its capitals.
const lead = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

// "Waiting · the deploy · 12m": one quiet line; what it does after on hover.
function WaitLine({ wait }: { wait: Wait }) {
  return (
    <div className="wcard-line still live-wait" title={wait.then ? `Then ${lead(wait.then)}` : undefined}>
      <span className="wcard-icon">
        <KindIcon kind="waiting" />
      </span>
      <span className="wcard-line-t live-line">
        {waitingOn(wait.on)}
        {wait.since != null && <Mins since={wait.since} pre=" · " />}
      </span>
    </div>
  );
}

// Above the message box, only while there is something: one line for a
// wait, what runs on its own with its minutes, else what it waits on outside
// it; and the todo list while some of it is left. Check now (and Open, for a
// wait with a link) shows on hover of the line; Cmd+K has it too.
export function LiveDock({ box, wait, onCheck }: { box: Box; wait?: Wait | null; onCheck?: () => void }) {
  const l = box.paneId ? box.live : null;
  const out = !l ? wait || (box.tab === 'waiting' && box.wait ? { on: box.wait.replace(/^Waiting · /, ''), since: box.said?.at ?? null } : null) : null;
  // A list left half done when the box stopped says nothing new.
  const t = box.status === 'working' || box.tab === 'working' || box.tab === 'waiting' || box.menu ? box.todo : null;
  if (!l && !out && !t) return null;
  const url = wait?.url;
  return (
    <div className="live-dock">
      {(l || out) && (
        <div className="dock-line">
          {l ? <RunsCard paneId={box.paneId!} sum={l} state={box.tab} /> : <WaitLine wait={out!} />}
          {(onCheck || url) && (
            <span className="dock-acts">
              {url && (
                <button type="button" className="btn quiet" onClick={() => api().openUrl(url)}>
                  Open
                </button>
              )}
              {onCheck && (
                <button type="button" className="btn quiet" onClick={onCheck} title="Ask it to look again now">
                  Check now
                </button>
              )}
            </span>
          )}
        </div>
      )}
      {t && <TodoCard todo={t} />}
    </div>
  );
}

function ago(at: number, now: number) {
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  return `${Math.floor(m / 1440)}d ago`;
}

// The words of what a limit or waiting box waits on, for under its state:
// "Waiting · the tests" reads "The tests", "Waiting for CI" stays.
function waitWords(box: Box, now: number) {
  const t = box.wait ? (box.tab === 'waiting' ? waitingOn(box.wait) : box.wait) : box.tab === 'waiting' && box.live ? waitText(box.live, now) : null;
  if (!t) return null;
  const s = t.replace(/^Waiting · /, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// How full a box's context is, as a ring before the meter's words; orange
// from 80%, as the plan's bars.
export function ContextRing({ box }: { box: Box }) {
  if (box.context == null) return null;
  return <Ring share={box.context} className={'ring-ctx' + (box.context >= 0.8 ? ' high' : '')} />;
}

// A sidebar row at a glance, on hover: its state in its colour, what it
// asks or waits on, what its last turn did, what it cost and how full its
// context is.
export function Peek({ box, top, left, hint }: { box: Box; top: number; left: number; hint?: string }) {
  const now = Date.now();
  const gone = box.status === 'off' || box.status === 'ended' || box.status === 'failed' || !!box.ended;
  // A box at rest says nothing: no colour and no word mean idle.
  const state = box.tab ? (
    <span className={'st-chip' + stateClass(box.tab)}>{STATE_WORD[box.tab]}</span>
  ) : gone ? (
    'Ended'
  ) : box.status === 'starting' || box.status === 'resuming' ? (
    'Starting'
  ) : undefined;
  const perm = box.menu?.perm;
  const permLine = perm ? perm.say + (perm.what ? `: ${perm.what.split('\n')[0]}` : '') : null;
  const asks = box.menu ? permLine || (box.menu.plan !== undefined ? 'Approve its plan' : box.menu.question.split('\n')[0]) : box.tab === 'asks' ? box.said?.line : null;
  const lines: { k: string; t: string; c?: string; when?: string }[] = [];
  if (asks) lines.push({ k: 'asks', t: asks, c: 'peek-asks' });
  const wait = box.tab === 'limit' || box.tab === 'waiting' ? waitWords(box, now) : null;
  if (wait) lines.push({ k: 'wait', t: wait });
  if (box.live && !(box.tab === 'waiting' && wait && !box.wait)) {
    const time = mins(box.live.since, now);
    lines.push({ k: 'runs', t: `${runsText(box.live)} running${time ? ` · ${time}` : ''}` });
  }
  if (box.status === 'working' && box.activity) lines.push({ k: 'now', t: box.activity });
  if (box.todo) lines.push({ k: 'todo', t: `${box.todo.done} of ${box.todo.total} done${box.todo.now ? ` · ${box.todo.now}` : ''}` });
  if (box.last) lines.push({ k: 'last', t: box.last.line, c: 'peek-last', when: ago(box.last.at, now) });
  // When it last said something, which its row no longer shows.
  else if (box.said?.at && box.said.line && !asks) lines.push({ k: 'said', t: plainText(box.said.line), c: 'peek-last', when: ago(box.said.at, now) });
  const meter = [meterOf(box), hint].filter(Boolean).join(' · ');
  return (
    <div className="peek" style={{ top, left }} role="tooltip">
      <Card className="peek-card" title={box.name} state={state} fixed float>
        <div className="peek-lines">
          {lines.map((l) => (
            <div key={l.k} className={'peek-line ' + (l.c || '')}>
              <span className="peek-t">{l.t}</span>
              {l.when && <span className="peek-ago">{l.when}</span>}
            </div>
          ))}
          {meter && (
            <div className="peek-meter">
              <ContextRing box={box} />
              {meter}
            </div>
          )}
          {!lines.length && !meter && <div className="peek-line">Nothing yet.</div>}
        </div>
      </Card>
    </div>
  );
}
