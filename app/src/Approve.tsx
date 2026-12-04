import { useEffect, useRef } from 'react';
import type { Menu } from './api';
import { Card, type CardButton } from './Card';
import { feedbackBusy } from './Feedback';
import { Markdown, More, useFold } from './Markdown';
import { KindIcon } from './icons';
import './turn.css';
import './live.css';

// The options of Claude Code's permission question, by what they do. Yes
// allows once; "don't ask again" (or "allow all … this session") allows
// always; No denies. "Switch to auto mode" has no button here.
export function permOptions(menu: Menu) {
  const always = menu.options.find((o) => /don'?t ask again|allow all|always/i.test(o.label));
  const yes = menu.options.find((o) => /^yes\b/i.test(o.label) && o !== always && !/switch to|auto mode|bypass/i.test(o.label));
  const no = menu.options.find((o) => /^no\b/i.test(o.label));
  return { yes, always, no };
}

// Long text shows its first lines; Show all opens the rest.
function Folded({ text, mono, diff }: { text: string; mono?: boolean; diff?: boolean }) {
  const f = useFold();
  const lines = text.split('\n');
  const long = lines.length > 8 || text.length > 600;
  const body = diff ? (
    <pre className="turn-pre diff">
      {lines.map((l, i) => (
        <span key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : undefined}>
          {l || ' '}
        </span>
      ))}
    </pre>
  ) : mono ? (
    <pre className="turn-pre cmd">{text}</pre>
  ) : (
    <div className="ask-text">{text}</div>
  );
  return (
    <>
      <div ref={f.ref} className={'ask-fold' + (long && !f.open ? ' cut' : '')}>
        {body}
      </div>
      {long && <More open={f.open} onClick={f.toggle} />}
    </>
  );
}

// Claude Code's "Do you want to …?" as a card: what it asks to do in plain
// words, the command or the change, then Allow, Always allow and Deny.
// Enter allows and Esc denies while the message field is empty.
export function PermCard({ menu, busy, onPick, onDeny }: { menu: Menu; busy: boolean; onPick: (n: number) => void; onDeny: () => void }) {
  const p = menu.perm!;
  const { yes, always, no } = permOptions(menu);
  const buttons: CardButton[] = [
    { label: 'Deny', title: 'Esc', disabled: busy, onClick: () => (no ? onPick(no.n) : onDeny()) },
    ...(always ? [{ label: 'Always allow', title: always.label, disabled: busy, onClick: () => onPick(always.n) }] : []),
    ...(yes ? [{ label: 'Allow', main: true, title: 'Enter', disabled: busy, onClick: () => onPick(yes.n) }] : []),
  ];
  const file = !!p.body && !!p.diff;
  return (
    <Card className="ask-card rise" icon={<KindIcon kind="permission" />} title={p.say} buttons={buttons} fixed>
      {(p.note || p.what || p.body) && (
        <>
          {p.note && <div className="ask-note">{p.note}</div>}
          {p.what && (file ? <div className="ask-file">{p.what}</div> : <Folded text={p.what} mono />)}
          {p.body && <Folded text={p.body} diff={p.diff} mono />}
        </>
      )}
    </Card>
  );
}

// His picks on plans, counted by their plain words: the most used one is
// the main button.
const PLAN_USED = 'cm-plan-used';
function planUsed(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(PLAN_USED) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function countPlan(words: string) {
  const used = planUsed();
  used[words] = (used[words] || 0) + 1;
  try {
    localStorage.setItem(PLAN_USED, JSON.stringify(used));
  } catch {}
}

// One of Claude Code's choices on a plan in a few plain words, its own words
// on hover: "Yes, and switch to BYPASS PERMISSIONS (no further prompts) for
// this session" reads "Approve, bypass permissions".
export function planWords(label: string) {
  const l = label
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+for this session\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^no\b/i.test(l)) return 'Keep planning';
  if (!/^yes\b/i.test(l)) return l;
  if (/\bclear(?:s|ing)?\s+(?:the\s+)?context\b/i.test(l)) return 'Approve, clear context';
  if (/\bbypass permissions\b/i.test(l)) return 'Approve, bypass permissions';
  if (/\bauto mode\b/i.test(l)) return 'Approve, auto mode';
  if (/\bmanually approve\b|\bask before edits\b/i.test(l)) return 'Approve, ask before edits';
  if (/\baccept edits\b/i.test(l)) return 'Approve, accept edits';
  const rest = l
    .replace(/^yes\b[,.]?\s*(?:and\s+)?/i, '')
    .replace(/\b[A-Z]{2,}\b/g, (w) => w.toLowerCase())
    .replace(/[.\s]+$/, '');
  return rest ? `Approve, ${rest}` : 'Approve';
}

// How a choice reads on its button: "Go ahead" where the words, which also
// count his picks, say "Approve".
const goAhead = (words: string) => words.replace(/^Approve\b/, 'Go ahead');

// Claude Code's approval of a plan: the plan folded and each choice Claude
// Code shows, his most used one dark, the others quiet. With the message
// field empty, 1 to 9 pick by Claude Code's numbers and Enter takes the dark
// one. Esc keeps planning, as in Claude Code (App sees to it); his words in
// the message field go back as what to change.
export function PlanCard({ menu, busy, onPick }: { menu: Menu; busy: boolean; onPick: (n: number) => void; onKeep?: () => void }) {
  const choices = menu.options.filter((o) => o.n !== menu.free);
  const no = choices.find((o) => /^no\b/i.test(o.label));
  const seen = new Set<string>();
  const yes = choices
    .filter((o) => o !== no)
    .map((o) => {
      const w = planWords(o.label);
      // Two that read alike keep Claude Code's own words.
      const words = seen.has(w) ? o.label : w;
      seen.add(words);
      return { ...o, words };
    });
  const used = planUsed();
  const top = Math.max(0, ...yes.map((o) => used[o.words] || 0));
  const best = yes.filter((o) => (used[o.words] || 0) === top);
  // Before he has picked one, the one Claude Code has selected.
  const main = best.find((o) => o.n === menu.selected) || best[0];
  const key = (n: number) => (n <= 9 ? String(n) : undefined);
  const keep: CardButton[] = no ? [{ label: 'Change it', quiet: true, left: true, title: `${no.label} · Esc`, disabled: busy, k: key(no.n), onClick: () => onPick(no.n) }] : [];
  const approves: CardButton[] = yes.map((o) => ({
    label: goAhead(o.words),
    main: o === main,
    quiet: o !== main,
    title: o === main ? `${o.label} · Enter` : o.label,
    disabled: busy,
    k: key(o.n),
    onClick: () => {
      countPlan(o.words);
      onPick(o.n);
    },
  }));
  const buttons = [...keep, ...approves];
  const cur = { buttons, main: approves.find((b) => b.main), busy };
  const now = useRef(cur);
  now.current = cur;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && !/^[1-9]$/.test(e.key)) return;
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const field = document.getElementById('composer') as HTMLTextAreaElement | null;
      const el = document.activeElement;
      if (el !== field && el && el !== document.body && el.closest('input, textarea, button, select, [role="dialog"], [role="menu"], .drill')) return;
      if (document.querySelector('[role="menu"], [role="dialog"], .find-bar') || feedbackBusy()) return;
      if (field && field.value.trim()) return;
      const n = now.current;
      const b = e.key === 'Enter' ? n.main : n.buttons.find((x) => x.k === e.key);
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      if (!n.busy) b.onClick();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const all = menu.plan || '';
  const lines = all.split('\n');
  const at = lines.findIndex((l) => l.trim());
  // Its first line, a heading or "Plan: …", is the card's title, not its body.
  const first = at < 0 ? '' : lines[at].trim();
  const titled = /^#+\s+/.test(first) || /^plan:\s*/i.test(first);
  const head = titled ? first.replace(/^#+\s*/, '').replace(/^plan:\s*/i, '') : '';
  const plan = titled ? lines.slice(at + 1).join('\n').trim() : all;
  return (
    <Card className="ask-card plan-card rise" icon={<KindIcon kind="plan" />} title={head || 'Its plan'} hint="Esc keeps planning" buttons={buttons} fixed>
      {plan ? <PlanText text={plan} /> : <div className="ask-note">The plan shows in Terminal.</div>}
    </Card>
  );
}

function PlanText({ text }: { text: string }) {
  const f = useFold();
  const long = text.split('\n').length > 10;
  return (
    <>
      <div ref={f.ref} className={'plan-text' + (long && !f.open ? ' cut' : '')}>
        <Markdown text={text} fold={false} />
      </div>
      {long && <More open={f.open} onClick={f.toggle} />}
    </>
  );
}
