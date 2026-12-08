import { useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Item, type State, type StepDetail, type Turn, type TurnNow } from './api';
import { CardBtn } from './Card';
import { Icon, StateDot } from './icons';
import { Mins, useAgentRuns } from './Live';
import { Markdown, Unfolded } from './Markdown';
import { noteTurn } from './Protocols';
import './turn.css';

export { SaveProtocol } from './Protocols';

// ---- the timeline's marks: what kind of step, drawn on a 24 grid ----------

export type StepKind = 'read' | 'edit' | 'run' | 'search' | 'web' | 'agent' | 'background' | 'git' | 'out' | 'think' | 'done' | 'more';
const STEP: Record<StepKind, string> = {
  read: 'M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z M13.5 3.5V8H18',
  edit: 'M4.5 19.5l1-4.5L15 5.5a2.1 2.1 0 0 1 3 3L8.5 18z M13 7.5l3 3',
  run: 'M5 7l5 5-5 5 M12.5 17H19',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13z M15.3 15.3L20 20',
  web: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M3 12h18 M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9S9.6 5.6 12 3z',
  agent: 'M12 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M5 20c.8-3.6 3.6-6 7-6s6.2 2.4 7 6',
  background: 'M12 4l8 4-8 4-8-4z M4 12l8 4 8-4 M4 16l8 4 8-4',
  git: 'M6 3v12 M6 21a3 3 0 1 0 0-6a3 3 0 1 0 0 6z M18 9a3 3 0 1 0 0-6a3 3 0 1 0 0 6z M18 9a9 9 0 0 1-9 9',
  out: 'M7 17L17 7 M9 7h8v8',
  think: 'M12 3.5l1.9 5.1L19 10.5l-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z',
  done: 'M5 12.5l4.5 4.5L19 7.5',
  more: 'M6 12h.01 M12 12h.01 M18 12h.01',
};

export function StepMark({ kind }: { kind: StepKind }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={STEP[kind]} />
    </svg>
  );
}

const WEB = /^(read|reading) (a web page|[\w.-]+\.(com|org|net|io|dev|ai|app|co|so|me|sh|cloud|google|github\.io)(\/\S*)?)$|^(search|searching) the web/i;

// A step's kind from its words, as steps.js writes them.
export function kindOf(say: string): StepKind {
  const s = say.trim();
  if (/^thinking$/i.test(s)) return 'think';
  if (/^agent: |^messag(e|ing) /i.test(s)) return 'agent';
  if (/^watch(ing)?: |^watch(ing)? for /i.test(s)) return 'background';
  if (WEB.test(s)) return 'web';
  if (/^(chang|writ|creat|edit|updat)(e|es|ing) /i.test(s) && !/todo list/i.test(s)) return 'edit';
  if (/^read(ing)? /i.test(s)) return 'read';
  if (/^(search|find|grep|look|list)(ing)? /i.test(s)) return 'search';
  if (/^(commit|push|rebas|merg)(e|ing|ting)?\b|\bgit\b|\bPR \d/i.test(s)) return 'git';
  return 'run';
}

// One entry of a timeline: its bare mark beside the line, its words, and on
// the right its time or count.
function TlMark({ kind, live, bad }: { kind: StepKind; live?: boolean; bad?: boolean }) {
  return (
    <span className={'tl-ic' + (live ? ' live flicker' : '') + (bad ? ' bad' : '')} aria-hidden="true">
      {bad ? <span className="turn-dot" /> : <StepMark kind={kind} />}
    </span>
  );
}

// The folded line's own marks: layers before its words, an arrow after.
const LAYERS = 'M12 3.5l8.5 4.5L12 12.5L3.5 8z M3.5 12.5l8.5 4.5l8.5-4.5 M3.5 16.5l8.5 4.5l8.5-4.5';
const Line = ({ d, size, width, className }: { d: string; size: number; width: number; className?: string }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

// ---- while it works: one entry per step, the newest live ------------------

// The steps seen in each box's running turn, kept while he looks elsewhere:
// a new entry each time the turn's newest step changes. late: the app first
// saw the turn with steps already done (it opened in the middle of it), so
// the earlier steps and the live step's own start are read from the box's
// log once (electron/live.js).
interface LiveStep {
  n: number;
  say: string;
  at: number;
}
interface Run {
  since: string | null;
  steps: LiveStep[];
  late: boolean;
}
const runs = new Map<string, Run>();
function liveSteps(key: string, now: TurnNow | null | undefined) {
  if (!now) return [];
  let r = runs.get(key);
  if (!r || r.since !== now.since) {
    r = { since: now.since, steps: [], late: now.n > 0 };
    runs.set(key, r);
  }
  const last = r.steps[r.steps.length - 1];
  if (now.say && (!last || last.n !== now.n || last.say !== now.say)) r.steps.push({ n: now.n, say: now.say, at: Date.now() });
  return r.steps;
}

// The running turn's steps as the log has them, each with when it began,
// put before the first step this app saw itself. False while the log's
// reader has not come that far yet.
function seed(r: Run, logged: { say: string; since: number }[]) {
  const mine = r.steps[0];
  if (!mine) return false;
  const from = r.since ? Date.parse(r.since) - 2000 : 0;
  const list = logged.filter((s) => s.since >= from).sort((a, b) => a.since - b.since);
  // The log counts the turn's steps as the chat does; where it does not,
  // the newest step with the same words is the one.
  let j = list[mine.n - 1]?.say === mine.say ? mine.n - 1 : -1;
  for (let i = list.length - 1; i >= 0 && j < 0; i--) if (list[i].say === mine.say) j = i;
  if (j < 0) return false;
  r.steps = [...list.slice(0, j + 1).map((s, k) => ({ n: mine.n - (j - k), say: s.say, at: s.since })), ...r.steps.slice(1)];
  r.late = false;
  return true;
}

// A turn the app opened in the middle of: its earlier steps and its clock
// come from the log, tried a few times while the log is still being read.
function useEarlier(id: string, paneId: string | null | undefined, since: string | null | undefined, has: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    const r = runs.get(id);
    if (!paneId || !has || !r || !r.late || r.since !== (since ?? null)) return;
    let on = true;
    let tries = 0;
    let t: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      api()
        .live(paneId)
        .then((list) => {
          const cur = runs.get(id);
          if (!on || cur !== r || !cur.late) return;
          const steps = ((list || []) as unknown as { kind: string; say: string; since: number }[]).filter((x) => x.kind === 'step');
          if (seed(cur, steps)) tick((n) => n + 1);
          else if (++tries < 4) t = setTimeout(read, 1500);
        })
        .catch(() => {});
    read();
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [id, paneId, since, has]);
}

// A finished step reads in the past: "Reading home.md" becomes "Read
// home.md", "Changing home.md" "Edited home.md". The first words are the
// ones steps.js turns into "…ing" while a step runs; any other stays.
const VERBS =
  'run list show check read find search get fetch create make build install start stop kill open close write update add remove delete copy move rename count print view look test push pull commit merge rebase clone compare verify wait send post set save load download upload capture take inspect extract parse convert render launch restart watch query diff fix apply revert reset clean tail sort filter scan connect switch export import generate format package pack deploy publish call ping measure confirm describe ask review map draft edit change replace insert append compile mark tag stage unstage retry poll prepare collect gather summarize scroll click type press navigate resize quit focus record monitor grep sync log message start pick use try note walk';
const DOUBLE = new Set(['run', 'stop', 'get', 'set', 'put', 'cut', 'hit', 'plan', 'ship', 'drop', 'skip', 'grab', 'tag', 'log', 'scan', 'chat', 'map', 'wrap', 'step', 'trim', 'swap', 'commit', 'submit', 'begin', 'omit', 'admit', 'nap', 'tap', 'zip', 'pin', 'dig', 'pop']);
const ODD: Record<string, string> = { run: 'ran', read: 'read', find: 'found', get: 'got', make: 'made', build: 'built', write: 'wrote', send: 'sent', set: 'set', reset: 'reset', take: 'took', quit: 'quit', grep: 'grepped' };
function ing(w: string) {
  if (DOUBLE.has(w)) return w + w[w.length - 1] + 'ing';
  if (w.endsWith('ie')) return w.slice(0, -2) + 'ying';
  if (w.endsWith('e') && !w.endsWith('ee') && !w.endsWith('ye') && !w.endsWith('oe')) return w.slice(0, -1) + 'ing';
  return w + 'ing';
}
function pastOf(w: string) {
  if (ODD[w]) return ODD[w];
  if (DOUBLE.has(w)) return w + w[w.length - 1] + 'ed';
  if (w.endsWith('e')) return w + 'd';
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ied';
  return w + 'ed';
}
const PAST = new Map(VERBS.split(' ').map((w) => [ing(w), pastOf(w)]));
export function past(say: string) {
  const m = /^([A-Za-z]+)(\b[\s\S]*)$/.exec(say);
  if (!m) return say;
  const w = m[1].toLowerCase();
  // A file it changed reads "Edited".
  const p = w === 'changing' && kindOf(say) === 'edit' ? 'edited' : PAST.get(w);
  if (!p) return say;
  return (m[1][0] === m[1][0].toUpperCase() ? p[0].toUpperCase() + p.slice(1) : p) + m[2];
}

// Seconds since a time, ticking each second: "4s", "1m 5s".
function Secs({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return <>{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</>;
}

// The newest steps show; older ones fold into one line above them.
const SHOWN = 5;

// While the box works: one thin line down the left, one entry per step, a
// bare mark, the time each took on the right. The live step is ink, its
// mark blue and flickering, with a small "esc stops" beside its words.
export function LiveTimeline({ id, paneId, now, since }: { id: string; paneId?: string | null; now: TurnNow | null | undefined; since?: number | null }) {
  const [all, setAll] = useState(false);
  useEarlier(id, paneId, now?.since, !!now?.say);
  const steps = liveSteps(id, now);
  const last = steps[steps.length - 1];
  const done = steps.slice(0, -1);
  const hidden = all ? 0 : Math.max(0, done.length - SHOWN);
  const shown = done.slice(hidden);
  return (
    <div className="tl tl-live" role="status" aria-live="polite">
      {hidden > 0 && (
        <button type="button" className="tl-row tl-more" onClick={() => setAll(true)}>
          <TlMark kind="more" />
          <span className="tl-say">
            {hidden} earlier {hidden === 1 ? 'step' : 'steps'}
          </span>
        </button>
      )}
      {shown.map((s, i) => {
        const next = steps[hidden + i + 1];
        return (
          <div key={s.n + ':' + i} className="tl-row still">
            <TlMark kind={kindOf(s.say)} />
            <span className="tl-say">{past(s.say)}</span>
            <span className="tl-time">{took(next.at - s.at)}</span>
          </div>
        );
      })}
      <div className="tl-row still now-row">
        <TlMark kind={last ? kindOf(last.say) : 'think'} live />
        <span className="tl-say">{last ? last.say : 'Thinking'}</span>
        <span className="tl-esc">esc stops</span>
        <span className="tl-time">
          <Secs since={last ? last.at : now?.since ? Date.parse(now.since) : since || Date.now()} />
        </span>
      </div>
    </div>
  );
}

// A box that is not up yet, on the same thin line: "Starting", "Coming
// back", and the seconds so far. Esc stops nothing here, so no chip.
export function StartLine({ text, since }: { text: string; since?: number | null }) {
  return (
    <div className="tl tl-live" role="status" aria-live="polite">
      <div className="tl-row still now-row">
        <TlMark kind="run" live />
        <span className="tl-say">{text}</span>
        {!!since && (
          <span className="tl-time">
            <Secs since={since} />
          </span>
        )}
      </div>
    </div>
  );
}

// How long a turn took: "37s", "4m", "1h 5m".
export function took(ms: number | null | undefined) {
  if (ms == null || !(ms >= 0)) return '';
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

const Out = () => <Icon name="out" className="turn-out" />;

// The facts of the line; a failure count in red.
function Facts({ text }: { text: string }) {
  return (
    <>
      {text.split(' · ').map((p, i) => (
        <span key={i} className={/^(\d+ failed$|Failed: )/.test(p) ? 'turn-bad' : undefined}>
          {i > 0 && ' · '}
          {p}
        </span>
      ))}
    </>
  );
}

// A change or an output, read from the box's log when he opens it.
function useDetail(paneId: string | null, ids: string[], on: boolean) {
  const [d, setD] = useState<StepDetail[] | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    if (!on || d || !paneId) return;
    let live = true;
    api()
      .steps(paneId, ids)
      .then((r) => live && setD(r || []))
      .catch(() => live && setD([]));
    return () => {
      live = false;
    };
  }, [on, key, paneId]);
  return d;
}

function Diff({ text }: { text: string }) {
  return (
    <pre className="turn-pre diff">
      {text.split('\n').map((l, i) => (
        <span key={i} className={l.startsWith('@@') ? 'hunk' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : undefined}>
          {l || ' '}
        </span>
      ))}
    </pre>
  );
}

function Loading() {
  return <div className="turn-note">Loading…</div>;
}

// mark: the row is an entry of a timeline, with its mark on the line.
export function FileRow({ f, paneId, mark }: { f: Turn['files'][number]; paneId: string | null; mark?: boolean }) {
  const [open, setOpen] = useState(false);
  const d = useDetail(paneId, f.ids, open);
  const dir = f.path.slice(0, Math.max(0, f.path.length - f.name.length)).replace(/\/$/, '');
  return (
    <>
      <button type="button" className={'turn-row' + (mark ? ' tl-row' : '')} aria-expanded={open} title={f.path} onClick={() => setOpen(!open)}>
        {mark && <TlMark kind="edit" />}
        <span className="turn-say mono">{f.name}</span>
        {dir && <span className="turn-dir">{dir.split('/').slice(-2).join('/')}</span>}
        <span className="turn-count">
          {f.created ? 'new · ' : ''}+{f.add} −{f.del}
        </span>
      </button>
      {open && (d ? d.some((x) => x.diff) ? d.map((x) => x.diff && <Diff key={x.id} text={x.diff} />) : <div className="turn-note">The change is no longer in the log.</div> : <Loading />)}
    </>
  );
}

export function LinkRow({ say, link, kind, mark }: { say: string; link?: string; kind?: string; mark?: StepKind }) {
  const tl = mark ? ' tl-row' : '';
  if (!link)
    return (
      <div className={'turn-row still' + tl}>
        {mark && <TlMark kind={mark} />}
        <span className="turn-say">{say}</span>
        {kind && <span className="turn-kind">{kind}</span>}
      </div>
    );
  return (
    <button type="button" className={'turn-row' + tl} title={link} onClick={() => api().openUrl(link)}>
      {mark && <TlMark kind={mark} />}
      <span className="turn-say">{say}</span>
      {kind && <span className="turn-kind">{kind}</span>}
      <Out />
    </button>
  );
}

// A step, an agent or a background command: its words, and on a click what
// it printed, changed or reported, read from the log then.
function StepRow({ s, paneId, kind, mark }: { s: { id: string; say: string; missed?: boolean; running?: boolean }; paneId: string | null; kind?: string; mark: StepKind }) {
  const [open, setOpen] = useState(false);
  const d = useDetail(paneId, [s.id], open);
  const x = d && d[0];
  const label = s.running ? 'running' : s.missed ? "didn't work" : kind;
  return (
    <>
      <button type="button" className="turn-row tl-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <TlMark kind={mark} live={s.running} />
        <span className="turn-say">{s.say}</span>
        {label && <span className="turn-kind">{label}</span>}
      </button>
      {open &&
        (!d ? (
          <Loading />
        ) : x && x.running ? (
          <div className="turn-note">Still running.</div>
        ) : x && x.md && x.out ? (
          <div className="turn-md">
            <Markdown text={x.out} fold={false} />
          </div>
        ) : x && (x.out || x.diff) ? (
          x.diff ? (
            <Diff text={x.diff} />
          ) : (
            <pre className="turn-pre">{(x.cut ? `… ${x.cut} lines above\n` : '') + x.out}</pre>
          )
        ) : (
          <div className="turn-note">Nothing printed.</div>
        ))}
    </>
  );
}

function FailRow({ f, paneId, onAsk, canAsk }: { f: Turn['failed'][number]; paneId: string | null; onAsk: (text: string) => void; canAsk: boolean }) {
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState(false);
  const d = useDetail(paneId, [f.id], all);
  const x = d && d[0];
  return (
    <div className="turn-fail">
      <div className="turn-fail-top">
        <button type="button" className="turn-row tl-row bad" aria-expanded={all} title="Show all it printed" onClick={() => setAll(!all)}>
          <TlMark kind="run" bad />
          <span className="turn-say">{f.say}</span>
        </button>
        {/* A box that ended or is off takes no message: no button at all. */}
        {canAsk && (
          <CardBtn
            b={{
              label: asked ? 'Asked' : 'Ask it to fix',
              disabled: asked,
              onClick: () => {
                setAsked(true);
                onAsk(`This failed: "${f.say}". Please fix it.`);
              },
            }}
          />
        )}
      </div>
      {all && x?.cmd && <pre className="turn-pre cmd">{x.cmd}</pre>}
      {all ? (
        !d ? (
          <Loading />
        ) : x?.out ? (
          <pre className="turn-pre">{(x.cut ? `… ${x.cut} lines above\n` : '') + x.out}</pre>
        ) : (
          <div className="turn-note">Nothing more in the log.</div>
        )
      ) : (
        f.tail.length > 0 && <pre className="turn-pre">{f.tail.join('\n')}</pre>
      )}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="turn-sec">
      <div className="turn-h">{title}</div>
      {children}
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`;

// A finished turn folds to one line above its last reply: layers, "Worked
// 4m · 12 steps · 3 files", an arrow. A click opens its timeline under the
// line: what it changed, wrote, ran and read, each with its mark; a click on
// an entry shows its change or output. What it started that runs on its own
// is not on the line: the line above the message box shows it while it runs.
export function TurnCard({ item, paneId, onAsk, canAsk }: { item: Item; paneId: string | null; onAsk: (text: string) => void; canAsk: boolean }) {
  const [open, setOpen] = useState(false);
  const [rest, setRest] = useState(false);
  // Cmd+F on a place in this card opens it.
  const found = useContext(Unfolded) === item.id;
  useEffect(() => {
    if (!found) return;
    setOpen(true);
    setRest(true);
  }, [found]);
  const t = item.turn!;
  const writes = (w: string) => (w === 'draft' ? 'draft' : w === 'sent' ? 'sent' : undefined);
  // Its agents that still run after the turn ended: marked so in the card.
  const runs = useAgentRuns(paneId)?.runs;
  const live = new Set((t.agents || []).filter((a) => runs?.[a.id] != null).map((a) => a.id));
  const facts = item.t;
  const head = [t.ms != null ? `Worked ${took(t.ms)}` : 'Worked', t.n ? plural(t.n, 'step') : ''].filter(Boolean).join(' · ');
  const bad = t.failed.length > 0;
  // A turn that only read: its steps show as soon as it opens.
  const only = !bad && !t.git.length && !t.files.length && !t.outside.length && !(t.agents || []).length && !(t.background || []).length;
  noteTurn(item.id, t.ms);
  return (
    <div className={'tl-turn' + (open ? ' open' : '')}>
      <button type="button" className="tl-fold" aria-expanded={open} title={open ? undefined : 'What it did'} onClick={() => setOpen(!open)}>
        <Line d={LAYERS} size={14} width={1.75} className="tl-layers" />
        <span className="tl-say">
          {head}
          {facts && (
            <span className="turn-facts">
              {' · '}
              <Facts text={facts} />
            </span>
          )}
        </span>
        <Line d="M9 6l6 6l-6 6" size={12} width={2} className={'tl-chev' + (open ? ' open' : '')} />
      </button>
      {open && (
        <div className="tl tl-open">
          {t.failed.map((f) => (
            <FailRow key={f.id} f={f} paneId={paneId} onAsk={onAsk} canAsk={canAsk} />
          ))}
          {t.git.map((g, i) => (
            <LinkRow key={g.id + i} say={g.say} link={g.link} mark="git" />
          ))}
          {t.files.map((f) => (
            <FileRow key={f.path} f={f} paneId={paneId} mark />
          ))}
          {t.outside.map((o, i) => (
            <LinkRow key={o.id + i} say={o.say} link={o.link} kind={writes(o.write)} mark="out" />
          ))}
          {(t.agents || []).map((a) => (
            <StepRow key={a.id} s={live.has(a.id) ? { ...a, running: true } : a} paneId={paneId} mark="agent" />
          ))}
          {(t.background || []).map((b) => (
            <StepRow key={b.id} s={b} paneId={paneId} kind={b.kind === 'watch' ? 'watch' : 'command'} mark="background" />
          ))}
          {t.other.length > 0 &&
            (rest || only ? (
              t.other.map((s) => <StepRow key={s.id} s={s} paneId={paneId} mark={kindOf(s.say)} />)
            ) : (
              <button type="button" className="turn-row tl-row tl-more" onClick={() => setRest(true)}>
                <TlMark kind="more" />
                <span className="turn-say">
                  {t.other.length} other {t.other.length === 1 ? 'step' : 'steps'}
                </span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

// What the box does right now, in plain words, quiet grey after a mark in
// the box's state colour, and how long the turn has run ("Running the tests
// · 2m", the minutes ticking over). Starting and coming back have a grey
// mark that flickers.
export function NowLine({ text, since, state }: { text: string; since?: number | null; state?: State | null }) {
  return (
    <div className="now rise" role="status" aria-live="polite">
      {state ? <StateDot state={state} /> : <span className="dot flicker" aria-hidden="true" />}
      <span className="now-t">{text}</span>
      {!!since && <Mins since={since} pre="· " className="now-time" />}
    </div>
  );
}

// A step that failed in the turn that runs: one red line, at once.
export function NowFailed({ now }: { now: TurnNow }) {
  return (
    <>
      {now.failed.map((f) => (
        <div key={f.id} className="now-failed rise" role="alert">
          <span className="turn-dot" aria-hidden="true" />
          Failed: {f.say}
        </div>
      ))}
    </>
  );
}

// The words of the line while it works: the newest step, else thinking.
export function nowText(now: TurnNow | null | undefined) {
  if (now?.say) return now.say;
  return now ? 'Thinking' : 'Working';
}
