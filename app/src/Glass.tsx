import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon } from './icons';
import './glass.css';

// A round glass icon button: 32 px (28 in the rail), a 16 px icon in quiet
// grey that turns ink on hover. Its name, and its shortcut, show after a
// 400 ms hover. on: a switch that is on. up: the name shows above it.
//
//   <GlassButton icon="terminal" label="Terminal" keys="⌘T" onClick={toggle} />
type Props = {
  icon?: string;
  label: string;
  keys?: string;
  on?: boolean;
  up?: boolean;
  children?: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>;

export function GlassButton({ icon, label, keys, on, up, className, children, ...rest }: Props) {
  return (
    <button
      type="button"
      className={'glass-btn tip' + (up ? ' up' : '') + (on ? ' on' : '') + (className ? ' ' + className : '')}
      aria-label={label}
      aria-pressed={on}
      data-tip={keys ? `${label}  ${keys}` : label}
      {...rest}
    >
      {children ?? (icon ? <Icon name={icon} /> : null)}
    </button>
  );
}

// Two related icons in one glass pill, 64 by 32. Any icon button inside it
// loses its own glass.
export function GlassPill({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={'glass-pill' + (className ? ' ' + className : '')} role="group" aria-label={label}>
      {children}
    </div>
  );
}
