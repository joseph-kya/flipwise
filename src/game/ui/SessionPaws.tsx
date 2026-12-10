import { useEffect, useState } from 'react';
import { AnimatedNumber } from '../../motion';
import type { EffectiveMotion } from '../../settings';
import { PawGlyph } from './PawGlyph';
import './game-ui.css';

export interface GameReward {
  name: string;
  earnedTotal: number;
  hungry: boolean;
}

export function SessionPaws({ reward, startingPaws, motion, bestCombo = 0 }: {
  reward: GameReward; startingPaws: number; motion: EffectiveMotion; bestCombo?: number;
}) {
  // Keep the result stable if new reviews sync in while this summary is open.
  const [paws] = useState(() => Math.max(0, reward.earnedTotal - startingPaws));
  const [countUp, setCountUp] = useState(false);
  useEffect(() => {
    if (motion !== 'full' || paws === 0) return;
    const timer = window.setTimeout(() => setCountUp(true), 120);
    return () => window.clearTimeout(timer);
  }, [motion, paws]);

  const unit = paws === 1 ? 'paw' : 'paws';
  const shown = motion === 'full' && !countUp ? 0 : paws;
  return (
    <div className="gm-reward">
      <span className="gm-reward-icon"><PawGlyph size={24} /></span>
      <div>
        <p className="gm-reward-title">
          <span className="sr-only">+{paws} {unit} for {reward.name}</span>
          <span aria-hidden="true">+<AnimatedNumber value={shown} motion={motion} /> {unit} for {reward.name}</span>
        </p>
        {bestCombo >= 3 && <p className="gm-reward-combo tabular">Best combo: {bestCombo}×</p>}
        {reward.hungry && <a className="gm-reward-nudge" href="#/">{reward.name} is hungry. Time for a meal!</a>}
      </div>
    </div>
  );
}
