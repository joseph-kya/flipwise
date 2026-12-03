import { useMemo, useState } from 'react';
import { useSubjects } from '../contentCatalog';
import type { AppearanceSettings } from '../settings';
import { Button, ChevronLeft, IconButton } from '../ui';
import { EXPLAINER_PANELS, Explainer } from './Explainer';
import { LookStep, type LookSettings } from './LookStep';
import { OnboardingProgress, OnboardingStage } from './OnboardingStage';

/** Pick a look, then the explainer panels. */
const TOTAL = EXPLAINER_PANELS + 1;

/**
 * Settings → Replay intro (#/intro; #/how-it-works redirects here).
 * Replays Pick a look and the 3-step animated explainer on the same full-screen interactive
 * gradient stage. Only appearance settings change; flipwise.onboarded.v1 and sign-in are untouched.
 */
export function HowItWorksPage({
  appearance,
  onAppearance,
  onDone,
}: {
  appearance: LookSettings;
  onAppearance: (patch: Partial<AppearanceSettings>) => void;
  onDone?: () => void;
}) {
  const [index, setIndex] = useState(0);
  const subjects = useSubjects();
  const courseNames = useMemo(() => subjects.map((s) => s.name).slice(0, 3), [subjects]);

  const finish = () => {
    if (onDone) onDone();
    else location.hash = '#/settings';
  };

  const back = () => {
    if (index > 0) setIndex(index - 1);
    else finish();
  };

  return (
    <OnboardingStage stageIndex={index} className="ob-replay">
      <div className="ob-top">
        <IconButton
          ariaLabel={index > 0 ? 'Back' : 'Back to Settings'}
          className="ob-back"
          onClick={back}
        >
          <ChevronLeft size={22} />
        </IconButton>
        <OnboardingProgress index={index} total={TOTAL} ariaLabel="Intro progress" />
        <button type="button" className="ob-skip" onClick={finish}>
          Close
        </button>
      </div>
      <main id="main" className="ob-body">
        <div key={index === 0 ? 'look' : 'learn'} className="ob-step">
          {index === 0 ? (
            <LookStep settings={appearance} onChange={onAppearance} />
          ) : (
            <Explainer index={index - 1} onIndex={(i) => setIndex(i + 1)} courseNames={courseNames} />
          )}
        </div>
      </main>
      <div className="ob-actions">
        <div className="ob-actions-inner">
          <Button
            variant="primary"
            size="full"
            onClick={() => {
              if (index < TOTAL - 1) setIndex(index + 1);
              else finish();
            }}
          >
            {index < TOTAL - 1 ? 'Next' : 'Done'}
          </Button>
        </div>
      </div>
    </OnboardingStage>
  );
}
