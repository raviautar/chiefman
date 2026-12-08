import { CSSProperties, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, Box, BoxSpec, Draft, Drill, EFFORTS, HubEvent, Item, Limit, MODELS, PhaseInfo, PlanInfo, Recent, Result, Snapshot, State } from './api';
import { Avatar, Check, Icon, Logo, Spinner, STATE_WORD, stateClass } from './icons';
import { plainText } from './plain';
import { Picker } from './Picker';
import { Action, Confirm, costOf, meterOf, Palette, RenameSheet } from './Actions';
import { BoxSheet, SheetAction } from './BoxSheet';
import { askState, ChatState, ChatView, Pending, norm } from './Chat';
import { quotesOf, quoteText } from './Quotes';
import { TerminalView } from './Terminal';
import { DrillCard, DrillPanel } from './Drill';
import { DECIDE_TAIL } from './Answers';
import { inferName, lookFor, resumeName, ResumeList } from './NewBox';
import { copyLink, RemoteButton } from './Remote';
import { ContextRing, keepAgentRuns, Peek, runText, stateLine } from './Live';
import { madeOf, MadeSheet } from './Made';
import { Feedback, feedbackBusy, useFeedbackSwitch } from './Feedback';
import { Drawing, openSettings, Scenes } from './Onboarding';
import { BoxLinks } from './Markdown';
import { useAutoTerminal } from './Commands';
import { Insights, showInsights, useInsights } from './Insights';
import { offerUndo, UndoBar } from './UndoBar';
import { Swipe, SwipeSide } from './Swipe';
import { GlassButton, GlassPill } from './Glass';

type Toast = { text: string; bad?: boolean; id: number };

// New Box's message is kept with the drafts, under a key no box name can have.
const NEW_BOX = 'new.box';

// The new conversation has nothing in it yet.
const NO_CHAT: ChatState = { items: [], fresh: new Set(), steps: 0, loaded: true };

// A box he just started, until its window is up.
const NEW_ROW: Box = {
  id: 'new',
  name: '',
  paneId: null,
  icon: 'doc',
  color: '',
  status: 'starting',
  tab: null,
  since: null,
  activity: null,
  menu: null,
  cost: null,
  context: null,
  model: null,
  modelName: null,
  effort: null,
  remote: false,
  skills: [],
  mode: null,
  switching: null,
  tokens: null,
};

const Chevron = () => <Icon name="down" className="pill-chevron" />;

// Below this width the drill-down floats over the chat instead of taking room.
const NARROW = '(max-width: 1179px)';
// Below this one the sidebar is a rail of avatars; names show on hover.
const RAIL = '(max-width: 899px)';

function useMedia(q: string) {
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setOn(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return on;
}

// What a row's swipe to the right sends a box that asks: the same words as
// a card's You decide (Blocks.tsx), so its chat shows it the same way.
const YOU_DECIDE = 'You decide: take the option you think best, and go on.';

// A sent message and its copy in the log, both through norm. Claude may keep
// a long message its own way (its line breaks, its end), so the two match by
// their first 200 characters that are not spaces.
const start = (s: string) => s.slice(0, 800).replace(/\s+/g, '').slice(0, 200);
const sameSent = (a: string, b: string) => start(a) === start(b);

// How long it has worked: 3s, 4m, 1h 5m.
function took(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// How long ago a time was, redrawn as it moves on: each second in the first
// minute, then every 15 s. Empty with no time.
function useAge(since?: number | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const age = Date.now() - since;
    const t = setTimeout(() => tick((n) => n + 1), age < 60000 ? 1000 - (age % 1000) : 15000);
    return () => clearTimeout(t);
  });
  return since ? took(Date.now() - since) : '';
}

// A state in words, in its colour. A row's word stands alone; the top bar's
// adds how long ("Working · 3s", ticking; "At limit · 2h left"). An idle box
// has no word.
function Word({ state, since, left }: { state: State; since?: number | null; left?: string | null }) {
  const age = useAge(state === 'working' ? since : null);
  let w = STATE_WORD[state];
  if (age) w += ` · ${age}`;
  if (state === 'limit' && left) w += ` · ${left} left`;
  return <span className={'word st st-' + state}>{w}</span>;
}

// How long a working row's turn has run, at the right of its line.
function Since({ since }: { since: number }) {
  return <span className="row-time">{useAge(since)}</span>;
}

// The names of rows he swiped away until they ask again.
const HIDDEN = 'chiefman.hidden';
function readHidden() {
  try {
    const v = JSON.parse(store.get(HIDDEN) || '[]');
    return new Set<string>(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set<string>();
  }
}

// The skill buttons under the message box. Each sends the bare name, as he
// would type it. label is also the quiet tag the chat shows for a run
// (transcript.js).
const SKILLS = [
  { name: 'plain-english', label: 'Plain English' },
  { name: 'explain', label: 'Explain' },
  { name: 'drill-down', label: 'Drill down' },
];
type Skill = (typeof SKILLS)[number];

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

// New Box starts with the model and effort he started his last box with,
// else the app's own.
const LAST_PICK = 'chiefman.newbox.pick';
function lastPick(config: Snapshot['config'] | null) {
  let p: { model?: unknown; effort?: unknown } = {};
  try {
    p = JSON.parse(store.get(LAST_PICK) || '{}') || {};
  } catch {}
  const model = MODELS.some(([id]) => id === p.model) ? (p.model as string) : config?.model ?? 'claude-opus-5-5';
  const effort = EFFORTS.includes(p.effort as string) ? (p.effort as string) : config?.effort ?? 'xhigh';
  return { model, effort };
}

// The list he hid: it stays hidden; the next list opens by itself again.
const PANEL_HID = 'chiefman.panel.hid';

// The quiet line under a box's name in the sidebar: what it asks, what
// stops it ("Limit · …", "Waiting · …", "Compacting"), what it left
// running, the step it is on while it works, or the last line it said.
// need: the open card's first words, while it waits on him. left: how long
// until the plan's limit resets.
function lineOf(b: Box, need: string | null, left: string | null) {
  if (b.status === 'starting') return 'Starting';
  if (b.status === 'resuming') return 'Coming back';
  if (b.status === 'failed') return "Didn't start";
  if (b.ended || b.status === 'ended') return 'Ended';
  // Compacting, a limit and waiting say their state in the word; the line
  // says why, or when a limit ends.
  const why = b.tab === 'compacting' ? null : b.tab === 'limit' ? b.wait || (left ? `Back in ${left}` : null) : stateLine(b);
  const stops = why && b.tab === 'waiting' ? why.replace(/^Waiting( · |: | on )/, (_m, sep: string) => (sep === ' on ' ? 'On ' : '')) : why;
  if (b.menu?.perm) return `Asks to ${b.menu.perm.say.charAt(0).toLowerCase()}${b.menu.perm.say.slice(1)}`;
  if (b.menu && b.menu.plan !== undefined) return 'Asks to approve its plan';
  if (b.menu) return plainText(b.menu.question.split('\n')[0]) || 'Asks you';
  if (need && b.tab !== 'limit') return plainText(need);
  if (stops) return stops;
  // While it works: the step it is on, never its last reply.
  if (b.status === 'working' && b.tab !== 'compacting') return b.step || (b.live ? runText(b.live) : 'Thinking');
  if (b.tab === 'working' && b.live) return runText(b.live);
  return plainText(b.said?.line || '');
}

// A row's colour: its tab's, but asks while a card in its replies or Claude
// Code's own question waits on him and no turn runs. sentAt: when his newest
// message to it went; a card older than that is answered.
function rowState(b: Box, sentAt: number): { state: Box['tab']; need: string | null } {
  if (b.ended || b.status === 'ended' || b.status === 'off' || b.status === 'failed') return { state: b.tab, need: null };
  if (b.tab === 'compacting' || b.tab === 'limit') return { state: b.tab, need: null };
  if (b.menu && !b.switching) return { state: 'asks', need: null };
  const need = b.need && b.need.at > sentAt && b.status !== 'working' ? b.need.line : null;
  return { state: need ? 'asks' : b.tab, need };
}

const modelLabel = (id: string) => (MODELS.find((m) => m[0] === id) || ['', id])[1];

// The questions a box asked that got no answer: the one waiting now, and
// those it moved past.
function openQuestions(items: Item[]) {
  const s = askState(items);
  const skipped = Object.keys(s.closed).filter((id) => s.closed[id].how === 'skipped');
  const ids = [...(s.live ? [s.live] : []), ...skipped];
  return ids.flatMap((id) => (items.find((i) => i.id === id)?.asks || []).map((a) => ({ id, q: a.q })));
}

// Time left until a plan limit resets, as the tmux status bar says it:
// 47m, 2h 47m, 3d 15h.
function until(at: number, now: number) {
  const mins = Math.max(0, Math.floor((at - now) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
}

const planLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Every box the app starts runs in bypass permissions, so the message box
// names the mode only when it is another one. With no mode line under its
// prompt, Claude asks before it edits.
const USUAL_MODE = /bypass/i;
const DEFAULT_MODE = 'ask before edits';

export function App() {
  const [info, setInfo] = useState<PhaseInfo>({ phase: 'starting', error: null, restore: null });
  const [config, setConfig] = useState<Snapshot['config'] | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [planInfo, setPlanInfo] = useState<PlanInfo>({ plan: null, workspace: null });
  const [selected, setSelected] = useState<string | null>(store.get('chiefman.selected'));
  const [view, setView] = useState<'chat' | 'terminal'>('chat');
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  const [panel, setPanel] = useState(false);
  const [hid, setHid] = useState(() => store.get(PANEL_HID) || '');
  const [full, setFull] = useState<string | null>(null);
  const [draftsReady, setDraftsReady] = useState(false);
  const saved = useRef<Record<string, Draft>>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [linger, setLinger] = useState(false);
  // Why a resumed box got "<name>-2", shown at the top of its chat.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [nothing, setNothing] = useState(false);
  const [chats, setChats] = useState<Record<string, ChatState>>({});
  const [overlay, setOverlay] = useState<'resume' | 'switch' | 'clear' | 'rename' | 'close' | 'made' | null>(null);
  // The sidebar row under the mouse, shown as a card after a short wait.
  const [peek, setPeek] = useState<{ name: string; top: number; left: number; hint: string } | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // New Box: an empty conversation until his first message starts the box.
  // name: the name that message gave it, while the box comes up.
  const [newConv, setNewConv] = useState<{ name?: string } | null>(null);
  const newRef = useRef(newConv);
  newRef.current = newConv;
  // Names the app made from his first message since it opened.
  const madeNames = useRef<Set<string>>(new Set());
  // The model and effort the new box starts with; a new key brings his words
  // back into a fresh field.
  const [newPick, setNewPick] = useState({ model: 'claude-opus-5-5', effort: 'xhigh' });
  const [newSeq, setNewSeq] = useState(0);
  const [picking, setPicking] = useState(false);
  // The sheet under the box's name.
  const [more, setMore] = useState(false);
  const closeSheet = useCallback(() => setMore(false), []);
  const [ask, setAsk] = useState<{ title: string; typed: string; answer: (yes: boolean) => void } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [sent, setSent] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const [, setTick] = useState(0);
  const [incoming, setIncoming] = useState<Record<string, { text: string; seq: number }>>({});
  // The Remote Control link just copied, shown under its icon for 4 s.
  const [linkCopied, setLinkCopied] = useState<{ pane: string; url: string } | null>(null);
  // First messages held while their box starts, by box name.
  const [held, setHeld] = useState<Record<string, string>>({});
  // The docked drill panel while it slides shut.
  const [closing, setClosing] = useState(false);
  const rail = useMedia(RAIL);
  // What takes the chat's place: Insights and Settings, from the sidebar foot.
  // Insights (Insights.tsx) keeps its own open state and covers the chat.
  const [insightsOn] = useInsights();
  const page: 'box' | 'insights' = insightsOn ? 'insights' : 'box';
  const setPage = (p: 'box' | 'insights') => showInsights(p === 'insights');
  // Rows swiped away: hidden until they ask again (kept), an ended box on its
  // way out, a box handed back or seen while its undo bar shows.
  const [hidden, setHidden] = useState<Set<string>>(readHidden);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [handing, setHanding] = useState<Set<string>>(new Set());
  const [seenNow, setSeenNow] = useState<Set<string>>(new Set());
  // When each box began to ask, so the sync sign opens the one that waited
  // longest.
  const askSince = useRef<Record<string, number>>({});
  // He clicked a box before the first screen was picked for him.
  const picked = useRef(false);
  const pending = useRef<Record<string, Pending[]>>({});
  const quiet = useRef(new Set<string>());
  const wantSelect = useRef<string | null>(null);
  const wantPane = useRef<string | null>(null);
  // His Drill down click in the chief: the list it had then, and when.
  const drillAsked = useRef<{ id: string | null; at: number } | null>(null);
  const viewing = useRef<string | null>(null);
  const boxesRef = useRef<Box[]>([]);
  boxesRef.current = boxes;

  const asks = drill ? drill.items.filter((i) => !sent[`${drill.id}:${i.n}`]).length : 0;
  // The panel takes room only while something needs him, and for 2 s after
  // his answer to the last item. It opens by itself while he is on the chief:
  // docked from 1180 px, floating below that, unless he hid this list.
  const auto = !!drill && hid !== drill.id;
  const drillShown = (!selected || selected === 'chief') && (panel || auto) && (asks > 0 || linger);
  // A docked panel slides shut instead of vanishing, so the chat glides wide.
  const wasShown = useRef(drillShown);
  useLayoutEffect(() => {
    if (wasShown.current && !drillShown && !narrow) setClosing(true);
    if (drillShown) setClosing(false);
    wasShown.current = drillShown;
  }, [drillShown]);

  const show = (text: string, bad = false) => setToast({ text, bad, id: Date.now() });

  useEffect(() => {
    const off = api().onEvent((ev: HubEvent) => {
      switch (ev.type) {
        case 'phase':
          setInfo({ phase: ev.phase, error: ev.error, restore: ev.restore });
          break;
        case 'boxes':
          setBoxes(ev.boxes);
          if ('restore' in ev) setInfo((i) => ({ ...i, restore: ev.restore ?? null }));
          break;
        case 'draft':
          setIncoming((d) => ({ ...d, [ev.paneId]: { text: ev.text, seq: Date.now() } }));
          break;
        case 'drill':
          setDrill(ev.drill);
          break;
        case 'plan':
          setPlanInfo({ plan: ev.plan, workspace: ev.workspace });
          break;
        case 'notice':
          show(ev.text, !!ev.bad);
          break;
        case 'select':
          wantPane.current = ev.paneId;
          setTick((t) => t + 1);
          break;
        case 'chat-reset':
          setChats((c) => ({ ...c, [ev.paneId]: { items: ev.items, fresh: new Set(), now: ev.now, loaded: true, reset: (c[ev.paneId]?.reset ?? 0) + 1 } }));
          break;
        case 'chat-add': {
          const fresh = new Set(ev.added.map((a) => a.item.id));
          // His message, back from the log, replaces its sent bubble quietly.
          const list = pending.current[ev.paneId] || [];
          for (const a of ev.added) {
            if (a.item.k === 'you' && list.some((p) => !p.skill && sameSent(p.n, norm(a.item.t)))) quiet.current.add(a.item.id);
            if (a.item.k === 'work' && list.some((p) => p.skill && p.n === a.item.t)) quiet.current.add(a.item.id);
          }
          setChats((c) => {
            const prev = c[ev.paneId];
            const items = prev ? [...prev.items] : [];
            for (const { item, after } of ev.added) {
              if (items.some((i) => i.id === item.id)) continue;
              if (after === null) items.unshift(item);
              else {
                const at = items.findIndex((i) => i.id === after);
                if (at < 0) items.push(item);
                else items.splice(at + 1, 0, item);
              }
            }
            return { ...c, [ev.paneId]: { items, fresh, now: ev.now, loaded: true, reset: prev?.reset ?? 0 } };
          });
          break;
        }
      }
    });
    api()
      .init()
      .then((s) => {
        setInfo({ phase: s.phase, error: s.error, restore: s.restore });
        setConfig(s.config);
        setBoxes(s.boxes);
        setDrill(s.drill);
        setPlanInfo({ plan: s.plan, workspace: s.workspace });
      });
    api()
      .drafts()
      .then((d) => {
        saved.current = d || {};
        setDraftsReady(true);
      });
    const clock = setInterval(() => setNow(Date.now()), 20000);
    const mq = window.matchMedia(NARROW);
    // An open panel stays open as the window narrows or widens.
    const onWidth = () => setNarrow(mq.matches);
    mq.addEventListener('change', onWidth);
    return () => {
      off();
      clearInterval(clock);
      mq.removeEventListener('change', onWidth);
    };
  }, []);

  useEffect(() => keepAgentRuns(boxes), [boxes]);

  // Drafts reach the disk 300 ms after the last change.
  function keepDrafts() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => api().saveDrafts(saved.current), 300);
  }

  function setDraftFor(name: string, d: Draft | null) {
    const cur = saved.current[name];
    if (!d && !cur) return;
    if (d && cur && JSON.stringify(d) === JSON.stringify(cur)) return;
    const next = { ...saved.current };
    if (d) next[name] = d;
    else delete next[name];
    saved.current = next;
    keepDrafts();
  }

  // A box removed from the list leaves its draft under its session
  // ("session.<id>"), for New Box. Six are kept, the newest.
  function keepForSession(id: string, d: Draft) {
    const next = { ...saved.current };
    delete next[`session.${id}`];
    next[`session.${id}`] = d;
    const old = Object.keys(next).filter((k) => k.startsWith('session.'));
    for (const k of old.slice(0, Math.max(0, old.length - 6))) delete next[k];
    saved.current = next;
    keepDrafts();
  }

  async function removeEnded(name: string) {
    const d = saved.current[name];
    const r = await api().closeEnded(name);
    if (r.ok && r.session && d) keepForSession(r.session, d);
    return r;
  }

  // A resumed session's box gets that draft once the box shows.
  const adopt = useRef<{ name: string; key: string } | null>(null);
  useEffect(() => {
    const a = adopt.current;
    if (!a || !boxes.some((b) => b.name === a.name)) return;
    adopt.current = null;
    const d = saved.current[a.key];
    if (!d) return;
    if (!saved.current[a.name]) setDraftFor(a.name, d);
    setDraftFor(a.key, null);
  }, [boxes]);

  // A box that is gone takes its draft with it.
  useEffect(() => {
    if (!draftsReady || info.phase !== 'ready' || !boxes.length) return;
    const names = new Set(boxes.map((b) => b.name));
    const gone = Object.keys(saved.current).filter((n) => !n.includes('.') && !names.has(n));
    if (!gone.length) return;
    const next = { ...saved.current };
    for (const n of gone) delete next[n];
    saved.current = next;
    keepDrafts();
  }, [boxes, info.phase, draftsReady]);

  // "Nothing needs you." closes on a click anywhere else, or after 6 s.
  useEffect(() => {
    if (!nothing) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t || !t.closest('.skills')) setNothing(false);
    };
    document.addEventListener('mousedown', away, true);
    const t = setTimeout(() => setNothing(false), 6000);
    return () => {
      document.removeEventListener('mousedown', away, true);
      clearTimeout(t);
    };
  }, [nothing]);

  useEffect(() => {
    if (!linkCopied) return;
    const t = setTimeout(() => setLinkCopied(null), 4000);
    return () => clearTimeout(t);
  }, [linkCopied]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.bad ? 4200 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const p = wantPane.current;
    const hit = p && boxesRef.current.find((b) => b.paneId === p);
    if (hit) {
      setSelected(hit.name);
      setView('chat');
      setNewConv(null);
      wantPane.current = null;
    }
  });

  // A box he just started is shown once it is in the list, unless he is
  // writing the first message of another new box by then.
  useEffect(() => {
    const w = wantSelect.current;
    if (!w || !boxes.some((b) => b.name === w)) return;
    wantSelect.current = null;
    const n = newRef.current;
    if (n && n.name !== w) return;
    setSelected(w);
    setView('chat');
    setNewConv(null);
  }, [boxes]);

  // Ended boxes leave the list: Cmd+K finds them by name. The chief always
  // stays (the sidebar's header is its row), and an ended box stays a row
  // while he reads it. The chief is first, then the newest box: a new one
  // shows at the top.
  const hasText = (name: string) => {
    const d = saved.current[name];
    return !!d && (!!d.text.trim() || d.atts.length > 0 || quotesOf(d.bundle).length > 0);
  };
  const tucked = (b: Box) => !!b.ended && b.name !== 'chief';
  const shown = boxes.filter((b) => !tucked(b) && !hidden.has(b.name) && !gone.has(b.name));
  const listed = [...shown.filter((b) => b.name === 'chief'), ...shown.filter((b) => b.name !== 'chief').reverse()];
  const endedLine = boxes.filter(tucked);

  // A row's state as he sees it: one handed back or seen waits for its
  // undo bar without its tint.
  const sentAtOf = (b: Box) => Math.max(0, ...(b.paneId ? pending.current[b.paneId] || [] : []).map((p) => Number(p.id.slice(1)) || 0));
  function rowOf(b: Box) {
    const r = rowState(b, sentAtOf(b));
    if (r.state === 'asks' && handing.has(b.name)) return { state: null, need: null };
    if (r.state === 'done' && seenNow.has(b.name)) return { state: null, need: r.need };
    return r;
  }
  const asking = boxes.filter((b) => !tucked(b) && !gone.has(b.name) && rowOf(b).state === 'asks');
  for (const b of asking) if (!(b.name in askSince.current)) askSince.current[b.name] = b.need?.at ?? Date.now();
  for (const n of Object.keys(askSince.current)) if (!asking.some((b) => b.name === n)) delete askSince.current[n];
  const firstAsk = () =>
    Object.entries(askSince.current)
      .sort((a, b) => a[1] - b[1])
      .map(([n]) => n)
      .find((n) => boxesRef.current.some((b) => b.name === n));
  const askingKey = asking.map((b) => b.name).join('\n');

  // A hidden row comes back once it asks again.
  useEffect(() => {
    for (const b of asking) if (hidden.has(b.name)) unhide(b.name);
  }, [askingKey]);

  // Seen holds until the box is no longer done.
  useEffect(() => {
    setSeenNow((s) => {
      const keep = [...s].filter((n) => boxes.find((b) => b.name === n)?.tab === 'done');
      return keep.length === s.size ? s : new Set(keep);
    });
  }, [boxes]);

  // The first screen: the box that has asked him longest, else where he
  // left off, else the chief. Picked once its questions have been read.
  const hasBoxes = boxes.length > 0;
  useEffect(() => {
    if (picked.current || !hasBoxes) return;
    const t = setTimeout(() => {
      if (picked.current) return;
      picked.current = true;
      const first = firstAsk();
      if (first) setSelected(first);
    }, 1600);
    return () => clearTimeout(t);
  }, [hasBoxes]);

  // A box renamed outside the app stays the one he looks at.
  const selPane = useRef<string | null>(null);
  const renamed = selected && !boxes.some((b) => b.name === selected) ? boxes.find((b) => b.paneId && b.paneId === selPane.current) : undefined;
  const box = useMemo(
    () => renamed || boxes.find((b) => b.name === selected) || listed.find((b) => b.name === 'chief') || listed[0] || null,
    [boxes, selected, hidden, gone],
  );
  const paneId = box ? box.paneId : null;
  viewing.current = box ? box.name : null;
  if (box && box.name === selected) selPane.current = box.paneId;
  useEffect(() => {
    if (renamed) setSelected(renamed.name);
  }, [renamed?.name]);
  // A command whose answer is a panel shows the terminal until it closes.
  const sentCommand = useAutoTerminal(box ?? undefined, view, setView);

  // Resume, or Resume and send: what he typed in an ended box goes along,
  // the way New Box's first message does, or stays in its field.
  // The text leaves the field for a dim "Waiting to send" bubble until it is
  // sent; if it is not, it goes back to the field.
  async function resumeBox(name: string): Promise<Result> {
    const d = saved.current[name];
    const words = d ? [quoteText(d.bundle), d.text.trim()].filter(Boolean).join('\n\n') : '';
    const text = d ? [words, ...d.atts.map((a) => a.path)].filter(Boolean).join(' ') : '';
    if (text) {
      setDraftFor(name, null);
      setHeld((w) => ({ ...w, [name]: text }));
    }
    const r = await api().startAgain(name, text || undefined);
    setHeld((w) => {
      const next = { ...w };
      delete next[name];
      return next;
    });
    if (r.ok && r.unsent) giveBack(name, r.paneId, r.unsent);
    if (r.ok && r.unsent && r.reason) show(r.reason, true);
    return r;
  }

  async function clearEnded(names: string[]) {
    for (const n of names) await removeEnded(n);
  }

  // A box he picks: the new conversation, if one was open, is left behind
  // (its words stay for the next New Box).
  function goTo(name: string, keepView = false) {
    wantSelect.current = null;
    picked.current = true;
    setNewConv(null);
    setMore(false);
    setPicking(false);
    setPage('box');
    setSelected(name);
    if (hidden.has(name)) unhide(name);
    if (!keepView) setView('chat');
  }

  function keepHidden(next: Set<string>) {
    store.set(HIDDEN, JSON.stringify([...next]));
    return next;
  }
  function unhide(name: string) {
    setHidden((h) => {
      if (!h.has(name)) return h;
      const next = new Set(h);
      next.delete(name);
      return keepHidden(next);
    });
  }
  const without = (s: Set<string>, name: string) => {
    const next = new Set(s);
    next.delete(name);
    return next;
  };
  const withName = (s: Set<string>, name: string) => new Set(s).add(name);

  // Swiped away, the open row hands the chat to the next one.
  function leaveRow(name: string) {
    if (box?.name !== name) return;
    const i = listed.findIndex((b) => b.name === name);
    const next = listed[i + 1] || listed[i - 1];
    if (next) setSelected(next.name);
  }

  // Row swipes. Each offers the undo bar; what reaches a box goes only when
  // the bar ends.
  function hideRow(b: Box) {
    leaveRow(b.name);
    setHidden((h) => keepHidden(withName(h, b.name)));
    offerUndo({ text: `${b.name} hidden until it asks`, run: () => {}, undo: () => unhide(b.name) });
  }
  function removeRow(b: Box) {
    leaveRow(b.name);
    setGone((g) => withName(g, b.name));
    offerUndo({
      text: `Removed ${b.name}`,
      run: () =>
        void removeEnded(b.name).then((r) => {
          setGone((g) => without(g, b.name));
          if (!r.ok) show(r.reason || "Couldn't remove it.", true);
        }),
      undo: () => setGone((g) => without(g, b.name)),
    });
  }
  function handBack(b: Box) {
    setHanding((h) => withName(h, b.name));
    offerUndo({
      text: `Handed back to ${b.name}`,
      run: async () => {
        const p = boxesRef.current.find((x) => x.name === b.name)?.paneId;
        // Its open questions go back by number, as its card's You decide
        // sends them, so the card says "you decide".
        const items = (p && chats[p]?.items) || [];
        const open = askState(items).live;
        const qs = (open && items.find((i) => i.id === open)?.asks) || [];
        const text = qs.length ? [...qs.map((a) => `${a.n}. you decide`), DECIDE_TAIL].join('\n') : YOU_DECIDE;
        const r = p ? await api().send(p, text) : { ok: false, reason: `${b.name} is not running.` };
        setHanding((h) => without(h, b.name));
        if (!r.ok) show(r.ask === 'replace' ? `Something is typed in ${b.name}'s terminal. Open it to hand it back.` : r.reason || 'Not sent.', true);
      },
      undo: () => setHanding((h) => without(h, b.name)),
    });
  }
  function markSeen(b: Box) {
    setSeenNow((s) => withName(s, b.name));
    offerUndo({
      text: `${b.name} seen`,
      run: () => {
        const p = boxesRef.current.find((x) => x.name === b.name)?.paneId;
        if (p) api().seen(p);
      },
      undo: () => setSeenNow((s) => without(s, b.name)),
    });
  }

  // A box named in a reply opens on a click (Markdown.tsx); the cards that
  // type into a box read its state (Typer.ts).
  const here = newConv ? undefined : box?.name;
  const boxLinks = useMemo(() => ({ boxes, here, open: (name: string) => goTo(name) }), [boxes, here]);

  // New Box (and Cmd+N): an empty conversation with the cursor in its field.
  function openNew() {
    setOverlay(null);
    setPicking(false);
    setMore(false);
    setPage('box');
    if (!newConv || newConv.name) {
      setNewPick(lastPick(config));
      setNewConv({});
    }
    setView('chat');
    setTimeout(() => document.getElementById('composer')?.focus(), 0);
  }

  // His first message starts the box, named after what it asks.
  async function startNew(text: string) {
    if (!newRef.current || newRef.current.name) return !!newRef.current && (newRef.current as { text?: string }).text === text;
    const name = inferName(text, boxes.map((b) => b.name));
    const lk = lookFor(name);
    madeNames.current.add(name);
    setNewConv((newRef.current = Object.assign({ name }, { text })));
    startBox({ name, icon: lk.icon, color: lk.color, message: text, model: newPick.model, effort: newPick.effort });
    return true;
  }

  // Cmd+K, Resume an earlier session.
  function resumeSession(r: Recent) {
    const { name, note } = resumeName(r, boxes);
    const lk = lookFor(name);
    setNewConv(null);
    startBox({ name, icon: lk.icon, color: lk.color, message: '', ...lastPick(config), resume: r.id }, note);
  }

  const toggleView = () => setView((v) => (v === 'chat' ? 'terminal' : 'chat'));

  // Cmd+K's "Edit an earlier message" and "Search what you sent" open the
  // message box's own lists.
  const popIn = (kind: 'edit' | 'search' | 'check') => {
    setView('chat');
    setTimeout(() => window.dispatchEvent(new CustomEvent('chiefman:pop', { detail: kind })), 60);
  };

  useEffect(() => {
    if (box) store.set('chiefman.selected', box.name);
  }, [box?.name]);

  // Cmd+K or a sheet put away gives the cursor back to the message field.
  const hadOverlay = useRef(false);
  useEffect(() => {
    const was = hadOverlay.current;
    hadOverlay.current = !!overlay;
    if (!was || overlay) return;
    const t = setTimeout(() => {
      const a = document.activeElement;
      if (!a || a === document.body) document.getElementById('composer')?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [overlay]);

  // His Hide hides this list only, also after a restart.
  function showPanel(open: boolean) {
    setPanel(open);
    const id = open ? '' : drill?.id ?? '';
    setHid(id);
    store.set(PANEL_HID, id);
  }

  // A box whose window closed is still read from its old pane's log.
  const watchId = box ? box.paneId ?? box.lastPane ?? null : null;
  useEffect(() => {
    if (watchId) api().watch(watchId);
  }, [watchId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && full) {
        e.preventDefault();
        setFull(null);
        return;
      }
      if (e.key === 'Escape' && nothing) {
        e.preventDefault();
        e.stopPropagation();
        setNothing(false);
        return;
      }
      // Esc on Insights or Settings goes back to the box.
      if (e.key === 'Escape' && page !== 'box' && !overlay && !ask) {
        if (document.activeElement?.getAttribute('aria-expanded') === 'true') return;
        e.preventDefault();
        e.stopPropagation();
        setPage('box');
        return;
      }
      // Esc leaves a new conversation he has not sent yet: no box is left
      // behind, and his words wait for the next New Box.
      if (e.key === 'Escape' && newConv && !newConv.name && !overlay && !ask && !picking && !more) {
        if (document.activeElement?.getAttribute('aria-expanded') === 'true') return;
        e.preventDefault();
        e.stopPropagation();
        setNewConv(null);
        return;
      }
      // Below 1180 px the panel floats over the chat and stays while he
      // types; Esc on it, or with nothing in focus, puts it away. Esc in its
      // reply field closes only the field.
      const fa = document.activeElement;
      const onPanel = !fa || fa === document.body || (!!fa.closest('.drill') && fa.tagName !== 'INPUT' && fa.tagName !== 'TEXTAREA');
      if (e.key === 'Escape' && narrow && drillShown && !overlay && !ask && onPanel) {
        e.preventDefault();
        e.stopPropagation();
        showPanel(false);
        return;
      }
      // Esc on a menu leaves it, as in the terminal, where Claude allows that.
      // A menu without that (the trust question) gets no Esc at all. Its
      // permission ask denies on Esc only while the message field is empty,
      // which the chat sees to.
      if (e.key === 'Escape' && !e.metaKey && !overlay && !ask && !picking && !more && !newConv && view === 'chat' && box?.paneId && box.menu && !box.menu.perm) {
        if (feedbackBusy()) return;
        const el = document.activeElement;
        if (el && (el.closest('.drill, .qcard-wrap, .quote-bubble, .quote-tray, .find-bar, [data-held]') || el.getAttribute('aria-expanded') === 'true')) return;
        e.preventDefault();
        if (box.menu.esc) api().dismiss(box.paneId).then((r) => !r.ok && r.reason && show(r.reason, true));
        return;
      }
      if (e.key === 'Escape' && !e.metaKey && !overlay && !ask && !picking && !more && !newConv && view === 'chat' && box?.paneId && box.status === 'working') {
        if (feedbackBusy()) return;
        const el = document.activeElement;
        if (el && (el.closest('.drill, .qcard-wrap, .quote-bubble, .quote-tray, .find-bar') || el.getAttribute('aria-expanded') === 'true')) return;
        e.preventDefault();
        api()
          .interrupt(box.paneId)
          .then((r) => r.ok && show(`Interrupted ${box.name}`));
        return;
      }
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      const at = listed.findIndex((b) => b.name === box?.name);
      let next: Box | undefined;
      if (/^[1-9]$/.test(k)) next = listed[Number(k) - 1];
      else if (k === '[' || e.code === 'BracketLeft') next = listed[(at - 1 + listed.length) % listed.length];
      else if (k === ']' || e.code === 'BracketRight') next = listed[(at + 1) % listed.length];
      else if (k === 'n' && !e.shiftKey) {
        e.preventDefault();
        openNew();
        return;
      } else if (k === 'k' && !e.shiftKey) {
        e.preventDefault();
        setOverlay((o) => (o === 'switch' ? null : 'switch'));
        return;
      } else if (k === 't' && !e.shiftKey) {
        e.preventDefault();
        if (!newConv) {
          setPage('box');
          toggleView();
        }
        return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      if (next) goTo(next.name, true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [boxes, box, overlay, view, picking, more, ask, full, narrow, drillShown, nothing, newConv, config, page, hidden, gone]);

  // Asks once, in the app, before typed text of his is replaced.
  function askReplace(name: string, typed: string) {
    return new Promise<boolean>((resolve) => {
      let done = false;
      const answer = (yes: boolean) => {
        if (done) return;
        done = true;
        setAsk(null);
        resolve(yes);
      };
      setAsk({ title: `Something else is typed in ${name}'s terminal. Replace it?`, typed, answer });
    });
  }

  // skill: the quiet line a skill button's run shows until the log has it.
  // answer: his answers from the widgets, shown as one folded line.
  async function sendToBox(text: string, opts: { skill?: string; answer?: boolean } = {}) {
    if (!box || !box.paneId) return false;
    const p = box.paneId;
    const name = box.name;
    const skill = opts.skill;
    // A busy box, or one still on its way up, takes it next: "queued".
    const later = box.status === 'working' || box.status === 'starting' || box.status === 'resuming';
    // A command gets no bubble: the log shows it, or it is one the app hides.
    // A message gets its bubble before delivery ends, and keeps it until the
    // log holds one more copy of the same text than it did now.
    // The bubble shows the text as the log will: secrets masked.
    const id = 'p' + Date.now();
    if (skill) {
      const list = pending.current[p] || [];
      const base = workCount(p, skill) + list.filter((x) => x.skill && x.n === skill).length;
      pending.current[p] = [...list, { id, t: skill, n: skill, base, queued: later, skill: true }];
      setTick((t) => t + 1);
    } else if (!text.startsWith('/')) {
      const shown = await api().mask(text);
      const n = norm(shown);
      const list = pending.current[p] || [];
      const base = youCount(p, n) + list.filter((x) => !x.skill && sameSent(x.n, n)).length;
      pending.current[p] = [...list, { id, t: shown, n, base, queued: later, ...(opts.answer ? { answer: true } : {}) }];
      setTick((t) => t + 1);
    }
    const drop = () => {
      pending.current[p] = (pending.current[p] || []).filter((x) => x.id !== id);
      setTick((t) => t + 1);
    };
    let r = await api().send(p, text);
    if (!r.ok && r.ask === 'replace') {
      // His message shows as sent only once he picks Replace.
      const held = (pending.current[p] || []).find((x) => x.id === id);
      drop();
      if (!(await askReplace(name, r.typed || ''))) return false;
      if (held) {
        pending.current[p] = [...(pending.current[p] || []), held];
        setTick((t) => t + 1);
      }
      r = await api().send(p, text, true);
    }
    if (!r.ok) {
      drop();
      show(r.reason || 'Not sent.', true);
      return false;
    }
    if (r.duplicate) {
      drop();
      return true;
    }
    // A box that came back in a new window got it there: its bubble moves too.
    const to = r.paneId && r.paneId !== p ? r.paneId : p;
    const mine = (pending.current[p] || []).find((x) => x.id === id);
    if (to === p) pending.current[p] = (pending.current[p] || []).map((x) => (x.id === id ? { ...x, queued: !!r.queued } : x));
    else {
      pending.current[p] = (pending.current[p] || []).filter((x) => x.id !== id);
      if (mine) pending.current[to] = [...(pending.current[to] || []), { ...mine, queued: !!r.queued }];
    }
    setTick((t) => t + 1);
    if (text.startsWith('/')) sentCommand(to, text, !!r.queued);
    return true;
  }

  // Answers to the chief's list, one or several, in one message by number;
  // his own words, if any, after them.
  async function sendDrill(list: { n: number; text: string }[], words?: string) {
    if (!list.length && !words) return false;
    const chief = boxes.find((b) => b.name === 'chief');
    const msg = [...list.map((a) => `${a.n}. ${a.text}`), ...(words ? [words] : [])].join('\n');
    let r = await api().sendChief(msg);
    if (!r.ok && r.ask === 'replace') {
      if (!(await askReplace(chief ? chief.name : 'chief', r.typed || ''))) return false;
      r = await api().sendChief(msg, true);
    }
    if (!r.ok) {
      show(r.reason || 'Not sent.', true);
      return false;
    }
    setSent((s) => ({ ...s, ...Object.fromEntries(list.map((a) => [`${drill?.id}:${a.n}`, a.text])) }));
    // The last answer keeps the panel up, in the same render, for 2 s.
    const done = new Set(list.map((a) => a.n));
    if (drill && !drill.items.some((i) => !done.has(i.n) && !sent[`${drill.id}:${i.n}`])) setLinger(true);
    return true;
  }

  // A skill button runs its skill in the open box, as if he typed it there.
  // Drill down in the chief also opens the panel once the new list comes.
  async function runSkill(s: Skill) {
    if (!box?.paneId) return;
    const chiefList = s.name === 'drill-down' && box.name === 'chief';
    if (chiefList) {
      setNothing(false);
      drillAsked.current = { id: drill ? drill.id : null, at: Date.now() };
    }
    const ok = await sendToBox('/' + s.name, { skill: s.label });
    if (!ok && chiefList) drillAsked.current = null;
  }

  function youCount(paneId: string, n: string) {
    const items = chats[paneId]?.items || [];
    return items.filter((i) => i.k === 'you' && sameSent(norm(i.t), n)).length;
  }

  function workCount(paneId: string, t: string) {
    const items = chats[paneId]?.items || [];
    return items.filter((i) => i.k === 'work' && i.t === t).length;
  }

  // Sent bubbles whose message the log now holds are gone.
  function pendingFor(paneId: string) {
    const list = pending.current[paneId] || [];
    const keep = list.filter((x) => (x.skill ? workCount(paneId, x.n) : youCount(paneId, x.n)) <= x.base);
    if (keep.length !== list.length) pending.current[paneId] = keep;
    return keep;
  }

  // A message that did not go in waits in the box's field, after anything
  // he typed there, and is saved like any draft.
  function giveBack(name: string, paneId: string | undefined, text: string) {
    const cur = saved.current[name];
    const full = cur?.text ? `${cur.text}\n${text}` : text;
    setDraftFor(name, { text: full, caret: full.length, atts: cur?.atts ?? [], ...(cur?.bundle ? { bundle: cur.bundle } : {}) });
    const p = paneId ?? boxesRef.current.find((b) => b.name === name)?.paneId;
    if (p) setIncoming((d) => ({ ...d, [p]: { text: full, seq: Date.now() } }));
  }

  function startBox(spec: BoxSpec, note?: string) {
    setOverlay(null);
    store.set(LAST_PICK, JSON.stringify({ model: spec.model, effort: spec.effort }));
    if (note) setNotes((n) => ({ ...n, [spec.name]: note }));
    wantSelect.current = spec.name;
    // A conversation that already has a row comes back in that row.
    const row = spec.resume ? boxes.find((b) => b.session === spec.resume) : undefined;
    if (row) {
      wantSelect.current = null;
      setSelected(row.name);
      setView('chat');
    } else if (spec.resume) adopt.current = { name: spec.name, key: `session.${spec.resume}` };
    // His message shows dim under a start-up question until the box is up.
    const target = row ? row.name : spec.name;
    if (spec.message) setHeld((w) => ({ ...w, [target]: spec.message }));
    api()
      .newBox(spec)
      .finally(() =>
        setHeld((w) => {
          const next = { ...w };
          delete next[target];
          return next;
        }),
      )
      .then((r) => {
        if (r.name && r.name !== spec.name && !r.existing) {
          if (adopt.current?.name === spec.name) adopt.current = { ...adopt.current, name: r.name };
          wantSelect.current = r.name;
          if (boxesRef.current.some((b) => b.name === r.name)) setSelected(r.name);
        }
        if (r.existing && r.name) setSelected(r.name);
        if (r.renamed && r.name) setNotes((n) => ({ ...n, [r.name!]: `${r.renamed} is a different conversation, so this one is ${r.name}.` }));
        // His first message: sent, or put in the box's field.
        if (r.unsent) giveBack(r.name || spec.name, r.paneId, r.unsent);
        // Refused before any window opened: his words go back to New Box.
        if (!r.ok && !r.unsent && !r.paneId && !r.existing && !spec.resume && spec.message) {
          setDraftFor(NEW_BOX, { text: spec.message, caret: spec.message.length, atts: [] });
          if (wantSelect.current === spec.name) wantSelect.current = null;
          setNewSeq((s) => s + 1);
          setNewConv((n) => (n && n.name === spec.name ? {} : n));
        }
        // A box that ended as it started says why above its own ended line.
        if (!r.ok && !r.ended) show(r.reason || "Couldn't start the box.", true);
        else if (r.unsent && r.reason) show(r.reason, true);
      });
  }

  async function switchBox(kind: 'model' | 'effort', value: string) {
    if (!box?.paneId) return;
    setPicking(false);
    const r = await api().switchBox(box.paneId, kind, value);
    if (!r.ok) show(r.reason || 'Not switched.', true);
  }

  // Shift+Tab in the box: the mode under its prompt moves to the next one.
  async function cycleMode() {
    if (!box?.paneId) return;
    const r = await api().cycleMode(box.paneId);
    if (!r.ok) show(r.reason || 'Not changed.', true);
  }

  async function act(kind: 'compact' | 'clear') {
    if (!box?.paneId) return;
    const r = await api().action(box.paneId, kind);
    if (!r.ok) show(r.reason || 'Not sent.', true);
  }

  // Remote Control on or off, from the name's menu or Cmd+K. A click still on
  // its way counts as done.
  const remoteOn = (b: Box) => {
    const going = b.remoteAsk && (b.remoteAsk === 'on') !== b.remote ? b.remoteAsk : null;
    return going ? going === 'on' : b.remote;
  };
  async function toggleRemote(b: Box) {
    if (!b.paneId) return;
    const r = await api().remote(b.paneId, remoteOn(b) ? 'off' : 'on');
    if (!r.ok) show(r.reason || 'Not sent.', true);
  }

  async function interrupt(b: Box) {
    if (!b.paneId) return;
    const r = await api().interrupt(b.paneId);
    if (r.ok) show(`Interrupted ${b.name}`);
  }

  async function rename(name: string) {
    if (!box?.paneId) return;
    const old = box.name;
    const r = await api().rename(box.paneId, name);
    if (!r.ok) return show(r.reason || 'Not renamed.', true);
    setSelected(name);
    const d = saved.current[old];
    if (d) {
      setDraftFor(old, null);
      setDraftFor(name, d);
    }
  }

  // Close box: its Claude stops and its window closes. As with Remove on an
  // ended box, the conversation stays for New Box, with his typed text.
  async function closeLive(b: Box) {
    if (!b.paneId) return;
    const d = saved.current[b.name];
    const r = await api().closeBox(b.paneId);
    if (!r.ok) return show(r.reason || "Couldn't close it.", true);
    if (r.session && d) keepForSession(r.session, d);
  }

  const live = !!box && !!box.paneId && box.status !== 'off' && box.status !== 'starting' && box.status !== 'resuming' && box.status !== 'failed';
  // Its name still is the one the app made: it has not replied yet.
  const fresh = !!box && madeNames.current.has(box.name) && !box.said;
  // Compact keeps the conversation, so it runs at once; Clear and Close ask.
  const boxActions: Action[] =
    box && live
      ? [
          { label: 'Rename', run: () => setOverlay('rename') },
          { label: 'Compact', run: () => void act('compact') },
          { label: 'Clear', run: () => setOverlay('clear') },
          ...(box.name !== 'chief' ? [{ label: 'Close box', run: () => setOverlay('close') }] : []),
          { label: remoteOn(box) ? 'Turn Remote Control off' : 'Turn Remote Control on', run: () => void toggleRemote(box) },
          ...(box.remote ? [{ label: 'Copy Remote Control link', run: () => void remoteLink(box) }] : []),
        ]
      : [];
  // An ended box: Resume (and send what he typed), or Remove.
  const endedActions: Action[] = box?.ended
    ? [
        ...(box.ended.start
          ? [{ label: hasText(box.name) ? 'Resume and send' : 'Resume', run: () => void resumeBox(box.name).then((r) => !r.ok && show(r.reason || "Couldn't resume it.", true)) }]
          : []),
        { label: 'Remove', run: () => void removeEnded(box.name).then((r) => !r.ok && show(r.reason || "Couldn't remove it.", true)) },
      ]
    : [];
  // The chief has no pill to say it under, so it says it in a toast.
  const remoteLink = (b: Box) =>
    copyLink(b, (t) => show(t, true)).then((url) => {
      if (!url || !b.paneId) return;
      if (b.name === 'chief') show('Link copied');
      else setLinkCopied({ pane: b.paneId, url });
    });
  // The menu a click on the box's name opens.
  // A row he rests the mouse on shows its card after a short wait (100 ms,
  // the longest any hover waits); moving on takes it away.
  function showPeek(name: string, el: HTMLElement, hint: string) {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => {
      const r = el.getBoundingClientRect();
      setPeek({ name, hint, left: r.right + 10, top: Math.max(8, Math.min(r.top - 4, window.innerHeight - 240)) });
    }, 100);
  }
  function hidePeek() {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = null;
    setPeek(null);
  }
  const peekBox = peek ? listed.find((b) => b.name === peek.name) || (box?.name === peek.name ? box : undefined) : undefined;

  const boxPane = box ? box.paneId ?? box.lastPane ?? null : null;
  const made: Action[] = boxPane && chats[boxPane]?.items.length ? [{ label: 'Made in this box', run: () => setOverlay('made') }] : [];
  // The name's sheet keeps Rename and Close box; everything else is in Cmd+K.
  const sheetActions: SheetAction[] =
    box && live
      ? [
          { label: 'Rename', icon: 'pen', run: () => setOverlay('rename') },
          ...(box.name !== 'chief' ? [{ label: 'Close box', icon: 'close', run: () => setOverlay('close') }] : []),
        ]
      : [];
  const boxMore: Action[] = [...boxActions, ...made, ...endedActions];

  // His answer to the last card: the docked panel stays, with "Nothing needs
  // you", until he hides it. A floating one shows that for 2 s, then folds
  // away, and opens again only on his click.
  useEffect(() => {
    if (asks > 0) {
      setLinger(false);
      setNothing(false);
      return;
    }
    if (linger && !narrow) return;
    if (linger) {
      const t = setTimeout(() => {
        setLinger(false);
        if (narrow) setPanel(false);
      }, 2000);
      return () => clearTimeout(t);
    }
    if (narrow) setPanel(false);
  }, [asks, narrow]);

  // The list his Drill down click asked the chief for: the panel opens with
  // it. With nothing for him, he is told so, if he is still on the chief.
  useEffect(() => {
    const w = drillAsked.current;
    if (!w || !drill || drill.id === w.id) return;
    drillAsked.current = null;
    if (Date.now() - w.at > 20 * 60000) return;
    if (drill.items.length) showPanel(true);
    else if (viewing.current === 'chief') setNothing(true);
  }, [drill?.id]);
  const meter = box && live ? meterOf(box) : '';
  // The open box's state: its word in the top bar and the wash behind.
  const headState = box && !newConv ? rowOf(box).state : null;
  // A box at its limit says how long until the full limit resets.
  const spent = (planInfo.plan || []).find((l: Limit) => l.pct >= 99.5 && l.resets != null);
  const limitLeft = spent && spent.resets != null ? until(spent.resets, now) : null;
  // The foot's bars: session and week always (empty when the plan names
  // none), a model's own limit only once it is nearly spent.
  const footBars: Limit[] = [
    ...['session', 'week'].map((label) => (planInfo.plan || []).find((l) => l.label === label) || { label, pct: 0, resets: null }),
    ...(planInfo.plan || []).filter((l) => l.label !== 'session' && l.label !== 'week' && l.pct >= 80),
  ];
  // The plan's limits in words, for the model picker.
  const planLines = (planInfo.plan || []).map((l) => `${planLabel(l.label)} ${Math.round(l.pct)}%${l.resets != null ? ` · ${until(l.resets, now)} left` : ''}`);
  // A skill the open box cannot run has no button.
  const skills: Skill[] = live ? SKILLS.filter((s) => box!.skills?.includes(s.name)) : [];
  const waiting = info.restore ? boxes.find((b) => b.menu) : undefined;
  const at = listed.findIndex((b) => b.name === box?.name);
  const step = (d: number) => listed.length && goTo(listed[(at + d + listed.length) % listed.length].name, true);

  const [feedback, toggleFeedback, pinCount] = useFeedbackSwitch();
  // A pin's page is "/" and its box's name.
  function openPinned(route: string) {
    const name = route.replace(/^\/+/, '').split(/[?#]/)[0];
    if (!name) return;
    if (boxes.some((b) => b.name === name)) goTo(name);
    else show(`${name} is gone`, true);
  }

  // Cmd+K: every action the app has, with its shortcut. Box actions only
  // while a box (not a new conversation) is open.
  const onBox = !!box && !newConv;
  const paletteActions: Action[] = [
    { label: 'New box', hint: '⌘N', run: openNew },
    { label: 'Resume an earlier session', run: () => setOverlay('resume') },
    ...(onBox ? boxMore : []),
    ...(onBox && live && box!.modelName
      ? [
          {
            label: 'Model and effort',
            run: () => {
              setView('chat');
              setPicking(true);
            },
          },
        ]
      : []),
    ...(onBox && live && box!.mode ? [{ label: 'Next mode', hint: '⇧⇥', run: () => void cycleMode() }] : []),
    ...(onBox && live && box!.status === 'working' ? [{ label: 'Interrupt', hint: 'Esc', run: () => void interrupt(box!) }] : []),
    ...(onBox && live && box!.status !== 'working' && !box!.menu && (box!.tab === 'waiting' || !!box!.live) ? [{ label: 'Check now', run: () => popIn('check') }] : []),
    ...(onBox ? skills.map((s) => ({ label: s.label, run: () => void runSkill(s) })) : []),
    ...(onBox && box!.name === 'chief' && asks > 0 && !drillShown ? [{ label: 'Show the drill-down', run: () => showPanel(true) }] : []),
    ...(drillShown ? [{ label: 'Hide the drill-down', run: () => showPanel(false) }] : []),
    ...(onBox && live ? [{ label: 'Edit an earlier message', hint: 'Esc Esc', run: () => popIn('edit') }] : []),
    ...(onBox && live ? [{ label: 'Search what you sent', hint: '⌃R', run: () => popIn('search') }] : []),
    ...(onBox && box!.paneId ? [{ label: view === 'chat' ? 'Terminal' : 'Chat', hint: '⌘T', run: toggleView }] : []),
    ...(listed.length > 1 ? [{ label: 'Next box', hint: '⌘]', run: () => step(1) }, { label: 'Previous box', hint: '⌘[', run: () => step(-1) }] : []),
    ...(endedLine.length
      ? [{ label: endedLine.length === 1 ? 'Remove the ended box' : `Remove the ${endedLine.length} ended boxes`, run: () => void clearEnded(endedLine.map((b) => b.name)) }]
      : []),
    { label: feedback ? 'Feedback pins off' : 'Feedback pins', run: toggleFeedback },
    { label: 'Insights', hint: '⌘I', run: () => setPage('insights') },
    { label: 'Settings', hint: '⌘,', run: openSettings },
  ];
  const hints: Record<string, string> = Object.fromEntries(listed.slice(0, 9).map((b, i) => [b.name, `⌘${i + 1}`]));

  const chief = listed.find((b) => b.name === 'chief');
  const chiefOn = !newConv && page === 'box' && box?.name === 'chief';
  const chiefState = chief ? rowOf(chief).state : null;
  // The rows: every listed box but the chief. A box he just started shows at
  // once, at the top; an ended box he reads is last.
  const newName = newConv?.name;
  const rows = [
    ...(newName && !boxes.some((b) => b.name === newName) ? [{ ...NEW_ROW, name: newName }] : []),
    ...listed.filter((b) => b.name !== 'chief'),
    ...(box && tucked(box) && !newConv ? [box] : []),
  ];

  // The skill buttons, grey chips inside the message box: things he asks the
  // box, so they sit where he types.
  const skillRow =
    skills.length > 0 ? (
      <span className="skills" role="group" aria-label="Skills">
        {skills.map((s) => {
          // The chief's own list fills the panel; its count shows here.
          const chiefList = s.name === 'drill-down' && box!.name === 'chief';
          return (
            <Fragment key={s.name}>
              <button
                className={'skill-btn' + (chiefList && (drillShown || nothing) ? ' on' : '')}
                title={`Runs ${s.name} in ${box!.name}`}
                onClick={() => runSkill(s)}
              >
                {s.label}
              </button>
            </Fragment>
          );
        })}
        {nothing && (
          <div className="nothing-pop rise" role="status">
            Nothing needs you.
          </div>
        )}
      </span>
    ) : null;

  let body;
  // A box whose window closed has no pane, but keeps its chat and draft. Its
  // chat keeps the old pane's key, so the field keeps his text and focus.
  const shownPane = box ? box.paneId ?? box.lastPane ?? null : null;
  // The chief's lists fold to one line each once all of it is answered.
  // While some of the newest needs him the panel is the one place: the list
  // hides in the chat, or folds to a line that shows the panel he hid. Only
  // the newest list shows at all; an older one is hidden (an empty fold). A
  // list that never had items stays plain text. A reply's questions block
  // leaves its card to the panel; the reply's text stays (no fold label).
  const folds: Record<string, string> = {};
  if (box && box.name === 'chief' && drill) {
    for (const [id, kind] of Object.entries(drill.folds || {})) folds[id] = kind === 'answered' ? 'Drill-down · all answered' : 'Earlier drill-down';
    if (asks > 0 || (drill.total ?? 0) > 0) folds[drill.id] = 'Drill-down';
    const lists = ((shownPane && chats[shownPane]?.items) || []).filter((i) => i.id in folds || i.id === drill.id);
    for (const i of lists.slice(0, -1)) if (i.id in folds) folds[i.id] = '';
    for (const id of (drill as Drill & { cards?: string[] }).cards || []) folds[id] = undefined as unknown as string;
  }
  // Inside the message box, right of the skills: the mode when it is not the
  // usual one, then the model and effort, whose picker also says what the
  // box cost and how full its context is.
  const boxTools =
    box && live && box.modelName ? (
      <>
        {box.mode && !USUAL_MODE.test(box.mode) && (
          <button className={'tool-pill mode' + (/plan/i.test(box.mode) ? ' plan' : '')} onClick={cycleMode} title="Next mode  ⇧⇥">
            {box.mode}
          </button>
        )}
        <span className="model-wrap">
          <button className={'tool-pill' + (picking ? ' open' : '')} onClick={() => setPicking(!picking)} aria-label="Model and effort" disabled={!!box.switching}>
            {box.switching && !box.switching.asking ? (
              'Switching…'
            ) : (
              <>
                {box.modelName}
                {box.effort ? ` · ${box.effort}` : ''}
                <Chevron />
              </>
            )}
          </button>
          {picking && <Picker meter={meter} plan={planLines} model={box.model} effort={box.effort} mode={box.mode ?? DEFAULT_MODE} onMode={cycleMode} onPick={switchBox} onClose={() => setPicking(false)} />}
        </span>
      </>
    ) : null;
  // A new box starts on the model and effort he picked last; the picker
  // changes them before his first message.
  const newTools = (
    <span className="model-wrap">
      <button className={'tool-pill' + (picking ? ' open' : '')} onClick={() => setPicking(!picking)} aria-label="Model and effort">
        {modelLabel(newPick.model)} · {newPick.effort}
        <Chevron />
      </button>
      {picking && <Picker plan={planLines} model={newPick.model} effort={newPick.effort} onPick={(k, v) => setNewPick((p) => ({ ...p, [k]: v }))} onClose={() => setPicking(false)} />}
    </span>
  );

  // The chief with nothing open in the drill-down and no conversation yet
  // rests: the hammock and what the boxes do now. Its chat shows instead
  // once anything is in it (styles.css checks the chat is empty).
  const chiefChat = box && box.name === 'chief' && shownPane ? chats[shownPane] : undefined;
  const chiefRests =
    page === 'box' && !newConv && view === 'chat' && draftsReady && !!chiefChat?.loaded && !chiefChat.items.length && asks === 0 && !drillShown && !closing;

  // The view switch. Insights (Insights.tsx) lies over it while open.
  if (newConv && draftsReady) {
    const named = newConv.name;
    const pseudo: Box = { ...NEW_ROW, name: named || '', status: named ? 'starting' : 'idle', model: newPick.model, effort: newPick.effort };
    body = (
      <ChatView
        key={'new:' + newSeq}
        box={pseudo}
        chat={NO_CHAT}
        pending={[]}
        quiet={quiet.current}
        folds={{}}
        incoming={undefined}
        initial={saved.current[NEW_BOX]}
        attachDir={config?.attachDir ?? ''}
        onTaken={() => {}}
        onDraft={(d) => setDraftFor(named || NEW_BOX, d)}
        onRemove={async () => ({ ok: false })}
        onResume={async () => ({ ok: false })}
        waiting={named ? held[named] : undefined}
        onOpen={setFull}
        onSend={startNew}
        onLost={() => {}}
        onError={(t) => show(t, true)}
        tools={named ? null : newTools}
      />
    );
  } else if (!box || (!box.paneId && box.status !== 'ended')) {
    body = (
      <div className="chat">
        <div className="empty">
          {info.phase === 'error' ? (
            <>
              <h2>tmux is out of reach</h2>
              {info.error}
            </>
          ) : (
            'Connecting…'
          )}
        </div>
      </div>
    );
  } else if (view === 'terminal' && box.paneId) {
    body = <TerminalView key={box.paneId} paneId={box.paneId} />;
  } else if (!draftsReady) {
    body = <div className="chat" />;
  } else {
    body = (
      <ChatView
        key={shownPane ?? `ended:${box.name}`}
        box={box}
        chat={shownPane ? chats[shownPane] : undefined}
        pending={shownPane ? pendingFor(shownPane) : []}
        quiet={quiet.current}
        folds={folds}
        incoming={box.paneId ? incoming[box.paneId] : undefined}
        initial={saved.current[box.name] ?? (adopt.current?.name === box.name ? saved.current[adopt.current.key] : undefined)}
        attachDir={config?.attachDir ?? ''}
        onTaken={() => {
          const p = box.paneId!;
          setIncoming((d) => {
            const next = { ...d };
            delete next[p];
            return next;
          });
        }}
        onDraft={(d) => setDraftFor(box.name, d)}
        onRemove={() => removeEnded(box.name)}
        onResume={() => resumeBox(box.name)}
        note={notes[box.name]}
        waiting={held[box.name]}
        onOpen={setFull}
        onSend={sendToBox}
        onLost={(t) => giveBack(box.name, undefined, t)}
        onError={(t) => show(t, true)}
        foot={skillRow}
        tools={boxTools}
        onFold={(id) => {
          if (!drill || id !== drill.id || asks === 0 || drillShown) return false;
          showPanel(true);
          return true;
        }}
        foldTip={(id) => (drill && id === drill.id && asks > 0 && !drillShown ? 'Show it to answer' : undefined)}
        foldCard={(id, more) => (drill && id === drill.id ? <DrillCard drill={drill} asks={asks} shown={drillShown} onShow={() => showPanel(true)} onMore={more} /> : null)}
      />
    );
  }

  return (
    <div className="app">
      <nav className="nav" aria-label="Sidebar">
        {/* The window's lights sit at the left; New box at the right. */}
        <div className="nav-top">
          <GlassButton icon="plus" label="New box" keys="⌘N" className="new-btn" onClick={openNew} />
        </div>
        {/* The header is the chief's row: a click opens it, and it pops as
            the white card while it is open. */}
        <div className={'nav-brand' + (chiefOn ? ' on' : '')}>
          <button
            className="brand-btn"
            disabled={!chief}
            aria-label="Chief"
            aria-current={chiefOn || undefined}
            onClick={() => {
              hidePeek();
              goTo('chief');
            }}
            onMouseEnter={rail && chief ? (e) => showPeek('chief', e.currentTarget, hints.chief || '') : undefined}
            onMouseLeave={rail ? hidePeek : undefined}
          >
            <span className="brand-logo">
              <Logo size={26} />
              {/* The chief's own state, while another box is open. */}
              {chiefState && !chiefOn && <span className={'dot brand-dot' + stateClass(chiefState)} role="img" aria-label={STATE_WORD[chiefState]} />}
            </span>
            <span className="brand-name">chiefman</span>
          </button>
          <SyncSign
            restore={info.restore}
            phase={info.phase}
            waiting={waiting ? waiting.name : null}
            asks={asking.length}
            onNext={() => {
              const n = firstAsk();
              if (n) goTo(n);
            }}
          />
        </div>
        <div className="nav-list">
          {rows.map((b) => {
            const on = page === 'box' && (newConv ? b.name === newName : box?.name === b.name);
            const { state, need } = rowOf(b);
            const line = lineOf(b, need, limitLeft);
            const cost = costOf(b);
            const ended = b.status === 'ended' || !!b.ended;
            const off = b.status === 'off' || b.status === 'failed' || ended;
            const key = hints[b.name] || '';
            // Right: hand its ask back, or seen once done. Left: hide it until
            // it asks again, or remove an ended box.
            const right: SwipeSide | null =
              state === 'asks' && !b.menu && b.paneId
                ? { label: 'You decide', icon: 'tick', color: 'var(--done-text)', run: () => handBack(b) }
                : state === 'done' && b.paneId
                  ? { label: 'Seen', icon: 'tick', color: 'var(--done-text)', run: () => markSeen(b) }
                  : null;
            const left: SwipeSide | null = ended
              ? { label: 'Remove', icon: 'trash', color: 'var(--limit)', run: () => removeRow(b) }
              : b.id !== 'new'
                ? { label: 'Hide', icon: 'hide', color: 'var(--t2)', run: () => hideRow(b) }
                : null;
            return (
              <Swipe key={b.id} className="row-swipe" right={right} left={left}>
                <button
                  className={'row' + (on ? ' on' : '') + (off ? ' off' : '') + stateClass(state)}
                  onClick={() => {
                    hidePeek();
                    if (b.id !== 'new') goTo(b.name);
                  }}
                  onMouseEnter={rail ? (e) => showPeek(b.name, e.currentTarget, key) : undefined}
                  onMouseLeave={rail ? hidePeek : undefined}
                  aria-label={rail ? b.name : undefined}
                >
                  <Avatar key={state ?? 'idle'} box={state === b.tab ? b : { ...b, tab: state }} />
                  <span className="txt">
                    <span className="top">
                      <span className="name">{b.name}</span>
                      {state && <Word state={state} />}
                      {/* What it cost and its key, on hover. */}
                      {(cost || key) && (
                        <span className="row-more">
                          {cost}
                          {key && <kbd className="row-key">{key}</kbd>}
                        </span>
                      )}
                    </span>
                    {line && (
                      <span className="bot">
                        <span className="pv">{line}</span>
                        {state === 'working' && b.since && <Since since={b.since} />}
                      </span>
                    )}
                  </span>
                </button>
              </Swipe>
            );
          })}
        </div>
        <div style={{ flex: 1 }} />
        <div className="nav-foot">
        {/* The plan's session and week, a thin bar each; a model's own limit
            joins them from 80% (the model picker says it always). How much
            shows on hover and at rest from 80%; the time left to its reset
            is in its hover title. */}
        {planInfo.plan && (
          <div className="usage" role="group" aria-label="Plan usage">
            {footBars.map((l) => {
              const pct = `${Math.round(l.pct)}%`;
              const said = `${pct}${l.resets != null ? ` · ${until(l.resets, now)} left` : ''}`;
              const high = l.pct >= 80;
              return (
                <div key={l.label} className={'u' + (high ? ' high' : '') + (l.pct >= 99.5 ? ' full' : '')} title={said}>
                  <b>{planLabel(l.label)}</b>
                  <div className="u-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.pct)} aria-label={`${planLabel(l.label)}: ${said}`}>
                    {/* Any share above none shows, at least as a dot. */}
                    {l.pct > 0 && <i style={{ width: `max(3px, ${Math.min(100, l.pct)}%)` }} />}
                  </div>
                  <span className="u-num">{pct}</span>
                </div>
              );
            })}
          </div>
        )}
        <div className="foot-row">
          {/* The folder his boxes work in, as a small tag; in the machine's
              workspace colour where one is set, as on the tab bar. */}
          {config?.workdir && (
            <div
              className="ws"
              title={planInfo.workspace ? `Working folder · ${planInfo.workspace.name}` : 'Working folder'}
              style={planInfo.workspace ? ({ '--ws': planInfo.workspace.colour } as CSSProperties) : undefined}
            >
              {config.workdir}
            </div>
          )}
          <div className="foot-btns">
            <GlassButton icon="insights" label="Insights" keys="⌘I" up on={page === 'insights'} onClick={() => showInsights()} />
            <GlassButton icon="pin" label={feedback ? 'Feedback pins are on' : 'Feedback pins'} up on={feedback} onClick={toggleFeedback} data-count={pinCount || undefined} />
            <GlassButton icon="gear" label="Settings" keys="⌘," up onClick={openSettings} />
          </div>
        </div>
        </div>
      </nav>

      <main className="main" style={{ '--wash-c': page === 'box' && headState ? `var(--${headState})` : 'transparent' } as CSSProperties}>
        {/* A slim bar: the box's name and its state word, and one glass pill
            on the right. Insights and Settings keep only the strip that
            moves the window. */}
        <header className="head">
          {page === 'box' && (
            <>
              <div className="head-name">
                {newConv ? (
                  <span className="name-new">
                    {newConv.name || 'New box'}
                    {newConv.name && <Icon name="pen" />}
                  </span>
                ) : box ? (
                  <>
                    {/* A click opens the box's sheet; a double-click renames.
                        A name the app just made is grey with a pencil: a
                        click edits it. */}
                    <button
                      className={'name-btn' + (more ? ' open' : '') + (fresh ? ' fresh' : '')}
                      onClick={(e) => {
                        if (e.detail > 1) return;
                        if (fresh && live) setOverlay('rename');
                        else setMore(!more);
                      }}
                      onDoubleClick={() => {
                        if (!live) return;
                        setMore(false);
                        setOverlay('rename');
                      }}
                      aria-haspopup="dialog"
                      aria-expanded={more}
                    >
                      {box.name === 'chief' ? 'Chief' : box.name}
                      {fresh && <Icon name="pen" />}
                    </button>
                    {headState && <Word state={headState} since={box.since} left={limitLeft} />}
                    {/* What it cost and how full its context is, always, quiet. */}
                    {meter && (
                      <span className="head-meter" title={meter} aria-label={meter}>
                        <ContextRing box={box} />
                        {costOf(box)}
                      </span>
                    )}
                    {more && <BoxSheet box={box} items={(boxPane && chats[boxPane]?.items) || []} boxes={boxes} actions={sheetActions} onClose={closeSheet} />}
                  </>
                ) : null}
              </div>
              <div className="head-right">
                {/* The chief has no pill: Cmd+K holds its Remote Control and
                    its terminal (⌘T). */}
                {box && box.paneId && !newConv && box.name !== 'chief' && (
                  <GlassPill label="Remote Control and terminal">
                    {live && (
                      <RemoteButton
                        box={box}
                        copied={linkCopied && linkCopied.pane === box.paneId ? linkCopied.url : null}
                        onCopied={(url) => setLinkCopied(url && box.paneId ? { pane: box.paneId, url } : null)}
                        onError={(t) => show(t, true)}
                      />
                    )}
                    <button
                      className="icon-btn tip view-btn"
                      onClick={toggleView}
                      aria-label={view === 'chat' ? 'Terminal' : 'Chat'}
                      data-tip={view === 'chat' ? 'Terminal  ⌘T' : 'Chat  ⌘T'}
                    >
                      <Icon name={view === 'chat' ? 'terminal' : 'chat'} />
                    </button>
                  </GlassPill>
                )}
              </div>
            </>
          )}
        </header>
        <Insights at={newConv ? 'new' : box?.name ?? ''} />

        {toast && (
          <div className="toast" key={toast.id} role="status">
            {toast.bad ? <span className="bang">!</span> : <Check />}
            {toast.text}
          </div>
        )}

        <BoxLinks.Provider value={boxLinks}>{body}</BoxLinks.Provider>
        {chiefRests && (
          <ChiefRest
            boxes={listed.filter((b) => b.name !== 'chief').map((b) => ({ name: b.name, state: rowOf(b).state }))}
            onOpen={goTo}
          />
        )}
        <UndoBar />

        {overlay === 'resume' && <ResumeList boxes={boxes} onPick={resumeSession} onClose={() => setOverlay(null)} />}
        {overlay === 'switch' && (
          <Palette boxes={boxes} hints={hints} actions={paletteActions} onClose={() => setOverlay(null)} onPick={(b) => goTo(b.name)} />
        )}
        {overlay === 'clear' && box && (
          <Confirm
            title={`Clear ${box.name}?`}
            body="A fresh conversation starts. Cmd+K brings the old one back."
            yes="Clear"
            ending
            onYes={() => void act('clear')}
            onClose={() => setOverlay(null)}
          />
        )}
        {overlay === 'close' && box && (
          <Confirm
            title={`Close ${box.name}?`}
            body="Its Claude stops and the box goes away. Cmd+K brings it back."
            yes="Close box"
            ending
            onYes={() => void closeLive(box)}
            onClose={() => setOverlay(null)}
          />
        )}
        {ask && (
          <Confirm title={ask.title} body="That text goes away, and your message is sent." quote={ask.typed} yes="Replace" ending onYes={() => ask.answer(true)} onClose={() => ask.answer(false)} />
        )}
        {overlay === 'rename' && box && (
          <RenameSheet box={box} taken={boxes.map((b) => b.name)} onRename={rename} onClose={() => setOverlay(null)} />
        )}
        {overlay === 'made' && box && (
          <MadeSheet
            name={box.name}
            paneId={boxPane}
            made={madeOf(chats[boxPane ?? '']?.items || [], openQuestions(chats[boxPane ?? '']?.items || []))}
            onJump={(id) => {
              setOverlay(null);
              setView('chat');
              setTimeout(() => window.dispatchEvent(new CustomEvent('cm-jump', { detail: id })), 60);
            }}
            onClose={() => setOverlay(null)}
          />
        )}
        {full && (
          <div className="lightbox" role="dialog" aria-label="Picture" onClick={() => setFull(null)}>
            <img src={full} alt="" />
          </div>
        )}
      </main>

      {drillShown && narrow && <DrillPanel drill={drill} sent={sent} floating onSend={sendDrill} onClose={() => showPanel(false)} />}
      {(drillShown || closing) && !narrow && (
        <div className={'drill-dock' + (drillShown ? '' : ' closing')} onAnimationEnd={(e) => e.target === e.currentTarget && !drillShown && setClosing(false)}>
          <DrillPanel drill={drill} sent={sent} floating={false} onSend={sendDrill} onClose={() => showPanel(false)} />
        </div>
      )}
      {peek && peekBox && <Peek box={peekBox} top={peek.top} left={peek.left} hint={peek.hint} />}
      {feedback && <Feedback route={box && !newConv ? '/' + box.name : '/'} onNavigate={openPinned} />}
      <Scenes boxes={listed} info={info} newBox={!!newConv && !newConv.name} onOpen={goTo} />
    </div>
  );
}

// What the boxes do now, by state, in the order he acts on them.
const REST_ORDER: (State | 'idle')[] = ['asks', 'working', 'waiting', 'limit', 'compacting', 'done', 'idle'];
const restWord = (s: State | 'idle', n: number) =>
  s === 'asks' ? (n === 1 ? 'asks you' : 'ask you') : s === 'limit' ? 'at limit' : s === 'idle' ? 'idle' : s;

// The chief at rest: the hammock, "Nothing needs you", and one line on what
// the boxes do now ("3 working · 1 waiting"); each part opens the first box
// in it. It lies over the chat's empty middle, measured, so the message box
// stays where it is.
function ChiefRest({ boxes, onOpen }: { boxes: { name: string; state: State | null }[]; onOpen: (name: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const m = ref.current?.parentElement;
    if (!m) return;
    let chat: Element | null = null;
    const measure = () => {
      const c = m.querySelector(':scope > .chat');
      if (c !== chat) {
        if (chat) sized.unobserve(chat);
        chat = c;
        if (c) sized.observe(c);
      }
      if (!c) return setAt(null);
      const mr = m.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      setAt({ top: r.top - mr.top, left: r.left - mr.left, width: r.width, height: r.height });
    };
    const sized = new ResizeObserver(measure);
    sized.observe(m);
    const moved = new MutationObserver(measure);
    moved.observe(m, { childList: true });
    measure();
    return () => {
      sized.disconnect();
      moved.disconnect();
    };
  }, []);
  const groups = REST_ORDER.map((s) => ({ s, list: boxes.filter((b) => (b.state ?? 'idle') === s) })).filter((g) => g.list.length);
  const asking = groups.find((g) => g.s === 'asks')?.list.length ?? 0;
  // The drawing (240 by 165) only where it fits whole above the words.
  const roomy = !!at && at.height >= 340;
  return (
    <div ref={ref} className="chief-rest" style={at ?? { visibility: 'hidden' }}>
      {roomy && <Drawing name="hammock" className="cr-art" />}
      <h2 className="cr-title">{asking ? `${asking} ${asking === 1 ? 'box needs' : 'boxes need'} you` : 'Nothing needs you'}</h2>
      <div className="cr-line">
        {groups.length ? (
          groups.map((g, i) => (
            <Fragment key={g.s}>
              {i > 0 && <span className="cr-sep">·</span>}
              <button
                type="button"
                className="cr-part"
                style={{ '--c': g.s === 'idle' ? 'var(--t3)' : `var(--${g.s})` } as CSSProperties}
                title={`Open ${g.list[0].name}`}
                onClick={() => onOpen(g.list[0].name)}
              >
                <i className="cr-dot" />
                {g.list.length} {restWord(g.s, g.list.length)}
              </button>
            </Fragment>
          ))
        ) : (
          <span>No other boxes yet. ⌘N starts one.</span>
        )}
      </div>
    </div>
  );
}

const CONNECTED = 'All boxes connected';

// The first run (Onboarding.tsx) covers the sidebar until it sets this key.
const firstRunShows = () => {
  try {
    return localStorage.getItem('chiefman.welcomed') !== '1';
  } catch {
    return false;
  }
};

// The sign beside the logo. It turns while boxes come back (a box whose
// question holds the others up shows as the count instead), then says "All
// boxes connected" in the name's place for 3 s (once he has landed, on a
// first run), then goes. While boxes ask him, it is an orange count; a click
// opens the one that asked first. When the last ask is answered it says
// "All quiet" for 3 s.
function SyncSign({
  restore,
  phase,
  waiting,
  asks,
  onNext,
}: {
  restore: PhaseInfo['restore'];
  phase: PhaseInfo['phase'];
  waiting: string | null;
  asks: number;
  onNext: () => void;
}) {
  const restoring = !!restore || phase === 'starting' || phase === 'restoring';
  const [said, setSaid] = useState<string | null>(null);
  const [owed, setOwed] = useState(false);
  const was = useRef({ restoring, asks });
  useEffect(() => {
    const w = was.current;
    if (w.restoring && !restoring && phase !== 'error') setOwed(true);
    else if (w.asks > 0 && asks === 0) setSaid('All quiet');
    was.current = { restoring, asks };
  }, [restoring, asks, phase]);
  useEffect(() => {
    if (!owed) return;
    const say = () => {
      if (firstRunShows()) return false;
      setOwed(false);
      setSaid(CONNECTED);
      return true;
    };
    if (say()) return;
    const t = setInterval(say, 250);
    return () => clearInterval(t);
  }, [owed]);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(t);
  }, [said]);
  if (restoring && !(waiting && asks > 0))
    return (
      <span className="sync" role="status" title={restore ? restore.label : undefined}>
        <Spinner />
        {restore ? `${restore.done} of ${restore.total}` : ''}
      </span>
    );
  if (!restoring && said && (said === CONNECTED || asks === 0))
    return (
      <span className="sync said" role="status">
        <Check snap />
        {said}
      </span>
    );
  if (asks > 0)
    return (
      <button className="sync-ask tip" data-tip={waiting ? `${waiting} needs you` : 'Open the one that asked first'} onClick={onNext} aria-label={`${asks} ask`}>
        {asks}
        {/* The narrow sidebar shows the count alone, as a badge on the logo. */}
        <span className="ask-word"> ask</span>
      </button>
    );
  return null;
}
