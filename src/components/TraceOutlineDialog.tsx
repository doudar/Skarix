import { useEffect, useMemo, useRef, useState } from 'react';
import { readSilhouette, tracedDesign } from '../lib/sticker-trace';
import { renderDesignContent } from '../lib/design-render';
import { designCutPaths, pathSvg } from '../lib/sticker-contours';
import type { StickerDesign } from '../lib/sticker-design';

export function TraceOutlineDialog({
  design,
  onApply,
  onClose,
}: {
  design: StickerDesign;
  onApply: (next: StickerDesign) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [border, setBorder] = useState('2');
  const [holes, setHoles] = useState(false);
  const [rings, setRings] = useState<Awaited<ReturnType<typeof readSilhouette>>>();
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current!.showModal();
    let cancelled = false;
    readSilhouette(design)
      .then((value) => {
        if (!cancelled) setRings(value);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err.message ?? err));
      });
    return () => {
      cancelled = true;
    };
  }, [design]);
  const preview = useMemo(() => {
    if (!rings) return {};
    try {
      const next = tracedDesign(design, rings, {
        border: border.trim() ? Number(border) : NaN,
        holes,
      });
      return { next, paths: designCutPaths(next), art: renderDesignContent(next, 'trace') };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [design, rings, border, holes]);
  return (
    <dialog
      ref={dialog}
      className="modal trace-dialog"
      aria-labelledby="trace-title"
      onCancel={onClose}
    >
      <div className="modal-heading">
        <h2 id="trace-title">Trace outline</h2>
      </div>
      <div className="trace-body">
        <div className="trace-preview">
          {preview.next && (
            <svg
              role="img"
              aria-label="Traced cut outline preview"
              viewBox={`0 0 ${preview.next.width} ${preview.next.height}`}
            >
              <rect width="100%" height="100%" fill={preview.next.background} />
              <g dangerouslySetInnerHTML={{ __html: preview.art! }} />
              {preview.paths!.map((path, i) => (
                <path
                  key={i}
                  d={pathSvg(path)}
                  fill="none"
                  stroke="#dd1879"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          )}
        </div>
        <label>
          Border width (mm){' '}
          <input
            type="number"
            min="0"
            max="20"
            step="0.25"
            value={border}
            onChange={(e) => setBorder(e.target.value)}
          />
        </label>
        <label>
          <input type="checkbox" checked={holes} onChange={(e) => setHoles(e.target.checked)} /> Cut
          interior holes
        </label>
        <p role="status">
          {error ||
            preview.error ||
            (preview.paths
              ? `${preview.paths.length} cut outline${preview.paths.length === 1 ? '' : 's'}`
              : 'Tracing visible artwork…')}
        </p>
        {design.elements.some((e) => e.operation === 'cut') && (
          <p>Applying replaces the existing cuts and fitted border.</p>
        )}
      </div>
      <div className="modal-footer">
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={!preview.next}
          onClick={() => preview.next && onApply(preview.next)}
        >
          Apply outline
        </button>
      </div>
    </dialog>
  );
}
