import { useEffect, useRef, useState } from 'react';
import { Bluetooth, Check, Download, Gauge, KeyRound, Scissors, X } from 'lucide-react';
import type { CutterState } from '../lib/cutter';
import {
  SETUP_STEPS,
  nextSetupStep,
  preferJoy2,
  setupError,
  type SetupProgress,
  type SetupStatus,
  type SetupStep,
} from '../lib/joy-setup';

const OPEN = 'skarix-open-joy-setup',
  CHANGED = 'skarix-joy-setup-changed';
/** Any screen can ask for setup. The app owns the one dialog. */
export const openJoySetup = () => window.dispatchEvent(new Event(OPEN));

export const refreshJoySetup = () => window.dispatchEvent(new Event(CHANGED));

export function useJoySetupRequest(open: () => void) {
  useEffect(() => {
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, [open]);
}
/** Undefined while loading, and on systems that connect through Design Space. */
export function useJoySetupStatus() {
  const [status, setStatus] = useState<SetupStatus>();
  useEffect(() => {
    let active = true;
    const refresh = () =>
      void window.skarix?.setup
        ?.status()
        .then((next) => active && setStatus(next))
        .catch(() => {});
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => {
      active = false;
      window.removeEventListener(CHANGED, refresh);
    };
  }, []);
  return status;
}

export function JoySetupSettings({ onOpen }: { onOpen: () => void }) {
  const status = useJoySetupStatus();
  const ready = status?.engine && status.key;
  return (
    <section className="cricut-setup" aria-label="Cricut Setup">
      <h3>Cut with a Cricut Joy 2</h3>
      <p>
        Connect your Joy 2 over Bluetooth and cut straight from Skarix. You set it up once. You can
        design, print and export without it. Other cutters don’t work on Linux yet.
      </p>
      <p role="status">
        {!status ? 'Checking…' : ready ? 'Joy 2 is set up.' : 'Joy 2 is not set up yet.'}
      </p>
      <div className="sticker-actions">
        <button className={ready ? 'secondary' : 'primary'} disabled={!status} onClick={onOpen}>
          {ready ? 'Open Joy 2 setup' : 'Set up Joy 2'}
        </button>
      </div>
    </section>
  );
}

const LABELS: Record<SetupStep, { title: string; icon: typeof Check }> = {
  engine: { title: 'Get the cutting engine', icon: Download },
  account: { title: 'Sign in to Cricut', icon: KeyRound },
  speed: { title: 'Cut without pauses', icon: Gauge },
  connect: { title: 'Connect your Joy 2', icon: Bluetooth },
};
const megabytes = (bytes: number) => Math.round(bytes / 1e6);

function EngineProgress({ progress }: { progress: SetupProgress }) {
  if (progress.phase === 'unpack')
    return (
      <div className="joy-setup-progress">
        <progress aria-label="Unpacking" />
        <span role="status">Download complete. Unpacking and checking it…</span>
      </div>
    );
  return (
    <div className="joy-setup-progress">
      <progress aria-label="Downloading" value={progress.done} max={progress.total} />
      <span>
        {megabytes(progress.done)} of {megabytes(progress.total)} MB
      </span>
    </div>
  );
}

/** Shown with both steps that involve Cricut. The main process also refuses without agreement. */
function CricutTerms({
  agreed,
  disabled,
  onChange,
}: {
  agreed: boolean;
  disabled: boolean;
  onChange: (agreed: boolean) => void;
}) {
  return (
    <div className="joy-setup-terms">
      <p>
        <strong>Cricut has not approved this.</strong> Skarix is not a Cricut app. It uses part of
        Cricut’s software and signs in the way Design Space does. This may break{' '}
        <a href="https://cricut.com/en/legal#terms-of-use" target="_blank" rel="noreferrer">
          Cricut’s Terms of Use
        </a>
        , and Cricut can close accounts that break them.
      </p>
      <label className="workflow-check">
        <input
          type="checkbox"
          checked={agreed}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        I understand the risk to my Cricut account and want to continue.
      </label>
    </div>
  );
}

export default function JoySetupDialog({
  editing,
  onClose,
  onTestCut,
}: {
  /** A test cut opens a new project, which would drop an unsaved design. */
  editing: boolean;
  onClose: () => void;
  onTestCut: () => void;
}) {
  const setup = window.skarix!.setup!,
    cutter = window.skarix!.cutter!;
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<SetupStatus>();
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [machine, setMachine] = useState<CutterState>();
  const [skippedSpeed, setSkippedSpeed] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [working, setWorking] = useState<SetupStep>();
  const [error, setError] = useState('');
  const connected = machine?.status === 'connected' && machine.encrypted;
  const step = status && nextSetupStep(status, { skippedSpeed, connected });

  useEffect(() => {
    dialog.current!.showModal();
    let active = true;
    const stops = [
      setup.onProgress((next) => active && setProgress(next)),
      setup.onChanged(() => void setup.status().then((next) => active && setStatus(next))),
      cutter.onState((next) => active && setMachine(next)),
    ];
    void cutter.state().then((next) => active && setMachine((now) => now ?? next));
    void setup
      .status()
      .then((next) => {
        if (!active) return;
        setStatus(next);
        // A download keeps going when this window is closed and opened again.
        setProgress(next.progress);
      })
      .catch((e) => active && setError(setupError(e)));
    return () => {
      active = false;
      for (const stop of stops) stop();
      refreshJoySetup();
    };
  }, [setup, cutter]);
  // The download may have been started from an earlier visit to this window.
  const downloading = !!progress;
  useEffect(() => {
    if (!downloading) void setup.status().then(setStatus, () => {});
  }, [downloading, setup]);
  useEffect(() => {
    if (status?.engine && status.key) preferJoy2();
  }, [status]);

  async function act(name: SetupStep, action: () => Promise<unknown>) {
    setWorking(name);
    setError('');
    try {
      await action();
    } catch (e) {
      const text = setupError(e);
      // Closing a window or pressing Cancel needs no error message.
      if (!/cancelled\.$/.test(text)) setError(text);
    } finally {
      await setup.status().then(setStatus, () => {});
      setWorking(undefined);
    }
  }
  const busy = !!working || downloading;
  const connecting = working === 'connect' || machine?.status === 'connecting';

  const terms = <CricutTerms agreed={agreed} disabled={busy} onChange={setAgreed} />;
  const content: Record<SetupStep, () => React.ReactNode> = {
    engine: () => (
      <>
        <p>
          Skarix cuts with the engine from Cricut’s own app. This step downloads that app from
          Cricut (410 MB), keeps only the engine and deletes the rest. You need about 1 GB of free
          space for a few minutes.
        </p>
        {progress ? (
          <>
            <EngineProgress progress={progress} />
            <button className="secondary" onClick={() => void setup.cancelEngine()}>
              Cancel
            </button>
          </>
        ) : (
          <>
            {terms}
            <button
              className="primary"
              disabled={busy || !agreed}
              onClick={() => void act('engine', () => setup.getEngine(agreed))}
            >
              <Download size={16} /> Download the engine
            </button>
          </>
        )}
      </>
    ),
    account: () => (
      <>
        <p>
          A Joy 2 only listens to apps that have its key. Skarix asks Cricut for that key with your
          Cricut account. Cricut’s own sign-in page opens in a new window. Skarix saves the key on
          this computer, never your password or sign-in.
        </p>
        {terms}
        <button
          className="primary"
          disabled={busy || !agreed}
          onClick={() => void act('account', () => setup.signIn(agreed))}
        >
          <KeyRound size={16} />
          {working === 'account' ? 'Waiting for you to sign in…' : 'Sign in to Cricut'}
        </button>
      </>
    ),
    speed: () => (
      <>
        <p>
          Linux talks to the Joy 2 slowly, so it can stop for a few seconds between shapes. Skarix
          can fix that with a small helper. Your computer asks for your password once to install it.
        </p>
        <div className="joy-setup-actions">
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act('speed', setup.speedUp)}
          >
            <Gauge size={16} />
            {working === 'speed' ? 'Waiting for your permission…' : 'Turn on faster cutting'}
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              setError('');
              setSkippedSpeed(true);
            }}
          >
            Skip for now
          </button>
        </div>
      </>
    ),
    connect: () =>
      status?.bluetooth === 'missing' ? (
        <>
          <p>
            Skarix can’t find a Bluetooth adapter. The Joy 2 has no USB connection, so your computer
            needs Bluetooth. A USB Bluetooth adapter works too.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act('connect', setup.status)}
          >
            Check again
          </button>
        </>
      ) : status?.bluetooth === 'off' ? (
        <>
          <p>Bluetooth is turned off on this computer.</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act('connect', setup.turnOnBluetooth)}
          >
            <Bluetooth size={16} /> Turn on Bluetooth
          </button>
        </>
      ) : (
        <>
          <ul>
            <li>Plug in your Joy 2, turn it on and keep it nearby.</li>
            <li>Close the Cricut app on your phone, tablet and other computers.</li>
            <li>You don’t need to pair it in your Bluetooth settings.</li>
          </ul>
          <div className="joy-setup-actions">
            <button
              className="primary"
              disabled={busy || connecting}
              onClick={() => void act('connect', () => cutter.connectSaved('ble', 'joy-2'))}
            >
              <Bluetooth size={16} /> {connecting ? 'Connecting…' : 'Connect'}
            </button>
            {connecting && (
              <button
                className="secondary"
                onClick={() => void cutter.disconnect().catch(() => {})}
              >
                Cancel
              </button>
            )}
          </div>
          {connecting && (
            <p className="muted" role="status">
              {machine?.message} This can take half a minute.
            </p>
          )}
        </>
      ),
  };

  const at = step === 'done' ? SETUP_STEPS.length : step ? SETUP_STEPS.indexOf(step) : -1;
  return (
    <dialog
      ref={dialog}
      className="modal joy-setup"
      aria-labelledby="joy-setup-title"
      onClose={onClose}
    >
      <div className="modal-heading">
        <div>
          <h2 id="joy-setup-title">
            {step === 'done' ? 'Your Joy 2 is ready' : 'Set up your Joy 2'}
          </h2>
          <p>
            {step === 'done'
              ? status!.keySaved
                ? 'You won’t need to do this again on this computer.'
                : 'You will need to sign in to Cricut again next time you open Skarix, because no desktop keyring could save the key.'
              : 'You do this once. It takes about five minutes.'}
          </p>
        </div>
        <button className="icon-button" aria-label="Close" onClick={() => dialog.current!.close()}>
          <X size={18} />
        </button>
      </div>
      {step && (
        <ol className="joy-setup-steps">
          {SETUP_STEPS.filter((name) => name !== 'speed' || status.quick !== 'unavailable').map(
            (name) => {
              const { title, icon: Icon } = LABELS[name];
              const index = SETUP_STEPS.indexOf(name);
              const skipped = name === 'speed' && status.quick === 'off' && index < at;
              const state = index === at ? 'current' : index < at && !skipped ? 'done' : 'waiting';
              return (
                <li key={name} data-state={state} aria-current={index === at ? 'step' : undefined}>
                  <span className="joy-setup-mark">
                    {state === 'done' ? <Check size={16} /> : <Icon size={16} />}
                  </span>
                  <div>
                    <h3>
                      {title}
                      {name === 'speed' && <small> optional</small>}
                      {state === 'done' && <span className="visually-hidden"> (done)</span>}
                    </h3>
                    {skipped && (
                      <button className="text-button" onClick={() => setSkippedSpeed(false)}>
                        Skipped. Set up now
                      </button>
                    )}
                    {index === at && content[name]()}
                    {index === at && error && (
                      <p role="alert" className="workflow-error">
                        {error}
                      </p>
                    )}
                  </div>
                </li>
              );
            },
          )}
        </ol>
      )}
      {!step && (error ? <p role="alert">{error}</p> : <p role="status">Checking…</p>)}
      {step === 'done' && (
        <div className="joy-setup-done">
          <p>
            Try a small heart on a scrap of Smart Vinyl first, at least 13 cm (5 in) long. It shows
            whether the blade cuts through the vinyl and leaves the backing whole.
          </p>
          {editing && (
            <p role="status">
              You have unsaved work open. Save or cancel your design first, then come back to make a
              test cut.
            </p>
          )}
          <div className="joy-setup-actions">
            <button
              className="primary"
              disabled={editing}
              onClick={() => {
                dialog.current!.close();
                onTestCut();
              }}
            >
              <Scissors size={16} /> Make a test cut
            </button>
            <button className="secondary" onClick={() => dialog.current!.close()}>
              Close
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
