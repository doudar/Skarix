import { readLocalSetting } from '../lib/storage';
import { getMachine, type Machine } from '../lib/machine-guides';
import { useEffect, useMemo, useState } from 'react';
import { Cable, Unplug, CheckCircle2, Scissors, ExternalLink } from 'lucide-react';
import { DISCONNECTED_CUTTER, type CutterState } from '../lib/cutter';
import { cutSettingsSummary, readCutSettings, directCutIssue } from '../lib/cut-settings';
import { watchCutterPage } from '../lib/cutter-page-connection';
import type { JoyJob } from '../lib/joy-job';
import { setupError } from '../lib/joy-setup';
import { openJoySetup, refreshJoySetup, useJoySetupStatus } from './JoySetup';

export default function CutterPanel({
  job,
  matlessJob,
  feed = 'matted',
  onJobActive,
  active = true,
  machine = 'explore-5',
}: {
  job?: string;
  matlessJob?: JoyJob;
  feed?: 'matted' | 'matless';
  onJobActive?: (running: boolean) => void;
  active?: boolean;
  machine?: Machine;
}) {
  const model = getMachine(machine);
  const matless = feed === 'matless' && !!model.matless;
  const joyPrint = machine === 'joy-2' && !matless;
  const mac = window.skarix?.platform === 'darwin';
  const linux = window.skarix?.platform === 'linux';
  const [state, setState] = useState<CutterState>(DISCONNECTED_CUTTER);
  const [preferredTransport, setTransport] = useState<'usb' | 'ble'>(() => {
    try {
      if (mac) return 'ble';
      return readLocalSetting('skarix-cutter-transport') === 'ble' ? 'ble' : 'usb';
    } catch {
      return 'usb';
    }
  });
  const transport = model.transports.includes('usb') ? preferredTransport : 'ble';
  const [savedKey, setSavedKey] = useState<boolean>(),
    [setupOpened, setSetupOpened] = useState(false);
  const [authorized, setAuthorized] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const [sheetIndex, setSheetIndex] = useState(0),
    [printed, setPrinted] = useState(false),
    [materialReady, setMaterialReady] = useState(false);
  const prepared = useMemo(() => {
    if (!job || matless) return undefined;
    try {
      const value = JSON.parse(job);
      if (value.machine !== machine || !Array.isArray(value.sheets) || !value.sheets.length)
        return undefined;
      const sheets = value.sheets as {
        sheet: number;
        frontPdfPage: number;
        half?: 'left' | 'right';
        contours: unknown[];
      }[];
      if (
        joyPrint &&
        (value.kind !== 'skarix-cut-job' ||
          value.version !== 2 ||
          value.registrationMode !== 'generated' ||
          value.origin !== 'piece-top-left' ||
          value.registrationMode !== 'generated' ||
          sheets.some(
            (s, i) =>
              s.sheet !== i + 1 ||
              s.frontPdfPage !== Math.floor(i / 2) + 1 ||
              s.half !== (i % 2 ? 'right' : 'left'),
          ))
      )
        return undefined;
      return {
        sheets,
        paper: value.paper as string,
        settings: readCutSettings({
          cutMaterial: value.cutSettings.material,
          cutPressure: value.cutSettings.pressurePreset,
          cutPasses: value.cutSettings.passes,
          cutProfile: value.cutSettings?.profile,
        }),
      };
    } catch {
      return undefined;
    }
  }, [job, machine, matless, joyPrint]);
  const selected = prepared?.sheets[sheetIndex];
  useEffect(() => {
    setSheetIndex(0);
    setPrinted(false);
    setMaterialReady(false);
  }, [job, machine, matlessJob, feed]);
  useEffect(() => {
    setPrinted(false);
    setMaterialReady(false);
  }, [active, state.encrypted]);
  const api = window.skarix?.cutter;
  const setup = useJoySetupStatus();
  const needsSetup = linux && !!setup && !(setup.engine && setup.key);
  const settings = matless ? matlessJob?.settings : prepared?.settings;
  const materialIssue = settings ? directCutIssue(settings, machine, feed) : '';
  const available =
    model.directConnect && (!mac || machine === 'explore-5') && (!linux || machine === 'joy-2');
  useEffect(() => {
    setSavedKey(undefined);
    setAuthorized(false);
    setSetupOpened(false);
    setError('');
  }, [machine]);
  useEffect(() => {
    if (!api || !active || !available || needsSetup) {
      setPending(false);
      return;
    }
    setError('');
    return watchCutterPage(
      api,
      transport,
      {
        state: setState,
        savedKey: (available) => {
          setSavedKey(available);
          setAuthorized(available);
        },
        pending: setPending,
        error: (text) => setError(setupError(text)),
      },
      machine,
    );
  }, [api, active, transport, machine, available, needsSetup]);
  const cutting = state.status === 'cutting';
  const connected =
    ['connected', 'cutting'].includes(state.status) &&
    state.encrypted &&
    (state.machine ?? 'explore-5') === machine;
  const otherMachineConnected =
    ['connected', 'cutting', 'homing'].includes(state.status) &&
    (state.machine ?? 'explore-5') !== machine;
  const busy =
    pending || ['connecting', 'homing', 'cutting', 'disconnecting'].includes(state.status);
  useEffect(() => {
    onJobActive?.(cutting || (connected && pending));
  }, [onJobActive, cutting, connected, pending]);
  // A refused key has been removed, and a damaged engine must be downloaded again.
  useEffect(() => {
    if (linux && (savedKey === false || error)) refreshJoySetup();
  }, [linux, savedKey, error]);
  async function run(action: () => Promise<CutterState>) {
    setPending(true);
    setError('');
    try {
      setState(await action());
    } catch (e) {
      setError(setupError(e));
    } finally {
      setPending(false);
    }
  }
  async function connect() {
    if (!api) return;
    await run(async () => {
      try {
        return await (savedKey
          ? api.connectSaved(transport, machine)
          : api.connect(transport, authorized, machine));
      } finally {
        const key = await api.keyStatus(machine).catch(() => ({ available: false }));
        setSavedKey(key.available);
      }
    });
  }
  async function openSetup() {
    if (!api || !window.skarix?.cricut) return;
    setPending(true);
    setError('');
    try {
      setState(await api.disconnect());
      await window.skarix.cricut.open();
      setSetupOpened(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="cutter-panel" aria-label="Cutter connection">
      <div className="cutter-heading">
        <h3>
          {matless
            ? 'Connect and start the job'
            : joyPrint
              ? 'Cut a numbered half-sheet'
              : 'Cut the printed sheet'}
        </h3>
        <span className={`cutter-status ${connected ? 'is-connected' : ''}`} role="status">
          {connected && <CheckCircle2 size={15} />}{' '}
          {connected
            ? 'Connected'
            : state.status === 'error'
              ? 'Needs attention'
              : busy
                ? 'Working…'
                : 'Not connected'}
        </span>
      </div>
      <p className="muted">
        {model.name} · {matless ? 'Matless Smart Vinyl' : 'Fine-point blade'}
        {!matless && model.mat
          ? ` · ${model.mat.width} × ${model.mat.height} inch ${joyPrint ? 'LightGrip ' : ''}mat`
          : ''}{' '}
        · {linux ? 'Close the Cricut app on other devices' : 'Close Design Space'} before
        connecting.
      </p>
      {!model.directConnect ? (
        <p role="status">{model.unavailableReason}</p>
      ) : needsSetup && available ? (
        <section className="cutter-test" aria-label="Cutter setup">
          <p>
            Skarix needs a one-time setup before it can cut with your Joy 2. It takes about five
            minutes.
          </p>
          <button className="primary" onClick={openJoySetup}>
            Set up Joy 2
          </button>
        </section>
      ) : model.matless && (!api || !available || !state.supported) ? (
        <p role="status">Joy 2 requires the Windows or Linux desktop app and Bluetooth LE.</p>
      ) : !api || !state.supported || (linux && !available) ? (
        <p>
          Direct cutter control requires the Windows or macOS desktop app. Printing and exports
          remain available here.
        </p>
      ) : (
        <>
          {otherMachineConnected && (
            <p role="alert">
              A different cutter is connected.{' '}
              <button disabled={busy} onClick={() => void run(() => api.disconnect())}>
                Disconnect {state.name || 'cutter'}
              </button>
            </p>
          )}
          {state.status === 'connecting' && (
            <button
              className="secondary"
              onClick={() =>
                void api
                  .disconnect()
                  .then(setState)
                  .catch(() => {})
              }
            >
              Cancel connection
            </button>
          )}
          {linux && !connected && !busy && (
            <button className="text-button" onClick={openJoySetup}>
              Open Joy 2 setup
            </button>
          )}
          {!model.directCut && <p>{model.unavailableReason}</p>}
          {!model.hardwareVerified && (
            <p className="muted">
              {`${model.name} support is experimental and has not been physically validated.`}
            </p>
          )}
          {!linux && !connected && savedKey === false && (
            <section className="cutter-test" aria-label="Cutter setup">
              <h3>
                {setupOpened ? 'Finish setup, then return to Skarix' : 'Set up your cutter key'}
              </h3>
              <p>
                {setupOpened
                  ? 'Sign in to Design Space and connect your selected cutter there. Then close Design Space, leave the cutter powered on, and connect below.'
                  : 'No usable saved cutter key is available. Open Cricut Design Space, sign in and connect your selected cutter, then close it before connecting in Skarix.'}
              </p>
              <button
                className="secondary"
                disabled={busy || !window.skarix?.cricut}
                onClick={() => void openSetup()}
              >
                <ExternalLink size={16} />
                {setupOpened ? 'Open Design Space again' : 'Open Cricut Design Space'}
              </button>
            </section>
          )}
          <div className="sticker-actions">
            <label className="cutter-transport">
              Connection{' '}
              <select
                aria-label="Cutter connection type"
                value={transport}
                disabled={busy || connected || model.transports.length === 1}
                onChange={(e) => {
                  const value = e.target.value as 'usb' | 'ble';
                  setTransport(value);
                  try {
                    localStorage.setItem('skarix-cutter-transport', value);
                  } catch {}
                }}
              >
                {!mac && model.transports.includes('usb') && <option value="usb">USB</option>}
                <option value="ble">{mac ? 'Bluetooth LE' : 'Bluetooth LE (experimental)'}</option>
              </select>
            </label>
            {connected ? (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const next = await api.disconnect();
                    const key = await api.keyStatus(machine).catch(() => ({ available: false }));
                    setSavedKey(key.available);
                    setAuthorized(key.available);
                    return next;
                  })
                }
              >
                <Unplug size={16} />
                Disconnect
              </button>
            ) : (
              <button
                className="primary"
                disabled={busy || otherMachineConnected || (!savedKey && !authorized)}
                onClick={() => void connect()}
              >
                <Cable size={16} />
                Connect cutter
              </button>
            )}
            {!connected && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const next = await api.forgetKey(machine);
                    setSavedKey(false);
                    setAuthorized(false);
                    setSetupOpened(false);
                    return next;
                  })
                }
              >
                Forget saved key
              </button>
            )}
          </div>
          {!linux && !connected && !savedKey && (
            <label className="workflow-check">
              <input
                type="checkbox"
                checked={authorized}
                disabled={busy}
                onChange={(e) => setAuthorized(e.target.checked)}
              />
              <span>
                Use and remember my cutter key on this computer.
                <small>
                  Skarix protects the saved key with{' '}
                  {mac ? 'macOS Keychain' : 'your Windows account'}. Design Space sign-in is needed
                  only to get a new key. Login tokens are never saved by Skarix.
                </small>
              </span>
            </label>
          )}
          <p className="cutter-message" role="status">
            {state.message}
          </p>
          {cutting ? (
            <section className="cutter-test">
              <h3>
                {state.machine === 'joy-2' ? 'Joy 2 job in progress' : 'Sheet job in progress'}
              </h3>
              {state.cutSettings && state.machine !== 'joy-2' && (
                <p>
                  {state.cutSettings.materialName} · {state.cutSettings.pressureGrams} g ·{' '}
                  {state.cutSettings.passes} passes
                </p>
              )}
              <div className="sticker-actions">
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() =>
                    void run(() => (state.phase === 'paused' ? api.resume() : api.pause()))
                  }
                >
                  {state.phase === 'paused' ? 'Resume' : 'Pause'}
                </button>
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() => void run(() => api.cancel())}
                >
                  {state.machine === 'joy-2' ? 'Cancel job' : 'Cancel cut'}
                </button>
              </div>
            </section>
          ) : matless ? (
            matlessJob ? (
              <section className="cutter-test">
                {matlessJob.cuts > 0 && <p>{cutSettingsSummary(matlessJob.settings)}</p>}
                {materialIssue && <p role="alert">{materialIssue}</p>}
                <label className="workflow-check">
                  <input
                    type="checkbox"
                    checked={materialReady}
                    disabled={busy || !connected || !!materialIssue}
                    onChange={(e) => setMaterialReady(e.target.checked)}
                  />
                  I reviewed the paths, have enough Smart Vinyl and installed the{' '}
                  {matlessJob.draws ? 'black Joy pen' : 'Joy blade'}.
                </label>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !active ||
                    !connected ||
                    !materialReady ||
                    !state.capabilities.cut ||
                    !!materialIssue
                  }
                  onClick={() =>
                    void run(async () => {
                      setMaterialReady(false);
                      return api.cutSheet(matlessJob.job, 0, true);
                    })
                  }
                >
                  <Scissors size={16} /> Start job
                </button>
                <p>
                  Feed the vinyl straight when prompted. Joy 2 loads, measures and ejects it
                  automatically.
                </p>
              </section>
            ) : (
              <p>Prepare a matless layout in the Editor to enable a Joy 2 job.</p>
            )
          ) : prepared && job && selected ? (
            <section className="cutter-test">
              <label>
                {joyPrint ? 'Printed half' : 'Printed sheet'}{' '}
                <select
                  aria-label={joyPrint ? 'Mat to cut' : 'Sheet to cut'}
                  value={sheetIndex}
                  disabled={busy}
                  onChange={(e) => {
                    setSheetIndex(Number(e.target.value));
                    setPrinted(false);
                    setMaterialReady(false);
                  }}
                >
                  {prepared.sheets.map((sheet, index) => (
                    <option key={index} value={index}>
                      {joyPrint
                        ? `Mat ${sheet.sheet} · PDF page ${sheet.frontPdfPage} · ${sheet.half} half`
                        : `Sheet ${index + 1} · front PDF page ${sheet.frontPdfPage} · ${sheet.contours.length} cuts`}
                    </option>
                  ))}
                </select>
              </label>
              <p>{cutSettingsSummary(prepared.settings)}</p>
              {materialIssue && <p role="alert">{materialIssue}</p>}
              {connected && !state.capabilities.registrationScan && (
                <p role="alert">Registration scanning is unavailable for this connection.</p>
              )}
              {joyPrint ? (
                <p>
                  Trim PDF page {selected.frontPdfPage} along the dashed center line. Place the{' '}
                  <strong>{selected.half} half</strong> face up with <strong>TOP</strong> pointing
                  toward the machine. Keep all four registration marks visible.
                </p>
              ) : (
                <p>
                  Place the printed sheet in portrait orientation at the upper-left of the mat’s
                  adhesive grid, with its printed arrow at the upper left pointing toward the
                  machine. Leave all four black marks visible.
                </p>
              )}
              <label className="workflow-check">
                <input
                  type="checkbox"
                  checked={printed}
                  disabled={busy}
                  onChange={(e) => {
                    setPrinted(e.target.checked);
                    setMaterialReady(false);
                  }}
                />
                I printed the selected front page from this prepared job at 100% / Actual size on{' '}
                {prepared.paper === 'a4' ? 'A4' : 'US Letter'}.
                {joyPrint && ` The number on my half matches Mat ${selected.sheet}.`}
              </label>
              <label className="workflow-check">
                <input
                  type="checkbox"
                  checked={materialReady}
                  disabled={busy || !printed}
                  onChange={(e) => setMaterialReady(e.target.checked)}
                />
                {joyPrint
                  ? 'I installed the Joy 2 fine-point blade and secured this half at the upper-left of the mat’s adhesive grid.'
                  : 'The fine-point blade is installed and this printed sheet is secured on the mat as shown above.'}
              </label>
              <button
                className="primary"
                disabled={
                  busy ||
                  !active ||
                  !connected ||
                  !printed ||
                  !materialReady ||
                  !state.capabilities.cut ||
                  !state.capabilities.registrationScan ||
                  !!materialIssue
                }
                onClick={() =>
                  void run(async () => {
                    setPrinted(false);
                    setMaterialReady(false);
                    return api.cutSheet(job, sheetIndex, true);
                  })
                }
              >
                <Scissors size={16} />
                {joyPrint ? 'Cut mat' : 'Cut sheet'}
              </button>
              {joyPrint ? (
                <p className="muted">
                  Guide the mat to the rollers when prompted. Joy 2 loads and unloads it
                  automatically. Each half requires a new registration scan. A failed scan cancels
                  the cut.
                </p>
              ) : (
                <p className="muted">
                  Load the mat when prompted. Skarix measures it, scans the registration marks, and
                  cuts only this sheet’s contours using the saved pressure and passes. A failed scan
                  cancels the job. An Explore 5 USB sticker sheet cut successfully at 80 g, one
                  pass. Check alignment when changing paper, material, or settings.
                </p>
              )}
            </section>
          ) : (
            <p>Prepare the marked print sheets in Skarix to enable their matching cut job.</p>
          )}
          {connected && (
            <p className="muted">
              {state.name} · Firmware {state.firmware} · Encrypted{' '}
              {state.transport === 'usb' ? 'USB' : 'Bluetooth'} connection
            </p>
          )}
        </>
      )}
      {error && (
        <p className="workflow-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
