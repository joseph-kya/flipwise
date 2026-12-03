import { useState } from 'react';
import { Ambient } from '../gradient/Ambient';
import {
  ACCENTS,
  type AppearanceSettings,
  type EffectiveMotion,
  GRADIENT_PALETTES,
  type MotionSetting,
  type TextSize,
  type ThemeMode,
} from '../settings';
import { Group, Row, Segmented, SwatchPicker, Switch } from '../ui';
import { SettingsSection } from './settingsUi';

export const THEME_OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'black', label: 'True Black' },
];

const TEXT_SIZE_OPTIONS: ReadonlyArray<{ value: TextSize; label: string }> = [
  { value: 'sm', label: 'S' },
  { value: 'md', label: 'M' },
  { value: 'lg', label: 'L' },
];

const MOTION_OPTIONS: ReadonlyArray<{ value: MotionSetting; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'reduced', label: 'Reduced' },
  { value: 'off', label: 'Off' },
];

/** Settings › Appearance: Theme, Accent, Text size, Motion and Gradients (with Palette when on). */
export function AppearanceSettings({
  settings,
  effectiveMotion,
  osReducedMotion,
  onChange,
}: {
  settings: AppearanceSettings;
  effectiveMotion: EffectiveMotion;
  osReducedMotion: boolean;
  onChange: (patch: Partial<AppearanceSettings>) => void;
}) {
  const [previewFlipped, setPreviewFlipped] = useState(false);
  // Any reduced motion (system, or the app's Motion below Full) locks gradients to still.
  const gradientMotionLocked = effectiveMotion !== 'full';

  return (
    <div className="settings-sections">
      <SettingsSection ariaLabel="Live card preview">
        <Group
          divider={false}
          overflowVisible
          ariaLabel="Live card preview"
          className="preview-group"
        >
          <div
            className={`card-stage preview-card-stage${previewFlipped ? ' is-flipped' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={previewFlipped}
            aria-label={
              previewFlipped ? 'Show preview question' : 'Flip preview card'
            }
            onClick={() => setPreviewFlipped((f) => !f)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setPreviewFlipped((f) => !f);
              }
            }}
          >
            <div className="card-flipper">
              <div className="study-card card-face card-face-front preview-card">
                <div className="card-meta">
                  <span>Preview</span>
                  <span>Tap to flip</span>
                </div>
                <div className="card-question">
                  What does continuity at a point mean?
                </div>
              </div>
              <div className="study-card card-face card-face-back preview-card">
                <div className="card-meta">
                  <span>Answer</span>
                  <span>Tap to flip back</span>
                </div>
                <div className="markdown">
                  <p>The limit of f(x) as x approaches a equals f(a).</p>
                </div>
              </div>
            </div>
          </div>

          <div className="preview-ratings" aria-hidden="true">
            <span className="rating-btn rating-again preview-rating">Again</span>
            <span className="rating-btn rating-hard preview-rating">Hard</span>
            <span className="rating-btn rating-good preview-rating">Good</span>
            <span className="rating-btn rating-easy preview-rating">Easy</span>
          </div>
        </Group>
      </SettingsSection>

      <SettingsSection title="Look">
        <Group ariaLabel="Look">
          <Row
            title="Theme"
            stacked
            trailing={
              <Segmented
                ariaLabel="Theme"
                options={THEME_OPTIONS}
                value={settings.theme}
                onChange={(theme) => onChange({ theme })}
              />
            }
          />
          <Row
            title="Accent"
            stacked
            trailing={
              <SwatchPicker
                ariaLabel="Accent color"
                options={ACCENTS}
                value={settings.accent}
                onChange={(accent) => onChange({ accent })}
              />
            }
          />
        </Group>
      </SettingsSection>

      <SettingsSection title="Reading">
        <Group ariaLabel="Reading">
          <Row
            title="Text size"
            stacked
            trailing={
              <Segmented
                ariaLabel="Text size"
                options={TEXT_SIZE_OPTIONS}
                value={settings.textSize}
                onChange={(textSize) => onChange({ textSize })}
              />
            }
          />
          <Row
            title="Motion"
            subtitle={
              osReducedMotion && settings.motion === 'full'
                ? `System Reduce Motion active (${effectiveMotion})`
                : undefined
            }
            stacked
            trailing={
              <Segmented
                ariaLabel="Motion"
                options={MOTION_OPTIONS}
                value={settings.motion}
                onChange={(motion) => onChange({ motion })}
              />
            }
          />
        </Group>
      </SettingsSection>

      <SettingsSection title="Gradients">
        <div className="settings-section-stack">
          <Group
            divider={false}
            ariaLabel="Gradient preview"
            className="hero-surface gradient-preview-surface"
          >
            <Ambient scrim={0.7} scrimPx={240} />
            <div className="gradient-preview-body">
              <div className="gradient-preview-title">
                {settings.gradientSurfaces
                  ? (GRADIENT_PALETTES.find((p) => p.id === settings.gradientPalette)?.label ?? 'Ocean')
                  : 'Gradients off'}
              </div>
              <div className="gradient-preview-sub">
                {!settings.gradientSurfaces
                  ? 'Turn on Gradients below to preview'
                  : gradientMotionLocked || settings.gradientMotion === 'still'
                    ? 'Still surface · no drift or swirl'
                    : 'Touch or drag to flow'}
              </div>
            </div>
          </Group>

          <Group ariaLabel="Gradients">
            <Row
              title="Gradients"
              subtitle="Heroes, sheets and celebrations"
              trailing={
                <Switch
                  ariaLabel="Gradients on cards and sheets"
                  checked={settings.gradientSurfaces}
                  onChange={(gradientSurfaces) =>
                    // Turning Gradients back on also lifts an old "still" choice (no longer a control).
                    onChange(gradientSurfaces ? { gradientSurfaces, gradientMotion: 'animated' } : { gradientSurfaces })
                  }
                />
              }
            />
            {settings.gradientSurfaces && (
              <Row
                title="Palette"
                subtitle={GRADIENT_PALETTES.find((p) => p.id === settings.gradientPalette)?.label}
                stacked
                trailing={
                  <SwatchPicker
                    ariaLabel="Gradient palette"
                    options={GRADIENT_PALETTES}
                    value={settings.gradientPalette}
                    onChange={(gradientPalette) => onChange({ gradientPalette })}
                  />
                }
              />
            )}
            {settings.gradientSurfaces && (
              <Row
                title="Reduced gradient"
                subtitle="Calmer, darker Today and practice backgrounds"
                trailing={
                  <Switch
                    ariaLabel="Reduced gradient"
                    checked={settings.gradientReduced}
                    onChange={(gradientReduced) => onChange({ gradientReduced })}
                  />
                }
              />
            )}
          </Group>
        </div>
      </SettingsSection>
    </div>
  );
}
