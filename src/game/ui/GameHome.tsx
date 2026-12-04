/**
 * Game mode home layer: a warm room with the puppy on the rug (left), a paws counter, the shop
 * and the inventory. Phone: inventory opens in a sheet. Laptop (≥ 900px): inventory and the
 * puppy's status stay open in a side panel.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ItemArt, Puppy, Room } from '../art';
import { itemById, SHOP_ITEMS, type CosmeticItem, type ShopItem } from '../catalog';
import type { GameApi } from '../store';
import { Button, Segmented, Sheet } from '../../ui';
import { plural } from '../../plural';
import { PawGlyph } from './ModePicker';
import './game-ui.css';

const sv = (v: Record<string, string | number>) => v as CSSProperties;

function useWide() {
  const q = '(min-width: 900px)';
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

const MOOD_LINE: Record<string, (n: string) => string> = {
  happy: (n) => `${n} is happy and full`,
  content: (n) => `${n} is doing fine`,
  hungry: (n) => `${n} is getting hungry`,
  thin: (n) => `${n} is hungry and getting thin`,
  starving: (n) => `${n} is starving. Feed them soon`,
};

export function PawsPill({ balance, today }: { balance: number; today?: number }) {
  return (
    <span className="gm-paws tabular" aria-label={`${balance} paws`}>
      <PawGlyph size={15} />
      <span className="gm-paws-n">{balance}</span>
      {today ? <span className="gm-paws-today">+{today} today</span> : null}
    </span>
  );
}

function FullnessBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className="gm-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label="Fullness">
      <span className="gm-meter-fill" style={sv({ '--v': v / 100 })} data-low={v < 40 ? '' : undefined} />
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
    return <p className="gm-empty">Your bag is empty. Earn paws by studying, then visit the shop.</p>;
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
      <div className="gm-shop-top">
        <PawsPill balance={game.balance} />
        <Segmented
          ariaLabel="Shop section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'food', label: 'Food & care' },
            { value: 'cosmetic', label: 'Cosmetics' },
          ]}
        />
      </div>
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
      <p className="gm-shop-foot">Earn paws by studying: every review counts, more for clearing your day and keeping a streak.</p>
    </div>
  );
}

export function GameHome({ game }: { game: GameApi }) {
  const wide = useWide();
  const [sheet, setSheet] = useState<'shop' | 'bag' | null>(null);
  const [action, setAction] = useState<'idle' | 'eating' | 'happy'>('idle');
  const [toast, setToast] = useState('');
  const pup = game.state.puppy;
  const cond = game.condition;

  useEffect(() => {
    if (action === 'idle') return;
    const id = window.setTimeout(() => setAction(action === 'eating' ? 'happy' : 'idle'), action === 'eating' ? 2200 : 1800);
    return () => window.clearTimeout(id);
  }, [action]);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const use = (item: ShopItem) => {
    try {
      if (item.kind === 'food') {
        game.actions.feed(item.id);
        setAction('eating');
        setToast(item.id === 'bath' ? `${pup?.name} is squeaky clean` : `${pup?.name} loved the ${item.name.toLowerCase()}`);
        if (!wide) setSheet(null);
      } else {
        const on = pup?.equipped[item.slot] === item.id;
        if (on) game.actions.unequip(item.slot);
        else game.actions.equip(item.id);
        setAction('happy');
      }
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'That didn’t work');
    }
  };

  const mood = cond?.mood ?? 'content';
  const status = useMemo(() => (pup ? MOOD_LINE[mood]?.(pup.name) ?? '' : ''), [pup, mood]);
  if (!pup) return null;

  const panel = (
    <>
      <div className="gm-status">
        <span className="gm-status-name">{pup.name}</span>
        <span className="gm-status-line">{status}{cond?.stinky ? ' · needs a bath' : ''}</span>
        <FullnessBar value={cond?.fullness ?? 0} />
      </div>
      <Inventory game={game} onUse={use} />
    </>
  );

  return (
    <>
      <div className="gm-home" aria-hidden="true">
        <Room>
          <Puppy
            breed={pup.breed}
            mood={mood}
            stinky={cond?.stinky}
            cosmetics={pup.equipped}
            action={action}
            className="gm-home-pup"
          />
        </Room>
      </div>

      <div className="gm-hud">
        <PawsPill balance={game.balance} today={game.today} />
        <div className="gm-hud-actions">
          {!wide && (
            <button type="button" className="gm-hud-btn" onClick={() => setSheet('bag')}>
              Bag
            </button>
          )}
          <button type="button" className="gm-hud-btn gm-hud-shop" onClick={() => setSheet('shop')}>
            Shop
          </button>
        </div>
      </div>

      {!wide && (
        <button type="button" className="gm-pup-status" onClick={() => setSheet('bag')}>
          <span>{status}</span>
          <FullnessBar value={cond?.fullness ?? 0} />
        </button>
      )}

      {wide && <aside className="gm-panel" aria-label={`${pup.name}’s bag`}>{panel}</aside>}

      {toast && (
        <div className="gm-toast" role="status">
          {toast}
        </div>
      )}

      <Sheet band={false} open={sheet === 'shop'} title="Shop" subtitle={`${plural(game.balance, 'paw')} to spend`} onClose={() => setSheet(null)}>
        <Shop
          game={game}
          onBought={(it) => {
            setToast(`Bought ${it.name.toLowerCase()}. ${it.kind === 'food' ? 'It’s in your bag.' : 'Tap it in your bag to wear it.'}`);
          }}
        />
      </Sheet>
      <Sheet band={false} open={sheet === 'bag'} title={`${pup.name}’s bag`} onClose={() => setSheet(null)}>
        <div className="gm-sheet-body">{panel}</div>
      </Sheet>
    </>
  );
}

export { itemById };
