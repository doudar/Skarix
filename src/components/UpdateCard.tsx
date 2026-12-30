import {
  CircleAlert,
  CircleArrowUp,
  Download,
  ExternalLink,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';

export type UpdateControls = {
  state: UpdateState;
  action: (action: 'checkNow' | 'download' | 'cancel' | 'viewRelease') => void;
  openInstaller: () => void;
  installBusy: boolean;
  installDisabled: boolean;
};

const megabytes = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MB`;
const percent = ({ total, transferred }: UpdateState) =>
  total ? Math.min(100, Math.floor((transferred / total) * 100)) : 0;

function updateLabels(state: UpdateState) {
  const version = state.update?.latestVersion;
  if (!version) return { title: 'Update check failed', badge: '' };
  switch (state.status) {
    case 'downloading':
      return { title: `Downloading Skarix ${version}`, badge: `Downloading ${percent(state)}%` };
    case 'verifying':
      return { title: `Verifying Skarix ${version}…`, badge: 'Verifying…' };
    case 'ready':
      return { title: `Skarix ${version} is verified and ready`, badge: `${version} ready` };
    case 'error':
      return { title: `Couldn’t download Skarix ${version}`, badge: 'Update failed' };
    case 'checking':
      return { title: 'Checking for updates…', badge: 'Checking…' };
    default:
      return { title: `Skarix ${version} is available`, badge: `Update ${version}` };
  }
}

export function UpdateNotice({ state, onClick }: { state: UpdateState; onClick: () => void }) {
  if (!state.update) return null;
  const { badge } = updateLabels(state);
  const Icon =
    state.status === 'ready' ? ShieldCheck : state.status === 'error' ? CircleAlert : Download;
  return (
    <button
      className="skarix-update-notice"
      aria-label={`${badge}. Open updates`}
      onClick={onClick}
    >
      <Icon size={15} aria-hidden="true" />
      <span>{badge}</span>
    </button>
  );
}

function installStep(platform?: string) {
  if (platform === 'darwin')
    return { label: 'Open disk image', hint: 'Drag Skarix to Applications and choose Replace.' };
  if (platform === 'linux')
    return { label: 'Save and launch', hint: 'Choose where to save the new AppImage.' };
  return { label: 'Install update', hint: 'Follow the installer prompts.' };
}

// Home and Settings share the same download, progress and explicit install steps.
export default function UpdateCard({
  state,
  action,
  openInstaller,
  installBusy,
  installDisabled,
  showNotes,
  dismiss,
}: UpdateControls & { showNotes?: () => void; dismiss?: () => void }) {
  const { status, update, error, simulation } = state;
  const downloading = status === 'downloading' || status === 'verifying';
  const ready = status === 'ready';
  const checking = status === 'checking';
  if (!update && !error) return null;

  const { title } = updateLabels(state);
  const installer = installStep(window.skarix?.platform);
  function description() {
    if (!update) return;
    if (downloading) return `${megabytes(state.transferred)} of ${megabytes(state.total)}`;
    if (ready) {
      if (simulation) return 'This test keeps Skarix open and installs nothing.';
      if (installDisabled && !installBusy) return 'Finish your current work before installing.';
      return `Skarix will save your draft and close. ${installer.hint}`;
    }
    if (!update.canDownload)
      return 'No verified installer for this device yet. See GitHub for download options.';
    const label = showNotes ? `Current version ${state.currentVersion}` : update.installerName;
    const size = update.downloadSize ? ` · ${megabytes(update.downloadSize)}` : '';
    return (status === 'cancelled' ? 'Download cancelled. ' : '') + label + size;
  }
  const Icon = error ? CircleAlert : ready ? ShieldCheck : CircleArrowUp;
  return (
    <section className="update-card" aria-label="Software update">
      <div className="update-card-icon">
        <Icon size={22} aria-hidden="true" />
      </div>
      <div className="update-card-copy">
        <strong role="status">
          {simulation && showNotes && 'Simulation · '}
          {title}
        </strong>
        {status === 'downloading' && <span> · {percent(state)}%</span>}
        {error && <p role="alert">{error}</p>}
        {update && <p>{description()}</p>}
        {downloading && (
          <progress aria-label="Update download" max={state.total || 1} value={state.transferred} />
        )}
      </div>
      <div className="update-card-actions">
        {update && showNotes && (
          <button className="update-notes-link" disabled={installBusy} onClick={showNotes}>
            Release notes
          </button>
        )}
        {update && (!showNotes || !update.canDownload) && (
          <button
            className="update-notes-link"
            disabled={installBusy}
            onClick={() => action('viewRelease')}
          >
            View release on GitHub <ExternalLink size={14} />
          </button>
        )}
        {!update && showNotes && (
          <button
            className="secondary compact"
            disabled={checking}
            onClick={() => action('checkNow')}
          >
            <RotateCcw size={15} /> Retry
          </button>
        )}
        {downloading && (
          <button className="secondary compact" onClick={() => action('cancel')}>
            Cancel download
          </button>
        )}
        {ready && (
          <button
            className="primary compact"
            disabled={installBusy || installDisabled}
            onClick={openInstaller}
          >
            {installBusy ? <LoaderCircle className="spin" size={15} /> : <ExternalLink size={15} />}
            {installBusy
              ? 'Preparing update…'
              : simulation
                ? 'Test installer handoff'
                : installer.label}
          </button>
        )}
        {update?.canDownload && !ready && !downloading && (
          <button
            className="primary compact"
            disabled={checking}
            onClick={() => action('download')}
          >
            <Download size={15} />
            {status === 'error' || status === 'cancelled' ? 'Retry download' : 'Download update'}
          </button>
        )}
        {dismiss && !downloading && !ready && (
          <button className="icon-button" aria-label="Dismiss update notice" onClick={dismiss}>
            <X size={16} />
          </button>
        )}
      </div>
    </section>
  );
}
