import { useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Item, type State, type StepDetail, type Turn, type TurnNow } from './api';
import { Card, CardBtn, Fold } from './Card';
import { Icon, StateDot } from './icons';
import { Mins, useAgentRuns } from './Live';
import { Markdown, Unfolded } from './Markdown';
import './turn.css';

// How long a turn took: "37s", "4m", "1h 5m".
export function took(ms: number | null | undefined) {
  if (ms == null || !(ms >= 0)) return '';
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

const Out = () => <Icon name="out" className="turn-out" />;

// The facts of the line; a failure count in red. While an agent the turn
// started still runs, its count has the working mark and its minutes.
function Facts({ text, since, state }: { text: string; since?: number | null; state?: State | null }) {
  const parts = text.split(' · ');
  return (
    <>
      {parts.map((p, i) => {
        const live = since != null && /^\d+ agents?$/.test(p);
        return (
          <span key={i} className={/^(\d+ failed$|Failed: )/.test(p) ? 'turn-bad' : live ? 'turn-live' : undefined}>
            {i > 0 && ' · '}
            {live && <StateDot state={state || 'working'} />}
            {p}
            {live && ' running'}
            {live && <Mins since={since!} pre=" · " />}
          </span>
        );
      })}
    </>
  );
}

// The facts without the agents, commands and watches that still run: "2
// files · 1 agent" with its one agent running reads "2 files".
const RUNS: [RegExp, string, string][] = [
  [/^(\d+) agents?$/, 'agent', 'agents'],
  [/^(\d+) background commands?$/, 'background command', 'background commands'],
  [/^(\d+) watch(es)?$/, 'watch', 'watches'],
];
function withoutRunning(text: string, running: [number, number, number]) {
  return text
    .split(' · ')
    .map((p) => {
      const k = RUNS.findIndex(([re]) => re.test(p));
      if (k < 0) return p;
      const n = Number(RUNS[k][0].exec(p)![1]) - running[k];
      return n > 0 ? `${n} ${n === 1 ? RUNS[k][1] : RUNS[k][2]}` : '';
    })
    .filter(Boolean)
    .join(' · ');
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

export function FileRow({ f, paneId }: { f: Turn['files'][number]; paneId: string | null }) {
  const [open, setOpen] = useState(false);
  const d = useDetail(paneId, f.ids, open);
  const dir = f.path.slice(0, Math.max(0, f.path.length - f.name.length)).replace(/\/$/, '');
  return (
    <>
      <button type="button" className="turn-row" aria-expanded={open} title={f.path} onClick={() => setOpen(!open)}>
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

export function LinkRow({ say, link, kind }: { say: string; link?: string; kind?: string }) {
  if (!link)
    return (
      <div className="turn-row still">
        <span className="turn-say">{say}</span>
        {kind && <span className="turn-kind">{kind}</span>}
      </div>
    );
  return (
    <button type="button" className="turn-row" title={link} onClick={() => api().openUrl(link)}>
      <span className="turn-say">{say}</span>
      {kind && <span className="turn-kind">{kind}</span>}
      <Out />
    </button>
  );
}

// A step, an agent or a background command: its words, and on a click what
// it printed, changed or reported, read from the log then.
function StepRow({ s, paneId, small = true, kind }: { s: { id: string; say: string; missed?: boolean; running?: boolean }; paneId: string | null; small?: boolean; kind?: string }) {
  const [open, setOpen] = useState(false);
  const d = useDetail(paneId, [s.id], open);
  const x = d && d[0];
  const label = s.running ? 'running' : s.missed ? "didn't work" : kind;
  return (
    <>
      <button type="button" className={'turn-row' + (small ? ' small' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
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
        <button type="button" className="turn-row bad" aria-expanded={all} title="Show all it printed" onClick={() => setAll(!all)}>
          <span className="turn-dot" aria-hidden="true" />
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

// The line of facts under a turn's last reply; a click opens what the turn
// did, by kind, so nothing is out of reach. An agent the turn started that
// still runs shows here with its minutes, unless this is the last turn: then
// the line above the message box shows it, and this line leaves it out (and
// its commands and watches that still run).
export function TurnCard({ item, paneId, onAsk, canAsk, last }: { item: Item; paneId: string | null; onAsk: (text: string) => void; canAsk: boolean; last?: boolean }) {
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
  // Its agents that still run after the turn ended, and since when the
  // first of them runs; the minutes tick while one does.
  const box = useAgentRuns(paneId);
  const runs = box?.runs;
  const live = new Set((t.agents || []).filter((a) => runs?.[a.id] != null).map((a) => a.id));
  const since = live.size ? Math.min(...[...live].map((id) => runs![id])) : null;
  // The last turn's commands and watches that still run show above the
  // message box too: there only.
  const bg = last ? (t.background || []).filter((b) => box?.bg.includes(b.id)) : [];
  const watching = bg.filter((b) => b.kind === 'watch').length;
  const facts = last && (live.size || bg.length) ? withoutRunning(item.t, [live.size, bg.length - watching, watching]) : item.t;
  if (!facts) return null;
  return (
    <Card
      className="turn"
      done
      bare
      open={open}
      onOpen={setOpen}
      icon={<Icon name="steps" />}
      title={
        <span className="turn-facts">
          <Facts text={facts} since={last ? null : since} state={box?.tab} />
        </span>
      }
      state={open ? took(t.ms) : undefined}
      hint={open ? undefined : 'What it did'}
    >
      <div className="turn-body">
      {t.files.length > 0 && (
        <Section title="Files">
          {t.files.map((f) => (
            <FileRow key={f.path} f={f} paneId={paneId} />
          ))}
        </Section>
      )}
      {t.outside.length > 0 && (
        <Section title="Outside">
          {t.outside.map((o, i) => (
            <LinkRow key={o.id + i} say={o.say} link={o.link} kind={writes(o.write)} />
          ))}
        </Section>
      )}
      {t.git.length > 0 && (
        <Section title="Git">
          {t.git.map((g, i) => (
            <LinkRow key={g.id + i} say={g.say} link={g.link} />
          ))}
        </Section>
      )}
      {t.failed.length > 0 && (
        <Section title="Failed">
          {t.failed.map((f) => (
            <FailRow key={f.id} f={f} paneId={paneId} onAsk={onAsk} canAsk={canAsk} />
          ))}
        </Section>
      )}
      {!!t.agents?.length && (
        <Section title="Agents">
          {t.agents.map((a) => (
            <StepRow key={a.id} s={live.has(a.id) ? { ...a, running: true } : a} paneId={paneId} small={false} />
          ))}
        </Section>
      )}
      {!!t.background?.length && (
        <Section title="In the background">
          {t.background.map((b) => (
            <StepRow key={b.id} s={b} paneId={paneId} small={false} kind={b.kind === 'watch' ? 'watch' : undefined} />
          ))}
        </Section>
      )}
      {t.other.length > 0 && (
        <div className="turn-sec">
          <button type="button" className="turn-row turn-rest" aria-expanded={rest} onClick={() => setRest(!rest)}>
            <span className="turn-say">
              {t.other.length} other {t.other.length === 1 ? 'step' : 'steps'}
            </span>
            <Fold open={rest} />
          </button>
          {rest && t.other.map((s) => <StepRow key={s.id} s={s} paneId={paneId} />)}
        </div>
      )}
      </div>
    </Card>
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
