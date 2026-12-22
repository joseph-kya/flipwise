import { plural } from '../../plural';
import { Sheet } from '../../ui';
import { PawGlyph } from './PawGlyph';

export function PawsExplainer({ balance, today, open, onClose }: {
  balance: number; today: number; open: boolean; onClose: () => void;
}) {
  return (
    <Sheet
      band={false}
      open={open}
      title="Paws"
      subtitle="Earned naturally as you review"
      leading={<span className="gm-paws-icon"><PawGlyph size={24} /></span>}
      onClose={onClose}
    >
      <div className="gm-explainer">
        <dl className="gm-paws-totals tabular">
          <div>
            <dt>Balance</dt>
            <dd>{plural(balance, 'paw')}</dd>
          </div>
          <div>
            <dt>Today</dt>
            <dd>+{today}</dd>
          </div>
        </dl>
        <ul className="gm-paws-notes">
          <li>Every card you review earns paws — honest ratings always count.</li>
          <li>Daily streaks and steady study boost what you earn automatically.</li>
          <li>Spend paws on treats and accessories anytime. Your companion is always happy to see you.</li>
        </ul>
      </div>
    </Sheet>
  );
}
