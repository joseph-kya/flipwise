import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ItemArt, PuppyStage, Room } from '../art';
import { SHOP_ITEMS, type CosmeticItem, type ShopItem } from '../catalog';
import { studyLevel } from '../levels';
import { HUNGRY_FULLNESS, type PuppyCondition } from '../state';
import type { GameApi } from '../store';
import { Button, Segmented, Sheet } from '../../ui';
import { plural } from '../../plural';
import { GameSoundButton } from './GameSound';
import { PawGlyph } from './PawGlyph';
import { PawsExplainer } from './PawsExplainer';
import './game-ui.css';

const sv = (v: Record<string, string | number>) => v as CSSProperties;

const MOOD_LINE: Record<PuppyCondition['mood'], (n: string) => string> = {
  happy: (n) => `${n} is happy and full`,
  content: (n) => `${n} is doing fine`,
  hungry: (n) => `${n} is getting hungry`,
  thin: (n) => `${n} is hungry and getting thin`,
  starving: (n) => `${n} is starving. Feed them soon`,
};

function FullnessBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className="gm-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label="Fullness">
      <span className="gm-meter-fill" style={sv({ '--v': v / 100 })} data-low={value < HUNGRY_FULLNESS ? '' : undefined} />
    </span>
  );
}

/** Food counts and owned cosmetics; tapping uses / equips. */
function Inventory({ game, onUse }: { game: GameApi; onUse: (item: ShopItem) => void }) {
  const { state } = game;
  const foods = SHOP_ITEMS.filter((i) => i.kind === 'food' && (state.inventory[i.id] ?? 0) > 0);
  const cosmetics = SHOP_ITEMS.filter((i): i is CosmeticItem => i.kind === 'cosmetic' && state.owned.includes(i.id));
  const equipped = state.puppy?.equipped ?? {};
  if (!foods.length && !cosmetics.length) {
    return <p className="gm-empty">Your bag is empty. Study to earn paws for the shop.</p>;
  }
  return (
    <div className="gm-inv">
      {foods.length > 0 && (
        <>
          <p className="gm-inv-head">Food</p>
          <div className="gm-grid">
            {foods.map((f, i) => (
              <button key={f.id} type="button" className="gm-tile" style={sv({ '--i': i })} onClick={() => onUse(f)}>
                <ItemArt id={f.id} size={56} />
                <span className="gm-tile-name">{f.name}</span>
                <span className="gm-tile-count tabular">×{state.inventory[f.id]}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {cosmetics.length > 0 && (
        <>
          <p className="gm-inv-head">Wardrobe</p>
          <div className="gm-grid">
            {cosmetics.map((c, i) => {
              const on = equipped[c.slot] === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`gm-tile${on ? ' is-on' : ''}`}
                  style={sv({ '--i': i })}
                  aria-pressed={on}
                  onClick={() => onUse(c)}
                >
                  <ItemArt id={c.id} size={56} />
                  <span className="gm-tile-name">{c.name}</span>
                  <span className="gm-tile-count">{on ? 'Wearing' : 'Wear'}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Shop({ game, onBought }: { game: GameApi; onBought: (item: ShopItem) => void }) {
  const [tab, setTab] = useState<'food' | 'cosmetic'>('food');
  const [error, setError] = useState('');
  const items = SHOP_ITEMS.filter((i) => i.kind === tab);
  return (
    <div className="gm-shop">
      <Segmented
        ariaLabel="Shop section"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'food', label: 'Food & care' },
          { value: 'cosmetic', label: 'Cosmetics' },
        ]}
      />
      <div className="gm-grid gm-shop-grid">
        {items.map((it, i) => {
          const owned = it.kind === 'cosmetic' && game.state.owned.includes(it.id);
          const short = game.balance < it.price;
          return (
            <div key={it.id} className="gm-shop-item" style={sv({ '--i': i })}>
              <ItemArt id={it.id} size={72} />
              <span className="gm-tile-name">{it.name}</span>
              <span className="gm-shop-blurb">{it.blurb}</span>
              {owned ? (
                <span className="gm-owned">Owned</span>
              ) : (
                <button
                  type="button"
                  className="gm-buy tabular"
                  disabled={short}
                  aria-label={`Buy ${it.name} for ${plural(it.price, 'paw')}`}
                  onClick={() => {
                    setError('');
                    try {
                      game.actions.buy(it.id);
                      onBought(it);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : 'Could not buy that.');
                    }
                  }}
                >
                  <PawGlyph size={13} />
                  {it.price}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="gm-error" role="alert">{error}</p>}
    </div>
  );
}

export function GameHome({ game, children }: { game: GameApi; children: ReactNode }) {
  const [sheet, setSheet] = useState<'shop' | 'bag' | 'paws' | null>(null);
  const [gift, setGift] = useState<{ itemId: string; key: number } | null>(null);
  const [toast, setToast] = useState('');
  const pup = game.state.puppy;
  const mood = game.condition?.mood ?? 'content';
  const fullness = game.condition?.fullness ?? 0;
  const stinky = game.condition?.stinky;

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  if (!pup) return null;
  const level = studyLevel(game.earnedTotal);
  const status = MOOD_LINE[mood](pup.name);
  const showGift = (itemId: string) => setGift((previous) => ({ itemId, key: (previous?.key ?? 0) + 1 }));
  const useItem = (item: ShopItem) => {
    try {
      if (item.kind === 'food') {
        game.actions.feed(item.id);
        showGift(item.id);
        if (sheet === 'bag') setSheet(null);
      } else if (pup.equipped[item.slot] === item.id) {
        game.actions.unequip(item.slot);
      } else {
        game.actions.equip(item.id);
        showGift(item.id);
        if (sheet === 'bag') setSheet(null);
      }
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'That didn’t work');
    }
  };

  const condition = (
    <div className="gm-status">
      <span className="gm-status-line">{status}{stinky && '. Time for a bath!'}</span>
      <FullnessBar value={fullness} />
    </div>
  );

  return (
    <div className="gm-layout">
      <div className="gm-hud">
        <button
          type="button"
          className="gm-paws tabular"
          aria-haspopup="dialog"
          aria-label={`${plural(game.balance, 'paw')}, study level ${level.level}. How paws and levels work`}
          onClick={() => setSheet('paws')}
        >
          <PawGlyph size={19} />
          <span>{game.balance}</span>
          {game.today > 0 && <span className="gm-paws-today">+{game.today}<span className="gm-paws-today-label"> today</span></span>}
          <span className="gm-level-badge" aria-hidden="true">Lv {level.level}</span>
        </button>
        <div className="gm-hud-actions">
          <GameSoundButton />
          <button type="button" className="gm-hud-btn gm-hud-bag" aria-haspopup="dialog" onClick={() => setSheet('bag')}>Bag</button>
          <button type="button" className="gm-hud-btn gm-hud-shop" aria-haspopup="dialog" onClick={() => setSheet('shop')}>Shop</button>
        </div>
      </div>
      <button type="button" className="gm-pup-status" aria-haspopup="dialog" onClick={() => setSheet('bag')} aria-label={`${status}. Open bag`}>
        <span>{status}</span>
        <FullnessBar value={fullness} />
      </button>

      <div className="gm-study">{children}</div>
      <div className="gm-home">
        <Room>
          <PuppyStage
            breed={pup.breed}
            mood={mood}
            stinky={stinky}
            cosmetics={pup.equipped}
            title={pup.name}
            gift={gift}
            className="gm-home-pup"
          />
        </Room>
      </div>
      <aside className="gm-panel" aria-label={`${pup.name}’s bag`}>
        <h2 className="gm-panel-title">{pup.name}’s bag</h2>
        {condition}
        <Inventory game={game} onUse={useItem} />
      </aside>

      {toast && createPortal(<div className="gm-toast" role="status">{toast}</div>, document.body)}

      <Sheet band={false} open={sheet === 'shop'} title="Shop" subtitle={`${plural(game.balance, 'paw')} to spend`} onClose={() => setSheet(null)}>
        <Shop
          game={game}
          onBought={(it) => {
            setToast(`Bought ${it.name.toLowerCase()}. ${it.kind === 'food' ? 'It’s in your bag.' : 'Tap it in your bag to wear it.'}`);
          }}
        />
      </Sheet>
      <Sheet band={false} open={sheet === 'bag'} title={`${pup.name}’s bag`} onClose={() => setSheet(null)}>
        <div className="gm-sheet-body">
          {condition}
          <Inventory game={game} onUse={useItem} />
          <Button className="gm-bag-shop" variant="plain" onClick={() => setSheet('shop')}>Visit shop</Button>
        </div>
      </Sheet>
      <PawsExplainer
        balance={game.balance}
        today={game.today}
        earnedTotal={game.earnedTotal}
        open={sheet === 'paws'}
        onClose={() => setSheet(null)}
      />
    </div>
  );
}
