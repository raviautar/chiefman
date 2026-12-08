import { isValidElement, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKey, type ReactNode } from 'react';
import { Icon, KindIcon, type Kind } from './icons';
import { plainText } from './plain';
import { Swipe as Swiper, type SwipeSide } from './Swipe';
import './card.css';

export type { SwipeSide };
// The app's one undo bar (UndoBar.tsx): a card's offer ends a row's.
export { offerUndo, undoNow } from './UndoBar';

// The state word on the right takes a colour only for a state.
export type Tone = 'failed' | 'passed' | 'asks' | 'working' | 'waiting';

export interface CardButton {
  label: string;
  onClick: () => void;
  // The one main button is dark.
  main?: boolean;
  // Quiet: an outlined pill with grey words, for handing the ask back.
  quiet?: boolean;
  // At the row's left edge, apart from the others.
  left?: boolean;
  // At the row's right edge: a card's own Send.
  right?: boolean;
  // Dim: nothing to send yet.
  dim?: boolean;
  disabled?: boolean;
  title?: string;
  // Its number key, shown while the row is hovered.
  k?: string;
}

// Each kind's label, in its colour on the card's head.
const LABEL: Record<Kind, string> = {
  ask: 'Question',
  turn: 'Your turn',
  waiting: 'Waiting',
  draft: 'Draft',
  permission: 'Allow',
  plan: 'Plan',
  runs: 'Agents and runs',
  made: 'Made',
};

// A kind's status word while the card waits on him or runs, when its
// caller gives none: in the state's colour, else in the kind's.
const WORD: Partial<Record<Kind, { word: string; tone?: Tone }>> = {
  permission: { word: 'Asks you', tone: 'asks' },
  plan: { word: 'Asks you', tone: 'asks' },
  draft: { word: 'Ready' },
  waiting: { word: 'Waiting', tone: 'waiting' },
  runs: { word: 'Running', tone: 'working' },
};

// Kinds whose short form is a live one-row card above the message box, not
// a finished grey line.
const LIVE_LINE: Kind[] = ['waiting', 'runs'];

const kindOf = (icon: ReactNode): Kind | undefined => (isValidElement(icon) && icon.type === KindIcon ? (icon.props as { kind: Kind }).kind : undefined);

// ---- swipe ----

// Slice 1's swipe (Swipe.tsx) around a card or a drill item. The arrow
// keys swipe it only while the card itself or its head has the focus, so
// an arrow on a choice inside never sends the card away.
export function Swipe({ left, right, className, children }: { left?: SwipeSide | null; right?: SwipeSide | null; drag?: boolean; className?: string; children: ReactNode }) {
  const own = (e: ReactKey) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const t = e.target as Element;
    if (t !== e.currentTarget && !t.closest('.wcard-head')) e.stopPropagation();
  };
  return (
    <Swiper left={left} right={right} className={className}>
      <div className="swipe-keys" tabIndex={left || right ? 0 : undefined} onKeyDown={own}>
        {children}
      </div>
    </Swiper>
  );
}

// ---- the card ----

// The fold arrow: the app's 16px "right" mark, turned down when open.
export function Fold({ open }: { open: boolean }) {
  return <Icon name="right" className={'wcard-fold' + (open ? ' open' : '')} />;
}

// One button of the app's one family (styles.css, .btn).
export function CardBtn({ b }: { b: CardButton }) {
  return (
    <button
      type="button"
      className={'btn' + (b.main ? ' dark' : '') + (b.quiet ? ' quiet' : '') + (b.dim ? ' dim' : '') + (b.left ? ' wcard-left' : '') + (b.right ? ' wcard-right' : '')}
      disabled={b.disabled}
      title={b.title}
      onClick={b.onClick}
    >
      {b.label}
      {b.k && <kbd className="btn-key">{b.k}</kbd>}
    </button>
  );
}

function Buttons({ list, only, hint }: { list: CardButton[]; only?: boolean; hint?: string }) {
  const keys = list.some((b) => b.k);
  return (
    <div className={(only ? 'wcard-only' : 'wcard-buttons') + (keys ? ' keys' : '')} title={hint}>
      {list.map((b) => (
        <CardBtn key={b.label} b={b} />
      ))}
    </div>
  );
}

// What runs or what it waits on, as one row above the message box: the
// kind's tile, its label, a few words, its status word at the end.
function LineInside({ kind, icon, label, words, state }: { kind: Kind; icon?: ReactNode; label?: string; words: ReactNode; state?: ReactNode }) {
  return (
    <>
      <span className="wcard-icon">{icon ?? <KindIcon kind={kind} />}</span>
      <span className="wcard-label">{label ?? LABEL[kind]}</span>
      <span className="wcard-line-t">{words}</span>
      {state != null && <State word={state} />}
    </>
  );
}

// A word in capitals; minutes and other parts as they are.
const State = ({ word }: { word: ReactNode }) => <span className={'wcard-state' + (typeof word === 'string' ? ' wcard-word' : '')}>{word}</span>;

export function KindLine({ kind, label, state, tone, title, className, children }: { kind: Kind; label?: string; state?: ReactNode; tone?: Tone; title?: string; className?: string; children: ReactNode }) {
  const w = WORD[kind];
  const tn = tone ?? (state == null ? w?.tone : undefined);
  return (
    <div className={['wcard-line', 'still', 'wcard-dock', 'wcard-k-' + kind, tn && 'wcard-' + tn, className].filter(Boolean).join(' ')} title={title}>
      <LineInside kind={kind} label={label} words={children} state={state ?? w?.word} />
    </div>
  );
}

// One card for every widget: white, lifted off the page, 16px corners. Its
// head: a round tile in the kind's colour, the kind's label in that colour,
// the status word on the right, and under them its title. A soft wash of
// the kind's colour sits at its top left. The body folds and unfolds on a
// click of the head, and a row of buttons ends it, the main one dark. A
// finished card (done) is one grey line in place: a click opens it, and its
// head folds it back to the line. What runs and what it waits on are live:
// their short form is a one-row card with label and status word.
// Its other forms: buttons only (no title: the row of buttons alone, close
// under what it answers, on its left edge), fixed (always open, its head
// does not fold it), floating (a shadow, for a card over the window), and a
// finished line of several lines (lines). swipe: the card swipes, right to
// hand it back, left to put it away.
export function Card({
  icon,
  kind,
  label,
  title,
  state,
  tone,
  children,
  buttons,
  done,
  line,
  lineIcon,
  lines,
  bare,
  hint,
  open,
  onOpen,
  defaultOpen = true,
  fixed,
  float,
  swipe,
  className,
}: {
  icon?: ReactNode;
  // Its kind; read from a KindIcon when not given.
  kind?: Kind;
  // The kind's label in its colour; the kind's own name when not given.
  label?: string;
  // None: the card is its row of buttons only.
  title?: ReactNode;
  state?: ReactNode;
  tone?: Tone;
  children?: ReactNode;
  buttons?: CardButton[];
  done?: boolean;
  // What the finished card's one line says; the title when not given.
  line?: ReactNode;
  // The finished line's icon; the card's own when not given.
  lineIcon?: ReactNode;
  // The finished line runs over several lines, its icon at the top.
  lines?: boolean;
  // The finished line without its icon.
  bare?: boolean;
  // Shown on hover of the line or the title row.
  hint?: string;
  // Open from outside; otherwise the card keeps its own.
  open?: boolean;
  onOpen?: (open: boolean) => void;
  defaultOpen?: boolean;
  fixed?: boolean;
  float?: boolean;
  swipe?: { left?: SwipeSide; right?: SwipeSide };
  className?: string;
}) {
  const [own, setOwn] = useState<boolean | null>(null);
  const bodyId = useId();
  const isOpen = fixed || (open ?? own ?? (done ? false : defaultOpen));
  const set = (v: boolean) => {
    if (open === undefined) setOwn(v);
    onOpen?.(v);
  };
  const k = kind ?? kindOf(icon);
  const live = !!k && LIVE_LINE.includes(k);
  // Its kind's own status word, while it waits on him or runs.
  const dflt = k && state == null && (!done || live) ? WORD[k] : undefined;
  const word = state ?? dflt?.word;
  const tn = tone ?? dflt?.tone;
  // Prefixed: the app has bare classes such as .main and .asks.
  const cls = (base: string) => [base, k && 'wcard-k-' + k, tn && 'wcard-' + tn, float && 'wcard-float', className].filter(Boolean).join(' ');

  if (title == null) return buttons && buttons.length ? <Buttons list={buttons} only hint={hint} /> : null;

  if (done && !isOpen && live)
    return (
      <button type="button" className={cls('wcard-line wcard-dock')} aria-expanded={false} title={hint} onClick={() => set(true)}>
        <LineInside kind={k!} icon={icon} label={label} words={line ?? title} state={word} />
      </button>
    );

  if (done && !isOpen)
    return (
      <button type="button" className={cls('wcard-line') + (lines ? ' wcard-lines' : '')} aria-expanded={false} title={hint} onClick={() => set(true)}>
        {(lineIcon ?? icon) && !bare && <span className="wcard-icon">{lineIcon ?? icon}</span>}
        <span className="wcard-line-t">{line ?? title}</span>
        {state != null && <span className="wcard-state">{state}</span>}
      </button>
    );

  const name = label ?? (k ? LABEL[k] : undefined);
  // A title that only says the label again is not shown twice.
  const said = typeof title === 'string' ? plainText(title).trim() : null;
  const sub = title !== '' && (!name || said == null || said.toLowerCase() !== name.toLowerCase());
  const folds = !fixed && (!!children || !!done);
  const head = (
    <>
      {icon && <span className="wcard-icon">{icon}</span>}
      <span className="wcard-names">
        {name && <span className="wcard-label">{name}</span>}
        {sub && <span className="wcard-title">{title}</span>}
      </span>
      {word != null && <State word={word} />}
      {folds && <Fold open={isOpen} />}
    </>
  );
  const card = (
    <section className={cls('wcard') + (isOpen ? ' open' : '') + (name ? ' named' : '')}>
      {folds ? (
        <button type="button" className="wcard-head" aria-expanded={isOpen} aria-controls={bodyId} title={hint} onClick={() => set(!isOpen)}>
          {head}
        </button>
      ) : (
        <div className="wcard-head still" title={hint}>
          {head}
        </div>
      )}
      {isOpen && children && (
        <div className="wcard-body" id={bodyId}>
          {children}
        </div>
      )}
      {(isOpen || !folds) && buttons && buttons.length > 0 && <Buttons list={buttons} />}
    </section>
  );
  if (!swipe || (!swipe.left && !swipe.right)) return card;
  return (
    <Swipe left={swipe.left} right={swipe.right} className="wcard-swipe">
      {card}
    </Swipe>
  );
}

// The two ways a card swipes. Right hands the ask back (its words: what the
// hand-back is called), green with the hand; left puts the card away, grey.
export const handBack = (label: string, run: () => void): SwipeSide => ({ label, icon: 'hand', color: '#30a46c', run });
export const putAway = (run: () => void, label = 'Put away'): SwipeSide => ({ label, icon: label === 'Skip' ? 'skip' : 'hide', color: '#8e8e96', run });

// Cards he put away, while the app runs, by their own key.
const away = new Set<string>();
export function usePutAway(key: string) {
  const [, tick] = useState(0);
  return {
    gone: away.has(key),
    set: (v: boolean) => {
      if (v) away.add(key);
      else away.delete(key);
      tick((n) => n + 1);
    },
  };
}

// Whether the card is still on the page: a timer that ends after it went
// must not touch it.
export function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}
