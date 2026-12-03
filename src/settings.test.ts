import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  GRADIENT_PALETTES,
  isGradientPalette,
  SETTINGS_STORAGE_KEY,
  applyAppearance,
  renderedAppearance,
  loadSettings,
  resolveGradientMotion,
  resolveMotion,
  sanitizeSettings,
  saveSettings,
  type AppearanceSettings,
} from './settings';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('settings', () => {
  it('returns defaults when storage is empty or unavailable', () => {
    expect(loadSettings(createMemoryStorage())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips saved appearance settings cleanly', () => {
    const storage = createMemoryStorage();
    const custom: AppearanceSettings = {
      retention: .9,
      newPerDay: 25,
      reviewsPerDay: 180,
      pace: 'medium',
      accent: 'purple',
      theme: 'black',
      cardStyle: 'glass',
      font: 'serif',
      textSize: 'lg',
      motion: 'reduced',
      gradientSurfaces: false,
      gradientBackground: true,
      gradientMotion: 'still',
      gradientPalette: 'ember',
      gradientIntensity: 'subtle',
      gradientReduced: true,
    };
    saveSettings(custom, storage);
    expect(loadSettings(storage)).toEqual(custom);
  });

  it('defaults Reduced gradient to off and reflects it on <html>', () => {
    expect(DEFAULT_SETTINGS.gradientReduced).toBe(false);
    const root = { dataset: {} as DOMStringMap } as HTMLElement;
    applyAppearance({ ...DEFAULT_SETTINGS, gradientReduced: true }, false, root);
    expect(root.dataset.gradientReduced).toBe('on');
    applyAppearance(DEFAULT_SETTINGS, false, root);
    expect(root.dataset.gradientReduced).toBe('off');
  });

  it('falls back to defaults on corrupt JSON or invalid values', () => {
    const storage = createMemoryStorage();
    storage.setItem(SETTINGS_STORAGE_KEY, '{not valid json');
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);

    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify('just a string'));
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);

    storage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        accent: 'neon-lime',
        theme: 'dark',
        cardStyle: 'paper',
        font: 'comic',
        textSize: 'sm',
        motion: 'off',
        newPerDay: -3,
        reviewsPerDay: 'lots',
        pace: 'warp',
      }),
    );
    expect(loadSettings(storage)).toEqual({
      retention: .9,
      newPerDay: 40,
      reviewsPerDay: null,
      pace: 'custom',
      accent: 'blue',
      theme: 'dark',
      cardStyle: 'paper',
      font: 'system',
      textSize: 'sm',
      motion: 'off',
      gradientSurfaces: true,
      gradientBackground: false,
      gradientMotion: 'animated',
      gradientPalette: 'ocean',
      gradientIntensity: 'bold',
      gradientReduced: false,
    });
  });

  it('resolves effective motion against OS prefers-reduced-motion', () => {
    expect(resolveMotion('full', false)).toBe('full');
    expect(resolveMotion('full', true)).toBe('reduced');
    expect(resolveMotion('reduced', false)).toBe('reduced');
    expect(resolveMotion('reduced', true)).toBe('reduced');
    expect(resolveMotion('off', false)).toBe('off');
    expect(resolveMotion('off', true)).toBe('off');
  });

  it('gradient defaults: surfaces on, background off, Ocean, bold, animated', () => {
    expect(DEFAULT_SETTINGS.gradientSurfaces).toBe(true);
    expect(DEFAULT_SETTINGS.gradientBackground).toBe(false);
    expect(DEFAULT_SETTINGS.gradientPalette).toBe('ocean');
    expect(DEFAULT_SETTINGS.gradientIntensity).toBe('bold');
    expect(sanitizeSettings({ gradientPalette: 'neon', gradientBackground: 'yes' })).toMatchObject({
      gradientPalette: 'ocean',
      gradientBackground: false,
    });
    const storage = createMemoryStorage();
    saveSettings({ ...DEFAULT_SETTINGS, gradientBackground: true, gradientPalette: 'dusk' }, storage);
    expect(loadSettings(storage)).toMatchObject({ gradientBackground: true, gradientPalette: 'dusk' });
  });

  it('knows the six newer palettes, keeps them through sanitize and storage, and drops unknown ids to Ocean', () => {
    const ids = GRADIENT_PALETTES.map((p) => p.id);
    expect(ids).toEqual(['ocean', 'dusk', 'ember', 'moss', 'twilight', 'glacier', 'rose', 'gold', 'ink']);
    for (const id of ids) {
      expect(isGradientPalette(id)).toBe(true);
      expect(sanitizeSettings({ gradientPalette: id }).gradientPalette).toBe(id);
      const storage = createMemoryStorage();
      saveSettings({ ...DEFAULT_SETTINGS, gradientPalette: id }, storage);
      expect(loadSettings(storage).gradientPalette).toBe(id);
    }
    for (const bad of ['Moss', 'teal', '', 7, null, 'off', 'toString', '__proto__']) {
      expect(isGradientPalette(bad)).toBe(false);
      expect(sanitizeSettings({ gradientPalette: bad }).gradientPalette).toBe('ocean');
    }
    const root = { dataset: {} } as unknown as HTMLElement;
    applyAppearance({ ...DEFAULT_SETTINGS, gradientPalette: 'glacier' }, false, root);
    expect(root.dataset.gradientPalette).toBe('glacier');
  });

  it('keeps the palette lists in step: settings, gradient.css and the contrast script', () => {
    const css = readFileSync(new URL('./gradient/gradient.css', import.meta.url), 'utf8');
    const script = readFileSync(new URL('../scripts/gradient-contrast.cjs', import.meta.url), 'utf8');
    for (const { id, swatch } of GRADIENT_PALETTES) {
      const block = css.match(new RegExp(`\\[data-gradient-palette="${id}"\\] \\{([^}]*)\\}`))?.[1] ?? '';
      const cssColors = [0, 1, 2, 3, 4].map((i) => block.match(new RegExp(`--g${i}: (#[0-9a-f]{6})`))?.[1]);
      expect(cssColors.every(Boolean), `${id} in gradient.css`).toBe(true);
      const scriptColors = script.match(new RegExp(`${id}: \\[([^\\]]+)\\]`))?.[1].match(/#[0-9a-f]{6}/g);
      expect(scriptColors, `${id} in gradient-contrast.cjs`).toEqual(cssColors);
      // The swatch starts on the palette's deepest tone.
      expect(swatch.includes(cssColors[0]!)).toBe(true);
    }
  });

  it('reduced motion (system or app) forces gradients still', () => {
    expect(resolveGradientMotion('animated', 'full')).toBe('animated');
    expect(resolveGradientMotion('animated', 'reduced')).toBe('still');
    expect(resolveGradientMotion('animated', 'off')).toBe('still');
    expect(resolveGradientMotion('still', 'full')).toBe('still');
    // System Reduce Motion with the app's Motion on Full still resolves to still.
    expect(resolveGradientMotion('animated', resolveMotion('full', true))).toBe('still');
  });

  it('hidden prefs keep their stored values but render as defaults', () => {
    const stored: AppearanceSettings = {
      ...DEFAULT_SETTINGS,
      cardStyle: 'paper',
      font: 'serif',
      gradientBackground: true,
      gradientIntensity: 'subtle',
      gradientMotion: 'still',
    };
    expect(renderedAppearance(stored)).toEqual({
      ...stored,
      cardStyle: 'classic',
      font: 'system',
      gradientBackground: false,
      gradientIntensity: 'bold',
    });
    // Gradient motion is an accessibility choice: still respected.
    expect(renderedAppearance(stored).gradientMotion).toBe('still');
    expect(stored.cardStyle).toBe('paper');

    const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
    applyAppearance(stored, false, root);
    expect(root.dataset).toMatchObject({
      cardStyle: 'classic',
      font: 'system',
      gradientBg: 'off',
      gradientIntensity: 'bold',
      gradientMotion: 'still',
    });
  });

  it('a load → save round-trip leaves hidden prefs byte-identical in storage', () => {
    const storage = createMemoryStorage();
    const raw = JSON.stringify({
      ...DEFAULT_SETTINGS,
      cardStyle: 'paper',
      font: 'serif',
      gradientIntensity: 'subtle',
      gradientBackground: true,
    });
    storage.setItem(SETTINGS_STORAGE_KEY, raw);
    const loaded = loadSettings(storage);
    applyAppearance(loaded, false, { dataset: {} } as unknown as HTMLElement);
    saveSettings(loaded, storage);
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toBe(raw);
  });
});
