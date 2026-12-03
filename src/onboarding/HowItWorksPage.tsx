import { useMemo, useState } from 'react';
import { useSubjects } from '../contentCatalog';
import { Button } from '../ui';
import { EXPLAINER_PANELS, Explainer } from './Explainer';

/**
 * Settings → Replay intro (#/intro) & How Flipwise works (#/how-it-works).
 * Replays the 3-step animated explainer without touching flipwise.onboarded.v1 or sign-in.
 */
export function HowItWorksPage({ onDone }: { onDone?: () => void } = {}) {
  const [index, setIndex] = useState(0);
  const subjects = useSubjects();
  const courseNames = useMemo(() => subjects.map((s) => s.name).slice(0, 3), [subjects]);

  const finish = () => {
    if (onDone) onDone();
    else location.hash = '#/settings';
  };

  return (
    <div className="section-stack xp-replay">
      <Explainer index={index} onIndex={setIndex} courseNames={courseNames} />
      <div className="xp-replay-actions">
        {index > 0 && (
          <Button variant="secondary" onClick={() => setIndex(index - 1)}>
            Back
          </Button>
        )}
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
  );
}
