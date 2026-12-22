import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ItemArt, Puppy, PuppyStage, Room } from '../art';
import { PUPPY_BREEDS, SHOP_ITEMS, type CosmeticItem, type FoodItem, type PuppyBreed, type PuppyMood } from '../catalog';
import type { GameApi } from '../store';
import { Button, Segmented, Sheet } from '../../ui';
import { plural } from '../../plural';
import { PawGlyph } from './PawGlyph';
import { PawsExplainer } from './PawsExplainer';
import './game-ui.css';

const sv = (v: Record<string, string | number>) => v as CSSProperties;

const MOOD_WHISPER: Record<PuppyMood, (name: string) => string> = {
  happy: (n) => `${n} is happy`,
  cozy: (n) => `${n} is cozy and relaxed`,
  hungry: (n) => `${n} would love a treat`,
};

const MOOD_TAG: Record<PuppyMood, string> = {
  happy: 'Happy',
  cozy: 'Cozy',
  hungry: 'Ready for a treat',
};

type CareTab = 'treats' | 'style' | 'buddy';

function CareSheetContent({
  game,
  tab,
  onTabChange,
  onTreat,
  onEquip,
  onBuddySaved,
}: {
  game: GameApi;
  tab: CareTab;
  onTabChange: (tab: CareTab) => void;
  onTreat: (item: FoodItem) => void;
  onEquip: (item: CosmeticItem) => void;
  onBuddySaved: (name: string) => void;
}) {
  const pup = game.state.puppy!;
  const [error, setError] = useState('');
  const [breed, setBreed] = useState<PuppyBreed>(pup.breed);
  const [name, setName] = useState(pup.name);

  const treats = SHOP_ITEMS.filter((i): i is FoodItem => i.kind === 'food');
  const cosmetics = SHOP_ITEMS.filter((i): i is CosmeticItem => i.kind === 'cosmetic');
  const equipped = pup.equipped;
  const defaultName = PUPPY_BREEDS.find((b) => b.id === breed)!.name;
  const nextName = name.trim() || defaultName;
  const dirty = breed !== pup.breed || nextName !== pup.name;

  return (
    <div className="gm-shop">
      <Segmented
        ariaLabel="Companion care section"
        value={tab}
        onChange={(next) => {
          setError('');
          onTabChange(next);
        }}
        options={[
          { value: 'treats', label: 'Treats' },
          { value: 'style', label: 'Style' },
          { value: 'buddy', label: 'Buddy' },
        ]}
      />

      {tab === 'treats' && (
        <div className="gm-treats-list">
          {treats.map((item, i) => {
            const stocked = game.state.inventory[item.id] ?? 0;
            const short = stocked === 0 && game.balance < item.price;
            return (
              <button
                key={item.id}
                type="button"
                className="gm-treat-card"
                style={sv({ '--i': i })}
                disabled={short}
                aria-label={stocked > 0
                  ? `Feed ${item.name} from saved treats`
                  : `Give ${item.name} for ${plural(item.price, 'paw')}`}
                onClick={() => {
                  setError('');
                  try {
                    game.actions.treat(item.id);
                    onTreat(item);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Could not give treat.');
                  }
                }}
              >
                <span className="gm-treat-art" aria-hidden="true">
                  <ItemArt id={item.id} size={64} />
                </span>
                <span className="gm-treat-copy">
                  <span className="gm-tile-name">{item.name}</span>
                  <span className="gm-shop-blurb">{item.blurb}</span>
                </span>
                <span className="gm-price-pill tabular">
                  {stocked > 0 ? (
                    <span>Give · ×{stocked}</span>
                  ) : (
                    <>
                      <PawGlyph size={13} />
                      <span>{item.price}</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {tab === 'style' && (
        <div className="gm-grid gm-shop-grid">
          {cosmetics.map((item, i) => {
            const owned = game.state.owned.includes(item.id);
            const wearing = equipped[item.slot] === item.id;
            const short = !owned && game.balance < item.price;
            return (
              <button
                key={item.id}
                type="button"
                className={`gm-shop-item${wearing ? ' is-wearing' : owned ? ' is-owned' : ''}`}
                style={sv({ '--i': i })}
                disabled={short}
                aria-pressed={owned ? wearing : undefined}
                aria-label={wearing
                  ? `Take off ${item.name}`
                  : owned
                    ? `Wear ${item.name}`
                    : `Unlock and wear ${item.name} for ${plural(item.price, 'paw')}`}
                onClick={() => {
                  setError('');
                  try {
                    if (wearing) {
                      game.actions.unequip(item.slot);
                    } else if (owned) {
                      game.actions.equip(item.id);
                      onEquip(item);
                    } else {
                      game.actions.buyAndEquip(item.id);
                      onEquip(item);
                    }
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Could not update accessory.');
                  }
                }}
              >
                <span className="gm-acc-thumb" aria-hidden="true">
                  <ItemArt id={item.id} size={68} />
                </span>
                <span className="gm-tile-name">{item.name}</span>
                <span className="gm-shop-blurb">{item.blurb}</span>
                <span className={`gm-action-chip tabular${wearing ? ' is-wearing' : owned ? ' is-wear' : ''}`}>
                  {wearing ? (
                    'Wearing'
                  ) : owned ? (
                    'Wear'
                  ) : (
                    <>
                      <PawGlyph size={12} />
                      <span>{item.price}</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {tab === 'buddy' && (
        <div className="gm-buddy-panel">
          <div className="gm-adopt-stage" aria-hidden="true">
            <Puppy key={breed} breed={breed} mood="happy" action="happy" cosmetics={pup.equipped} size={184} />
          </div>
          <div className="gm-breeds" role="radiogroup" aria-label="Choose companion">
            {PUPPY_BREEDS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={b.id === breed}
                className={`gm-breed${b.id === breed ? ' is-selected' : ''}`}
                onClick={() => {
                  const prevDefault = PUPPY_BREEDS.find((x) => x.id === breed)?.name;
                  setBreed(b.id);
                  if (!name.trim() || name.trim() === prevDefault) setName(b.name);
                }}
              >
                <Puppy breed={b.id} mood="happy" size={64} />
                <span className="gm-breed-name">{b.name}</span>
              </button>
            ))}
          </div>
          <p className="gm-buddy-blurb">{PUPPY_BREEDS.find((b) => b.id === breed)!.blurb}</p>
          <label className="gm-name">
            <span>Name</span>
            <input
              className="settings-input"
              value={name}
              maxLength={20}
              placeholder={defaultName}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            size="full"
            className="gm-cta"
            disabled={!dirty}
            onClick={() => {
              setError('');
              try {
                game.actions.updatePuppy(breed, nextName);
                onBuddySaved(nextName);
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not update companion.');
              }
            }}
          >
            {dirty ? `Switch to ${nextName}` : `Current buddy: ${pup.name}`}
          </Button>
        </div>
      )}

      {error && <p className="gm-error" role="alert">{error}</p>}
    </div>
  );
}

export function GameHome({ game, children }: { game: GameApi; children: ReactNode }) {
  const [sheet, setSheet] = useState<'care' | 'paws' | null>(null);
  const [careTab, setCareTab] = useState<CareTab>('treats');
  const [gift, setGift] = useState<{ itemId: string; key: number } | null>(null);
  const [toast, setToast] = useState('');
  const pup = game.state.puppy;
  const mood: PuppyMood = game.condition?.mood ?? 'happy';

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  if (!pup) return null;

  const statusLine = MOOD_WHISPER[mood](pup.name);
  const showGift = (itemId: string) => setGift((previous) => ({ itemId, key: (previous?.key ?? 0) + 1 }));

  const openCare = (tab: CareTab) => {
    setCareTab(tab);
    setSheet('care');
  };

  const quickTreat = SHOP_ITEMS[0] as FoodItem;
  const quickStocked = game.state.inventory[quickTreat.id] ?? 0;
  const canQuickTreat = quickStocked > 0 || game.balance >= quickTreat.price;

  return (
    <div className="gm-layout">
      <div className="gm-hud">
        <button
          type="button"
          className="gm-paws tabular"
          aria-haspopup="dialog"
          aria-label={`${plural(game.balance, 'paw')}. How paws work`}
          onClick={() => setSheet('paws')}
        >
          <PawGlyph size={18} />
          <span>{game.balance}</span>
          {game.today > 0 && <span className="gm-paws-today">+{game.today}</span>}
        </button>
        <div className="gm-hud-actions">
          <button
            type="button"
            className="gm-hud-btn gm-hud-care"
            aria-haspopup="dialog"
            onClick={() => openCare('treats')}
          >
            Treats &amp; style
          </button>
        </div>
      </div>

      <div className="gm-study">{children}</div>

      <button
        type="button"
        className="gm-mood-pill"
        data-mood={mood}
        aria-haspopup="dialog"
        aria-label={`${statusLine}. Switch companion or style`}
        onClick={() => openCare('buddy')}
      >
        <span className="gm-mood-dot" aria-hidden="true" />
        <span className="gm-mood-name">{pup.name}</span>
        <span className="gm-mood-sep" aria-hidden="true">·</span>
        <span className="gm-mood-text">{MOOD_TAG[mood]}</span>
      </button>

      <div className="gm-home">
        <Room>
          <PuppyStage
            breed={pup.breed}
            mood={mood}
            cosmetics={pup.equipped}
            title={pup.name}
            gift={gift}
            className="gm-home-pup"
          />
        </Room>
      </div>

      <aside className="gm-companion-card" aria-label={pup.name}>
        <div className="gm-companion-head">
          <div className="gm-companion-id">
            <span className="gm-mood-dot" data-mood={mood} aria-hidden="true" />
            <div>
              <h2 className="gm-panel-title">{pup.name}</h2>
              <p className="gm-status-line">{statusLine}</p>
            </div>
          </div>
          <button
            type="button"
            className="gm-buddy-btn"
            aria-haspopup="dialog"
            onClick={() => openCare('buddy')}
          >
            Switch
          </button>
        </div>
        <div className="gm-companion-actions">
          <button
            type="button"
            className="gm-quick-treat"
            disabled={!canQuickTreat}
            onClick={() => {
              try {
                game.actions.treat(quickTreat.id);
                showGift(quickTreat.id);
                setToast(`${pup.name} loved the ${quickTreat.name.toLowerCase()}!`);
              } catch (e) {
                setToast(e instanceof Error ? e.message : 'Earn more paws by reviewing cards.');
              }
            }}
          >
            <ItemArt id={quickTreat.id} size={28} />
            <span className="gm-quick-treat-label">Give biscuit</span>
            <span className="gm-quick-treat-cost tabular">
              {quickStocked > 0 ? 'Free' : (
                <>
                  <PawGlyph size={12} />
                  {quickTreat.price}
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            className="gm-quick-style"
            aria-haspopup="dialog"
            onClick={() => openCare('style')}
          >
            Style
          </button>
        </div>
      </aside>

      {toast && createPortal(<div className="gm-toast" role="status">{toast}</div>, document.body)}

      <Sheet
        band={false}
        wide
        open={sheet === 'care'}
        title={careTab === 'buddy' ? 'Your companion' : 'Treats & style'}
        subtitle={careTab === 'buddy' ? 'Switch coat or rename anytime' : `${plural(game.balance, 'paw')} available`}
        onClose={() => setSheet(null)}
      >
        <CareSheetContent
          game={game}
          tab={careTab}
          onTabChange={setCareTab}
          onTreat={(item) => {
            setSheet(null);
            showGift(item.id);
            setToast(`${pup.name} loved the ${item.name.toLowerCase()}!`);
          }}
          onEquip={(item) => {
            setSheet(null);
            showGift(item.id);
          }}
          onBuddySaved={(savedName) => {
            setSheet(null);
            setToast(`Say hello to ${savedName}!`);
          }}
        />
      </Sheet>

      <PawsExplainer
        balance={game.balance}
        today={game.today}
        open={sheet === 'paws'}
        onClose={() => setSheet(null)}
      />
    </div>
  );
}
