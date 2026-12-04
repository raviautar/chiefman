import { useEffect, useRef } from 'react';
import { EFFORTS, MODELS } from './api';

// The model chip's sheet: the model, the effort and, for a running box, its
// mode, which a click moves on as Shift+Tab does; then what the box cost so
// far, how full its context is and how much of the plan is used, as chips.
// A pick closes it.
export function Picker({
  meter,
  plan,
  model,
  effort,
  mode,
  onMode,
  onPick,
  onClose,
}: {
  meter?: string;
  plan?: string[];
  model: string | null;
  effort: string | null;
  mode?: string;
  onMode?: () => void;
  onPick: (kind: 'model' | 'effort', value: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Its own button closes it with its click.
    const away = (e: MouseEvent) => {
      const own = ref.current?.parentElement ?? ref.current;
      if (own && !own.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    setTimeout(() => document.addEventListener('mousedown', away), 0);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [onClose]);
  // "$4.10 · 35% context" reads as two chips.
  const facts = [...(meter ? meter.split(' · ') : []), ...(plan || [])].filter(Boolean);
  return (
    <div className="picker" ref={ref} role="dialog" aria-label="Model and effort">
      <div className="picker-sec">
        <span className="picker-label">Model</span>
        <div className="picker-row">
          {MODELS.map(([id, label]) => (
            <button key={id} className={id === model ? 'on' : ''} onClick={() => (onPick('model', id), onClose())}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="picker-sec">
        <span className="picker-label">Effort</span>
        <div className="picker-row">
          {EFFORTS.map((e) => (
            <button key={e} className={e === effort ? 'on' : ''} onClick={() => (onPick('effort', e), onClose())}>
              {e}
            </button>
          ))}
        </div>
      </div>
      {mode && onMode && (
        <div className="picker-sec">
          <span className="picker-label">Mode</span>
          <div className="picker-row picker-mode">
            <button onClick={onMode} title="Next mode (Shift+Tab)">
              {mode}
              <span className="picker-key">⇧⇥</span>
            </button>
          </div>
        </div>
      )}
      {facts.length > 0 && (
        <div className="picker-facts">
          {facts.map((f) => (
            <span key={f} className="picker-fact">
              {f}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
