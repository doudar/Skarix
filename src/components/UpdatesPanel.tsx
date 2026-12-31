import { useState } from 'react';
import { Check, Copy, ExternalLink, LoaderCircle, RotateCcw, Terminal } from 'lucide-react';
import UpdateCard, { type UpdateControls } from './UpdateCard';

export const INITIAL_UPDATE_STATE: UpdateState = {
  currentVersion: __APP_VERSION__,
  status: 'idle',
  update: null,
  changelog: __APP_CHANGELOG__,
  lastChecked: null,
  transferred: 0,
  total: 0,
  error: '',
};

export default function UpdatesPanel(controls: UpdateControls) {
  const { state, action, installBusy } = controls;
  const [linkError, setLinkError] = useState<{ version: string; message: string } | null>(null);
  const [macAction, setMacAction] = useState<'copyMacCommand' | 'openTerminal' | null>(null);
  const [commandCopied, setCommandCopied] = useState(false);
  const [macError, setMacError] = useState('');
  const busy = ['downloading', 'verifying', 'checking'].includes(state.status);
  const desktop = Boolean(window.skarix?.releases);
  async function macHelp(action: 'copyMacCommand' | 'openTerminal') {
    if (macAction) return;
    setMacAction(action);
    setMacError('');
    try {
      const releases = window.skarix?.releases;
      if (!releases) throw new Error('Updates are unavailable.');
      await releases[action]();
      if (action === 'copyMacCommand') setCommandCopied(true);
    } catch {
      setMacError(
        action === 'copyMacCommand'
          ? 'Could not copy the command. Select and copy it below.'
          : 'Could not open Terminal. Open it from Applications → Utilities.',
      );
    } finally {
      setMacAction(null);
    }
  }
  return (
    <div className="updates-panel">
      {state.simulation && (
        <p className="update-simulation" role="status">
          Local update simulation · {state.simulation}. Uses a temporary profile and test data; no
          app installation.
        </p>
      )}
      <div className="settings-page-heading">
        <div>
          <h3>Updates</h3>
          <p>You’re using Skarix {state.currentVersion}.</p>
        </div>
        {desktop ? (
          <button
            className="secondary compact"
            disabled={busy || installBusy}
            onClick={() => action('checkNow')}
          >
            {state.status === 'checking' ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <RotateCcw size={14} />
            )}
            {state.status === 'checking' ? 'Checking…' : 'Check now'}
          </button>
        ) : (
          <a
            href="https://github.com/doudar/Skarix/releases/latest"
            target="_blank"
            rel="noreferrer"
          >
            Get the desktop app <ExternalLink size={14} />
          </a>
        )}
      </div>
      {desktop && (
        <p className="hint">
          {state.lastChecked
            ? `Last checked ${new Date(state.lastChecked).toLocaleString()}.`
            : 'Checks GitHub for stable releases at startup, every 15 minutes, and when you return to Skarix.'}
        </p>
      )}
      {state.status === 'up-to-date' && <p role="status">You’re up to date.</p>}
      <UpdateCard {...controls} installDisabled={controls.installDisabled || Boolean(macAction)} />
      {state.update && window.skarix?.platform === 'darwin' && (
        <details className="update-mac-help">
          <summary>Help with older unsigned Mac builds</summary>
          <p>
            Current releases are signed and notarized. This command is only for older unsigned
            builds you trust.
          </p>
          <pre>
            <code>xattr -dr com.apple.quarantine "/Applications/Skarix.app"</code>
          </pre>
          <div className="app-settings-actions">
            <button
              className="secondary compact"
              disabled={Boolean(macAction) || installBusy}
              onClick={() => void macHelp('copyMacCommand')}
            >
              {commandCopied ? <Check size={14} /> : <Copy size={14} />}
              {commandCopied ? 'Copied' : 'Copy command'}
            </button>
            <button
              className="secondary compact"
              disabled={Boolean(macAction) || installBusy}
              onClick={() => void macHelp('openTerminal')}
            >
              <Terminal size={14} /> Open Terminal
            </button>
          </div>
          {macError && (
            <p className="error-box" role="alert">
              {macError}
            </p>
          )}
        </details>
      )}
      <section className="update-history" aria-label="Changelog">
        <h4>Changelog</h4>
        {state.changelog.length === 0 && (
          <p className="hint">Release notes are available after checking for updates.</p>
        )}
        {state.changelog.map((release) => {
          const published = release.publishedAt ? new Date(release.publishedAt) : null;
          return (
            <article
              key={release.version}
              className="update-changelog"
              aria-label={`Skarix ${release.version}`}
            >
              <div className="update-release-meta">
                <span className="update-version">{release.version}</span>
                {release.isNew && <span className="update-release-badge new">New</span>}
                {release.isInstalled && (
                  <span className="update-release-badge installed">Installed</span>
                )}
                {published && Number.isFinite(published.getTime()) && (
                  <time dateTime={release.publishedAt || undefined}>
                    {published.toLocaleDateString('en-US', {
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC',
                    })}
                  </time>
                )}
              </div>
              <div className="update-release-body">
                <h4 className="update-release-heading">
                  {release.releaseHeading || `Skarix ${release.version}`}
                </h4>
                <div
                  onClick={(event) => {
                    const anchor = (event.target as HTMLElement).closest('a');
                    if (!anchor) return;
                    event.preventDefault();
                    setLinkError(null);
                    void window.skarix?.releases?.openLink(anchor.href).catch(() =>
                      setLinkError({
                        version: release.version,
                        message:
                          'Could not open the release notes link. Try viewing the release on GitHub.',
                      }),
                    );
                  }}
                  dangerouslySetInnerHTML={{
                    __html:
                      release.releaseNotesHtml || '<p>Release notes are available on GitHub.</p>',
                  }}
                />
                {linkError?.version === release.version && (
                  <p className="error-box" role="alert">
                    {linkError.message}
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
