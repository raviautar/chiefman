import { useEffect, useRef, useState, type MouseEvent, type WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { GlassButton } from './Glass';
import type { Pic } from './ImageStack';
import { Arrow, Icon } from './icons';
import { imageQuote } from './Quotes';
import './viewer.css';

// A picture opened from the chat: alone on black, filling the window. On
// top three round glass buttons: Close, Note, Share. Under it, a strip of
// every picture in this box, the one he sees lit; a click jumps, ← → step.
// Share gives Copy image and Save, one click each. Note opens one line
// under the picture for all of it, or a click on the picture pins the note
// to that spot; the note joins the tray above the message box with the
// picture quoted, and goes in the one Send. Esc closes.

type Done = { ok?: boolean; path?: string; reason?: string };
type Bridge = { image?(what: 'copy' | 'save' | 'show', arg: string): Promise<Done> };
const bridge = () => (window as unknown as { chiefman: Bridge }).chiefman;

// The open viewer's keys. Registered as the module loads, so it runs before
// the app's own: Esc here never reaches a box (it would interrupt it).
let keys: ((e: KeyboardEvent) => boolean) | null = null;
window.addEventListener(
  'keydown',
  (e) => {
    if (keys && keys(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);

const Svg = ({ d }: { d: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const SHARE = 'M12 14.5V4 M8 8l4-4 4 4 M8.5 11H6.5A1.5 1.5 0 0 0 5 12.5v6A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5h-2';
const SAVE = 'M12 4v11 M7.5 10.5L12 15l4.5-4.5 M5 20h14';
const PICTURE = 'M4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11A1.5 1.5 0 0 1 4.5 5z M3.5 16l5-5 4 4 2.5-2.5 5.5 5.5 M15.5 9.5h.01';
const PIN = 'M12 21s-6-5.6-6-11a6 6 0 1 1 12 0c0 5.4-6 11-6 11z M12 8a2 2 0 1 0 0 4a2 2 0 1 0 0-4z';

// The app copies the file itself; where it can't (a kind of picture it
// can't read), the page copies the picture it shows.
async function copyShown(img: HTMLImageElement | null) {
  if (!img || !img.naturalWidth) throw new Error('no picture');
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  const blob = new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function ImageViewer({
  pics,
  start,
  onClose,
  onNote,
}: {
  pics: Pic[];
  start: string;
  onClose: () => void;
  // His note, with the picture quoted for the box: into the tray.
  onNote: (quote: string, text: string) => void;
}) {
  const [i, setI] = useState(() => Math.max(0, pics.findIndex((p) => p.url === start)));
  const at = Math.max(0, Math.min(i, pics.length - 1));
  const pic = pics[at] as Pic | undefined;
  const [noting, setNoting] = useState(false);
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState('');
  const [share, setShare] = useState(false);
  const [done, setDone] = useState<{ what: 'copied' | 'saved' | 'failed'; path?: string; reason?: string } | null>(null);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const wheel = useRef({ sum: 0, until: 0 });

  function go(k: number) {
    const n = Math.max(0, Math.min(pics.length - 1, k));
    if (n === at) return;
    setI(n);
    setPin(null);
    setDone(null);
  }

  function keep() {
    const t = note.trim();
    if (!t || !pic) return;
    onNote(imageQuote(pic.path, pin), t);
  }

  function noteOff() {
    setNoting(false);
    setPin(null);
    root.current?.focus();
  }

  async function copy() {
    setShare(false);
    if (!pic) return;
    let r: Done | null = (await bridge().image?.('copy', pic.url).catch(() => null)) ?? null;
    if (!r?.ok) {
      try {
        await copyShown(img.current);
        r = { ok: true };
      } catch {
        // r keeps the app's reason.
      }
    }
    setDone(r?.ok ? { what: 'copied' } : { what: 'failed', reason: r?.reason || "Couldn't copy it." });
  }

  async function save() {
    setShare(false);
    if (!pic) return;
    const r = (await bridge().image?.('save', pic.url).catch(() => null)) ?? null;
    setDone(r?.ok && r.path ? { what: 'saved', path: r.path } : { what: 'failed', reason: r?.reason || "Couldn't save it." });
  }

  const onKey = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKey.current = (e) => {
    if (e.isComposing) return false;
    const inField = !!field.current && e.target === field.current;
    if (e.key === 'Escape') {
      if (share) setShare(false);
      else if (noting) noteOff();
      else onClose();
      return true;
    }
    if (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
      const f = field.current;
      if (inField && f && f.selectionStart !== f.selectionEnd) return false;
      void copy();
      return true;
    }
    // A key that goes to a box, a new one or the switcher: the viewer steps aside.
    if (e.metaKey || e.ctrlKey) {
      if (e.metaKey && !e.shiftKey && /^([1-9knt[\]])$/i.test(e.key)) onClose();
      return false;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && !e.shiftKey) {
      if (inField && note) return false;
      go(at + (e.key === 'ArrowLeft' ? -1 : 1));
      return true;
    }
    if (e.key === 'Enter' && inField && !e.shiftKey) {
      keep();
      return true;
    }
    return false;
  };

  // While it is open its keys come first; on close the focus goes back.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    keys = (e) => onKey.current(e);
    root.current?.focus();
    return () => {
      keys = null;
      if (before?.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    if (noting) field.current?.focus();
  }, [noting, pin]);

  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [at]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), done.what === 'copied' ? 1600 : 5000);
    return () => clearTimeout(t);
  }, [done]);

  // Two fingers sideways: one picture per swipe.
  function onWheel(e: WheelEvent) {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    const w = wheel.current;
    const t = Date.now();
    if (t < w.until) return;
    w.sum += e.deltaX;
    if (Math.abs(w.sum) > 40) {
      go(at + (w.sum > 0 ? 1 : -1));
      w.sum = 0;
      w.until = t + 380;
    }
  }

  // A click on the black around the picture closes, unless a note is open.
  function onStage(e: MouseEvent) {
    if (share) {
      setShare(false);
      return;
    }
    if (e.target === e.currentTarget && !noting) onClose();
  }

  // A click on the picture pins the note to that spot.
  function onPicture(e: MouseEvent<HTMLImageElement>) {
    e.stopPropagation();
    if (share) {
      setShare(false);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    setPin({ x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) });
    setNoting(true);
  }

  const seen = pic && !broken.has(pic.url);
  const markBroken = (url: string) => setBroken((b) => new Set(b).add(url));

  return createPortal(
    <div className={'viewer' + (noting ? ' noting' : '') + (pics.length > 1 ? '' : ' solo')} role="dialog" aria-modal="true" aria-label={pic ? pic.name : 'Image'} tabIndex={-1} ref={root}>
      <div className="viewer-top">
        <GlassButton icon="close" label="Close" keys="Esc" onClick={onClose} />
        <span className="viewer-mid">
          <GlassButton icon="pen" label="Note" on={noting} onClick={() => (noting ? noteOff() : setNoting(true))} />
        </span>
        <div className="viewer-share">
          <GlassButton label="Share" aria-haspopup="menu" aria-expanded={share} onClick={() => setShare((s) => !s)}>
            <Svg d={SHARE} />
          </GlassButton>
          {share && (
            <div className="viewer-menu" role="menu" aria-label="Share">
              <button type="button" role="menuitem" onClick={copy}>
                <Icon name="copy" />
                Copy image
              </button>
              <button type="button" role="menuitem" onClick={save}>
                <Svg d={SAVE} />
                Save
              </button>
            </div>
          )}
        </div>
      </div>
      {done && (
        <div className="viewer-done" role="status">
          {done.what === 'copied' && (
            <>
              <Icon name="tick" />
              Copied
            </>
          )}
          {done.what === 'saved' && (
            <>
              <Icon name="tick" />
              Saved to Downloads ·
              <button type="button" onClick={() => done.path && bridge().image?.('show', done.path)}>
                Show
              </button>
            </>
          )}
          {done.what === 'failed' && done.reason}
        </div>
      )}
      <div className="viewer-stage" onClick={onStage} onWheel={onWheel}>
        {seen ? (
          <div className="viewer-pic">
            <img ref={img} key={pic.url} src={pic.url} alt={pic.name} draggable={false} onClick={onPicture} onError={() => markBroken(pic.url)} />
            {pin && (
              <button
                type="button"
                className="viewer-pin"
                style={{ left: pin.x * 100 + '%', top: pin.y * 100 + '%' }}
                aria-label="Take the pin away"
                title="Take the pin away"
                onClick={(e) => {
                  e.stopPropagation();
                  setPin(null);
                }}
              />
            )}
          </div>
        ) : (
          <div className="viewer-gone">This picture isn't there any more.</div>
        )}
      </div>
      {noting && (
        <div className="viewer-note">
          <div className="viewer-hint">{pin ? 'Click the pin to take it away' : 'Click the image to pin a spot'}</div>
          <div className="viewer-line">
            <span className="vl-icon">
              <Svg d={pin ? PIN : PICTURE} />
            </span>
            <input
              ref={field}
              value={note}
              spellCheck={false}
              aria-label={pin ? 'Note for this spot' : 'Note for the whole image'}
              placeholder={pin ? 'Note for this spot' : 'Note for the whole image'}
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="button" className="vl-send" aria-label="Add the note" disabled={!note.trim()} onClick={keep}>
              <Arrow />
            </button>
          </div>
        </div>
      )}
      {pics.length > 1 && (
        <div className="viewer-strip" ref={strip} role="tablist" aria-label="Images in this box">
          {pics.map((p, k) =>
            broken.has(p.url) ? null : (
              <button key={p.url} type="button" role="tab" aria-selected={k === at} aria-label={`Image ${k + 1} of ${pics.length}, ${p.name}`} onClick={() => go(k)}>
                <img src={p.url} alt="" draggable={false} onError={() => markBroken(p.url)} />
              </button>
            ),
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
