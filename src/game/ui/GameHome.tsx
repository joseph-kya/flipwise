import { useState, type ReactNode } from 'react';
import { Button, ChevronDown, Sheet } from '../../ui';
import { plural } from '../../plural';
import { ItemArt, Puppy, PuppyStage, Room } from '../art';
import { SHOP_ITEMS, type CosmeticItem } from '../catalog';
import type { GameApi } from '../store';
import { PawGlyph } from './PawGlyph';
import { PuppyEditor } from './PuppyEditor';
import './game-ui.css';

const accessories = SHOP_ITEMS.filter((item): item is CosmeticItem => item.kind === 'cosmetic');

function Wardrobe({ game, onApply }: { game: GameApi; onApply: (item: CosmeticItem) => void }) {
  const pup = game.state.puppy!;
  const [selected, select] = useState(() => accessories.find(item => pup.equipped[item.slot] === item.id) ?? accessories[0]);
  const wearing = pup.equipped[selected.slot] === selected.id;
  const owned = game.state.owned.includes(selected.id);
  const short = !owned && game.balance < selected.price;
  const preview = { ...pup.equipped, [selected.slot]: selected.id };

  return (
    <div className="gm-editor">
      <div className="gm-preview">
        <Puppy breed={pup.breed} cosmetics={preview} title={`${pup.name} wearing the ${selected.name}`} />
      </div>
      <div className="gm-options" role="group" aria-label="Try on an accessory">
        {accessories.map(item => (
          <button
            key={item.id}
            type="button"
            className="gm-option"
            aria-pressed={item === selected}
            onClick={() => select(item)}
          >
            <span aria-hidden="true"><ItemArt id={item.id} size={48} /></span>
            {item.name}
            <span className="gm-price">
              {pup.equipped[item.slot] === item.id ? 'Wearing' : game.state.owned.includes(item.id) ? 'Owned' :
                <><PawGlyph size={16} />{item.price}<span className="sr-only"> paws</span></>}
            </span>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {short ? (
          <p className="gm-short">Review cards to earn {plural(selected.price - game.balance, 'more paw')}.</p>
        ) : (
          <Button size="full" variant="primary" className="gm-cta" onClick={() => onApply(selected)}>
            {wearing ? `Take off ${selected.name}` : owned ? `Wear ${selected.name}` : `Unlock and wear for ${plural(selected.price, 'paw')}`}
          </Button>
        )}
      </div>
    </div>
  );
}

export function GameHome({ game, children }: { game: GameApi; children: ReactNode }) {
  const [sheet, setSheet] = useState<'puppy' | 'wardrobe' | null>(null);
  const [error, setError] = useState('');
  const [treat, setTreat] = useState(0);
  const pup = game.state.puppy;
  if (!pup) return null;

  function close() {
    setSheet(null);
    setError('');
  }

  function save(change: () => void) {
    try {
      change();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your changes.');
    }
  }

  return (
    <div className="gm-layout">
      <div className="gm-study">{children}</div>
      <Room>
        <PuppyStage key={pup.breed} breed={pup.breed} title={pup.name} cosmetics={pup.equipped} treat={treat} />
      </Room>
      <div className="gm-tools">
        <button type="button" className="gm-buddy" aria-haspopup="dialog"
          aria-label={`Edit ${pup.name}’s name or coat`} onClick={() => setSheet('puppy')}>
          <span>{pup.name}</span><ChevronDown />
        </button>
        <button type="button" aria-label={`Give ${pup.name} a treat`} onClick={() => setTreat(t => t + 1)}>
          <span aria-hidden="true"><ItemArt id="treat" size={30} /></span>Treat
        </button>
        <button type="button" aria-haspopup="dialog" aria-label={`Style, ${plural(game.balance, 'paw')}`}
          onClick={() => setSheet('wardrobe')}>
          Style
          <span className="gm-price tabular"><PawGlyph />{game.balance}</span>
        </button>
      </div>

      <Sheet band={false} open={sheet === 'puppy'} title="Your puppy" closeLabel="Cancel" onClose={close}>
        <PuppyEditor initial={pup} cosmetics={pup.equipped}
          onSave={({ breed, name }) => save(() => game.actions.updatePuppy(breed, name))} />
        {error && <p role="alert">{error}</p>}
      </Sheet>
      <Sheet band={false} open={sheet === 'wardrobe'} title="Wardrobe" onClose={close}
        subtitle={`${plural(game.balance, 'paw')} available · ${game.today} earned today`}>
        <Wardrobe game={game} onApply={item => save(() => {
          if (pup.equipped[item.slot] === item.id) game.actions.unequip(item.slot);
          else if (game.state.owned.includes(item.id)) game.actions.equip(item.id);
          else game.actions.buyAndEquip(item.id);
        })} />
        {error && <p role="alert">{error}</p>}
      </Sheet>
    </div>
  );
}
