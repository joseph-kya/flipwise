import type { IntegrityReport } from './integrity';

export interface SafetyBannerProps {
  persistenceDenied: boolean;
  persistDismissed: boolean;
  onDismissPersist: () => void;
  integrity: IntegrityReport | null;
  integrityDismissed: boolean;
  onDismissIntegrity: () => void;
}

export function SafetyBanner({
  persistenceDenied,
  persistDismissed,
  onDismissPersist,
  integrity,
  integrityDismissed,
  onDismissIntegrity,
}: SafetyBannerProps) {
  const showIntegrity = Boolean(integrity && !integrity.ok && !integrityDismissed);
  const showPersist = persistenceDenied && !persistDismissed;

  if (!showIntegrity && !showPersist) return null;

  return (
    <div className="safety-banners">
      {showIntegrity && integrity && (
        <aside className="safety-banner safety-banner-error" role="alert">
          <div className="safety-banner-body">
            <strong className="safety-banner-title">Possible data issue detected</strong>
            <p className="safety-banner-text">
              {integrity.issues.map((issue) => issue.summary).join(' ')} Nothing was modified.
              Consider restoring a backup in Settings → Data.
            </p>
          </div>
          <div className="safety-banner-actions">
            <a className="safety-banner-link" href="#/settings/data">
              Open backups
            </a>
            <button
              type="button"
              className="safety-banner-dismiss"
              aria-label="Dismiss data integrity warning"
              onClick={onDismissIntegrity}
            >
              Dismiss
            </button>
          </div>
        </aside>
      )}

      {showPersist && (
        <aside className="safety-banner safety-banner-warn" role="status">
          <div className="safety-banner-body">
            <strong className="safety-banner-title">Browser storage isn’t persistent</strong>
            <p className="safety-banner-text">
              This browser (for example Safari) can clear site data after inactivity or low disk
              space. Download a backup or check your daily backups in Settings → Data.
            </p>
          </div>
          <div className="safety-banner-actions">
            <a className="safety-banner-link" href="#/settings/data">
              Open backups
            </a>
            <button
              type="button"
              className="safety-banner-dismiss"
              aria-label="Dismiss storage warning"
              onClick={onDismissPersist}
            >
              Dismiss
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}
