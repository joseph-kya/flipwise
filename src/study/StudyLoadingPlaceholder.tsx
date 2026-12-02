import type { Lecture, Subject } from '../demoSubjects';

export function StudyLoadingPlaceholder({
  globalStudy,
  routeSubject,
  routeLecture,
}: {
  globalStudy: boolean;
  routeSubject?: Subject;
  routeLecture?: Lecture;
}) {
  return (
    <div className="study-loading" aria-busy="true" aria-live="polite" data-study-state="loading">
      <div className="page-header-wrap study-page-head">
        <div className="study-placeholder-back" aria-hidden="true" />
        <div className="page-head page-head-split" style={{ marginBottom: 0 }}>
          <div className="page-head-text">
            <h1 className="page-title">
              {!globalStudy && routeLecture
                ? routeLecture.title
                : !globalStudy && routeSubject
                  ? 'All lessons'
                  : 'Study'}
            </h1>
            {!globalStudy && routeSubject?.collectionLabel && (
              <p className="page-sub">{routeSubject.collectionLabel}</p>
            )}
          </div>
          <div className="study-head-actions study-placeholder-actions" aria-hidden="true" />
        </div>
      </div>
      <div className="study-layout">
        <div className="study-main">
          <div className="study-progress-mobile" aria-hidden="true">
            <div className="progress-meta">
              <span className="study-placeholder-line study-placeholder-sm" />
              <span className="study-placeholder-line study-placeholder-xs" />
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ transform: 'scaleX(0)' }} />
            </div>
          </div>
          <div className="card-deck">
            <section
              className="study-card study-card-placeholder"
              aria-label="Preparing study session"
            >
              <div className="card-meta" aria-hidden="true">
                <span className="study-placeholder-line study-placeholder-xs" />
                <span className="study-placeholder-line study-placeholder-xs" />
              </div>
              <div className="study-placeholder-body" aria-hidden="true">
                <span className="study-placeholder-line study-placeholder-lg" />
                <span className="study-placeholder-line study-placeholder-md" />
              </div>
              <div className="card-reveal-wrap" aria-hidden="true">
                <span className="study-placeholder-btn" />
              </div>
            </section>
          </div>
        </div>
        <aside className="study-sidebar" aria-hidden="true">
          <div className="group study-sidebar-placeholder" />
        </aside>
      </div>
    </div>
  );
}
