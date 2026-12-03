import { useMemo, useState } from 'react';
import { useSubjects } from '../contentCatalog';
import { Button, ChevronLeft, IconButton } from '../ui';
import { EXPLAINER_PANELS, Explainer } from './Explainer';
import { OnboardingProgress, OnboardingStage } from './OnboardingStage';

/**
 * Settings → Replay intro (#/intro) & How Flipwise works (#/how-it-works).
 * Replays the 3-step animated explainer on the same full-screen interactive gradient stage
 * without touching flipwise.onboarded.v1 or sign-in.
 */
export function HowItWorksPage({ onDone }: { onDone?: () => void } = {}) {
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
        <OnboardingProgress index={index} total={EXPLAINER_PANELS} ariaLabel="Intro progress" />
        <button type="button" className="ob-skip" onClick={finish}>
          Close
        </button>
      </div>
      <main id="main" className="ob-body">
        <div className="ob-step">
          <Explainer index={index} onIndex={setIndex} courseNames={courseNames} />
        </div>
      </main>
      <div className="ob-actions">
        <div className="ob-actions-inner">
          <Button
            variant="primary"
            size="full"
            onClick={() => {
              if (index < EXPLAINER_PANELS - 1) setIndex(index + 1);
              else finish();
            }}
          >
            {index < EXPLAINER_PANELS - 1 ? 'Next' : 'Done'}
          </Button>
        </div>
      </div>
    </OnboardingStage>
  );
}
