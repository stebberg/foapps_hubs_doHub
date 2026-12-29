import { useEffect, useRef, useState } from 'react';
import type { FileInfo } from '@dohub/shared';
import { api } from '../lib/api';
import { changed, formatSize, run, toast } from '../lib/data';
import { uploadFile, type FileTarget } from '../lib/upload';
import { errorKey } from '../lib/api';
import i18n from '../i18n';
import { confirmDialog, Modal, openDialog } from './Dialogs';
import { Icon } from './Icon';

/**
 * The Windows app signs in with a token it adds to each request, but WebView2 starts downloads outside that, so a
 * plain link arrives signed out. In the app the file is fetched first (with the token) and saved from memory.
 */
const inApp = typeof navigator !== 'undefined' && navigator.userAgent.includes('doHubApp/');
async function saveFile(e: React.MouseEvent, f: FileInfo) {
  if (!inApp) return;
  e.preventDefault();
  try {
    const res = await fetch(`/api/files/${f.id}?download=1`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    toast(`Could not download “${f.name}”.`, true);
  }
}

/** Images as thumbnails (click = full size), other files as a row with name and size. */
export function FileGrid({ files, canDelete = true }: { files: FileInfo[]; canDelete?: boolean }) {
  if (!files.length) return null;
  const images = files.filter((f) => f.isImage);
  const others = files.filter((f) => !f.isImage);
  const remove = async (f: FileInfo) => { if (await confirmDialog(`Delete “${f.name}”?`)) void run(() => api.del(`/files/${f.id}`)); };
  return (
    <div className="files">
      {images.length > 0 && (
        <div className="thumbs">
          {images.map((f) => (
            <figure key={f.id} className="thumb">
              <button className="thumb-img" onClick={() => void showImage(f, images)} title={f.name}>
                <img src={`/api/files/${f.id}${f.hasThumb ? '/thumb' : ''}`} alt={f.name} loading="lazy" />
              </button>
              {canDelete && <button className="thumb-del icon-btn small" title="Delete" onClick={() => void remove(f)}><Icon name="x" size={14} /></button>}
            </figure>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="file-list">
          {others.map((f) => (
            <li key={f.id}>
              <Icon name="file" size={16} />
              <a href={`/api/files/${f.id}?download=1`} className="grow file-name" download={f.name} onClick={(e) => void saveFile(e, f)}>{f.name}</a>
              <span className="muted small">{formatSize(f.size)}</span>
              {canDelete && <button className="icon-btn small" title="Delete" onClick={() => void remove(f)}><Icon name="trash" size={15} /></button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function showImage(start: FileInfo, all: FileInfo[]) {
  return openDialog<null>((done) => <ImageViewer start={start} all={all} done={done} />);
}

function ImageViewer({ start, all, done }: { start: FileInfo; all: FileInfo[]; done: (v: null) => void }) {
  const [i, setI] = useState(Math.max(0, all.findIndex((f) => f.id === start.id)));
  // A click on the picture shows it at 100 % (scroll or drag to move around); another click fits it again.
  const [full, setFull] = useState(false);
  const go = (n: number) => { setFull(false); setI((n + all.length) % all.length); };
  const f = all[i]!;
  const dragged = useRef(false);
  const pan = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = pan.current;
    if (!box || !full) return;
    let start: { x: number; y: number; left: number; top: number } | null = null;
    const down = (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; dragged.current = false; start = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop }; };
    const move = (e: PointerEvent) => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) dragged.current = true;
      box.scrollLeft = start.left - dx; box.scrollTop = start.top - dy;
    };
    const up = () => { start = null; setTimeout(() => { dragged.current = false; }, 0); };
    box.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { box.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [full]);
  return (
    <Modal title={f.name} onClose={() => done(null)} wide>
      <div className={`viewer${full ? ' full' : ''}`} tabIndex={-1} ref={pan}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1); }}>
        <img src={`/api/files/${f.id}`} alt={f.name} title={full ? 'Click to fit' : 'Click for 100 %'}
          onClick={() => { if (!dragged.current) setFull(!full); }} />
      </div>
      <div className="row">
        {all.length > 1 && <button className="btn secondary small" onClick={() => go(i - 1)}>‹ Previous</button>}
        {all.length > 1 && <button className="btn secondary small" onClick={() => go(i + 1)}>Next ›</button>}
        <button className="btn secondary small" onClick={() => setFull(!full)}>{full ? 'Fit' : '100 %'}</button>
        <span className="grow muted small">{f.width && f.height ? `${f.width}×${f.height} · ` : ''}{formatSize(f.size)}</span>
        <a className="btn secondary small" href={`/api/files/${f.id}?download=1`} download={f.name} onClick={(e) => void saveFile(e, f)}><Icon name="download" size={14} />Download</a>
      </div>
    </Modal>
  );
}

/** Uploads files one by one with progress; resolves when all are done. */
export async function uploadAll(target: FileTarget, files: File[], onProgress: (text: string | null) => void) {
  let ok = 0;
  for (const [n, file] of files.entries()) {
    try {
      await uploadFile(target, file, (p) => onProgress(`${file.name} – ${Math.round(p * 100)}%${files.length > 1 ? ` (${n + 1}/${files.length})` : ''}`));
      ok++;
    } catch (e) {
      toast(`${file.name}: ${i18n.t(errorKey(e))}`, true);
    }
  }
  onProgress(null);
  if (ok) changed();
}

/** Drop files here, paste them, or pick them. */
export function FileDrop({ itemId }: { itemId: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const take = (list: FileList | null) => { if (list?.length) void uploadAll({ itemId }, [...list], setProgress); };
  return (
    <div className={`file-drop${over ? ' over' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); take(e.dataTransfer.files); } }}>
      <input ref={input} type="file" multiple hidden onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
      {progress
        ? <span className="muted small">Uploading {progress}</span>
        : <button className="link-btn" onClick={() => input.current?.click()}><Icon name="upload" size={15} />Add files – or drop them here</button>}
    </div>
  );
}
