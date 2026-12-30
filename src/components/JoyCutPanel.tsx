import { useMemo, useState } from 'react';
import { prepareJoyJob, type JoyOperation } from '../lib/joy-job';
import { pathSvg } from '../lib/sticker-cuts';
import { stickerSheets, type StickerProject } from '../lib/stickers';
import CutterPanel from './CutterPanel';
import CutSettingsControls from './CutSettingsControls';
import type { CutSettings } from '../lib/cut-settings';

export default function JoyCutPanel({
  project,
  active,
  onCutSettingsChange,
}: {
  project: StickerProject;
  active: boolean;
  onCutSettingsChange: (patch: Partial<CutSettings>) => void;
}) {
  const [running, setRunning] = useState(false);
  const [index, setIndex] = useState(0);
  const [operation, setOperation] = useState<JoyOperation>('cut');
  const sheets = useMemo(() => (active ? stickerSheets(project) : []), [active, project]);
  const sheet = sheets[index] ?? sheets[0];
  const { result, error } = useMemo(() => {
    if (!sheet) return { error: 'Add a design to the sheet to preview the job.' };
    try {
      return { result: prepareJoyJob(project, sheet, operation) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [project, sheet, operation]);
  const margins = result?.material.margins;
  return (
    <>
      <fieldset className="joy-settings" disabled={running}>
        <CutSettingsControls
          machine={project.machine}
          value={project.settings}
          onChange={onCutSettingsChange}
        />
      </fieldset>
      <section className="generated-print-panel joy-job">
        <h3>Review paths on Smart Vinyl</h3>
        <div className="sticker-actions">
          <label className="cutter-transport">
            Layout
            <select
              value={sheet?.index ?? 0}
              disabled={running || sheets.length < 2}
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {sheets.map((s) => (
                <option key={s.index} value={s.index}>
                  Sheet {s.index + 1}
                </option>
              ))}
            </select>
          </label>
          <label className="cutter-transport">
            Operation
            <select
              disabled={running}
              value={operation}
              onChange={(e) => setOperation(e.target.value as JoyOperation)}
            >
              <option value="cut">Cut all paths</option>
              <option value="draw">Draw all paths</option>
              <option value="mixed">Draw open paths, cut closed paths</option>
            </select>
          </label>
        </div>
        {error && (
          <p role="alert" className="workflow-error">
            {error}
          </p>
        )}
        {result && margins && (
          <div className="joy-preview">
            <svg
              viewBox={`0 0 ${result.material.width + margins.left + margins.right} ${result.geometry.length}`}
              role="img"
              aria-label="Joy 2 path preview, leading edge at the top"
            >
              <g transform={`translate(${margins.left} ${margins.top})`} fill="none">
                <rect
                  width={result.material.width}
                  height={result.geometry.height}
                  fill="white"
                  stroke="#94a3b8"
                  strokeDasharray="2 1"
                  strokeWidth="0.4"
                />
                {result.contours.map((c, i) => (
                  <path
                    key={i}
                    d={pathSvg(c)}
                    stroke={c.tool === 'pen' ? '#1456c2' : '#b92160'}
                    strokeWidth="1.6"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
            </svg>
            <div>
              <strong>
                {result.width.toFixed(1)} × {result.height.toFixed(1)} mm design
              </strong>
              <p>
                Joy 2 follows the paths shown here. Trimming the blank edges preserves size and
                spacing.
              </p>
              {result.draws > 0 && (
                <p>
                  <strong className="joy-pen">Pen</strong> · {result.draws}{' '}
                  {result.draws === 1 ? 'path' : 'paths'} · 60 g, one pass
                </p>
              )}
              {result.cuts > 0 && (
                <p>
                  <strong className="joy-blade">Blade</strong> · {result.cuts}{' '}
                  {result.cuts === 1 ? 'path' : 'paths'} · uses the cut settings above
                </p>
              )}
              {result.draws > 0 && result.cuts > 0 && (
                <p>
                  Install the pen first. When prompted, swap it for the Joy blade and choose Resume.
                </p>
              )}
              <p>
                Feed the top edge first. Use 5.5-inch Smart Vinyl at least{' '}
                <strong>{Math.ceil(result.geometry.length * 10) / 10} mm long</strong>, including
                the gray margins.
              </p>
            </div>
          </div>
        )}
        <CutterPanel
          machine={project.machine}
          active={active}
          matlessJob={result}
          onJobActive={setRunning}
        />
      </section>
    </>
  );
}
