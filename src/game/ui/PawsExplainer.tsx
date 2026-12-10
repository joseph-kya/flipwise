import type { CSSProperties } from 'react';
import { STUDY_DAY_START_HOUR } from '../../calendar/dailyStats';
import { plural } from '../../plural';
import { Sheet } from '../../ui';
import { itemById, SHOP_ITEMS } from '../catalog';
import { studyLevel } from '../levels';
import {
  DAILY_GOAL_BONUS, DAILY_GOAL_CARDS, DAILY_SOFT_CAP, FIRST_REVIEW_BONUS,
  PAWS_PER_RATING, STREAK_BONUS_MAX, STREAK_MAX_DAYS,
} from '../points';
import { DAY_MS, FULLNESS_LOSS_PER_DAY, HUNGRY_FULLNESS, STINK_AFTER_MS } from '../state';
import { PawGlyph } from './PawGlyph';

const sv = (v: Record<string, string | number>) => v as CSSProperties;
const kibble = itemById('kibble')!;
const bath = itemById('bath')!;
const food = SHOP_ITEMS.filter((item) => item.kind === 'food' && !item.cleans).map((item) => item.price);
const wardrobe = SHOP_ITEMS.filter((item) => item.kind === 'cosmetic').map((item) => item.price);

export function PawsExplainer({ balance, today, earnedTotal, open, onClose }: {
  balance: number; today: number; earnedTotal: number; open: boolean; onClose: () => void;
}) {
  const level = studyLevel(earnedTotal);
  return (
    <Sheet
      band={false}
      open={open}
      title="How paws work"
      leading={<span className="gm-paws-icon"><PawGlyph size={25} /></span>}
      onClose={onClose}
    >
      <div className="gm-explainer">
        <dl className="gm-paws-totals tabular">
          <div><dt>Paw balance</dt><dd>{plural(balance, 'paw')}</dd></div>
          <div><dt>Earned today</dt><dd>+{today}</dd></div>
        </dl>
        <section className="gm-level-card" aria-label={`Study level ${level.level}`}>
          <div className="gm-level-card-head tabular">
            <span className="gm-level-card-title">
              <span className="gm-level-badge">Lv {level.level}</span>
              <span>Study level</span>
            </span>
            <span className="gm-level-card-next">{plural(level.remaining, 'paw')} to Lv {level.level + 1}</span>
          </div>
          <span
            className="gm-meter"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={level.neededForNext}
            aria-valuenow={level.intoLevel}
            aria-label={`Progress to level ${level.level + 1}`}
          >
            <span className="gm-meter-fill gm-level-meter-fill" style={sv({ '--v': level.progress })} />
          </span>
          <p className="gm-level-card-sub tabular">
            {plural(level.earnedTotal, 'lifetime paw')} earned. Spending paws never lowers your level.
          </p>
        </section>
        <section className="gm-paws-guide">
          <h3>Earn paws by studying</h3>
          <dl className="gm-paws-ratings tabular">
            {Object.entries(PAWS_PER_RATING).map(([rating, paws]) => (
              <div key={rating}><dt>{rating}</dt><dd>+{paws}</dd></div>
            ))}
          </dl>
          <ul>
            <li>Your best rating per card counts. Study days start at {STUDY_DAY_START_HOUR} a.m.</li>
            <li><strong>+{FIRST_REVIEW_BONUS}</strong> for a card’s first review. <strong>+{DAILY_GOAL_BONUS}</strong> for {DAILY_GOAL_CARDS} different cards in a day.</li>
            <li>Big study days still pay, just a little less per card after your first {DAILY_SOFT_CAP} paws, so steady daily study beats cramming.</li>
            <li>Study daily for a streak bonus, up to <strong>+{STREAK_BONUS_MAX * 100}%</strong> on day {STREAK_MAX_DAYS}.</li>
          </ul>
        </section>
        <section className="gm-paws-guide">
          <h3>Look after your puppy</h3>
          <p>Food costs {Math.min(...food)}–{Math.max(...food)} paws, including kibble for {kibble.price}. Baths cost {bath.price} and cosmetics cost {Math.min(...wardrobe)}–{Math.max(...wardrobe)} paws.</p>
          <p>Fullness drops {FULLNESS_LOSS_PER_DAY} points a day, even while you’re away. Your puppy gets hungry below {HUNGRY_FULLNESS} and stinky after {plural(STINK_AFTER_MS / DAY_MS, 'day')} without a meal or bath.</p>
          <p className="gm-paws-reassurance"><strong>Honest ratings never cost paws.</strong> Your puppy never dies.</p>
        </section>
      </div>
    </Sheet>
  );
}
