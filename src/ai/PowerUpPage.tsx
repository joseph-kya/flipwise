import { useEffect, useState } from 'react';
import type { Subject } from '../demoSubjects';
import {
  SettingsPage,
  SettingsSection,
  SettingsStatus,
} from '../settingsPages/settingsUi';
import {
  Button,
  Group,
  Row,
  SectionFooter,
  Select,
  Switch,
  type SelectOption,
} from '../ui';
import { beginOpenRouter, finishOpenRouter, geminiModels, hasPendingOpenRouter } from './connect';
import { EmbeddingSettings } from './EmbeddingSettings';
import { ModelSettings } from './ModelSettings';
import { providerName } from './providers';
import {
  defaultSettings,
  getAiSettings,
  getKey,
  resolveProviderChoice,
  setKey,
  writeLocal,
  type AiSettings,
  type ProviderChoice,
} from './storage';

const PROVIDER_OPTIONS: ReadonlyArray<SelectOption<ProviderChoice>> = [
  {
    value: 'auto',
    label: 'Automatic',
    shortLabel: 'Auto',
    subtitle: 'OpenRouter when connected, else Gemini',
  },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'gemini', label: 'Gemini' },
];

export function PowerUpPage({ subjects }: { subjects: readonly Subject[] }) {
  const [settings, setSettings] = useState<AiSettings>(defaultSettings);
  const [gemini, setGemini] = useState(false);
  const [router, setRouter] = useState(false);
  const [key, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    const [nextSettings, hasGemini, hasRouter] = await Promise.all([
      getAiSettings(),
      getKey('gemini').then(Boolean),
      getKey('openrouter').then(Boolean),
    ]);
    setSettings(nextSettings);
    setGemini(hasGemini);
    setRouter(hasRouter);
  };

  useEffect(() => {
    void finishOpenRouter()
      .catch(() =>
        setError('Could not connect OpenRouter. Try connecting again.'),
      )
      .then(refresh);
  }, []);

  // The provider requests go to (mirrors resolveProvider): Automatic prefers OpenRouter, else Gemini.
  const active = resolveProviderChoice(settings.provider, {
    openrouter: router,
    gemini,
  });

  const save = async (patch: Partial<AiSettings>) => {
    const next = { ...settings, ...patch };
    try {
      await writeLocal('settings', next);
      setSettings(next);
    } catch {
      setError('Could not save on this device.');
    }
  };

  const validate = async (value = key) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const cleaned = value.trim().replace(/^["']|["']$/g, '');
      const models = await geminiModels(cleaned);
      if (!models.length)
        throw new Error('No text models are available to this key.');
      await setKey('gemini', cleaned);
      await writeLocal('models:gemini', models);
      setInput('');
      setGemini(true);
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Could not reach Google. Check your connection and try again.'
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsPage
      title="AI power-up"
      backHref="#/settings"
      backLabel="Settings"
      className="settings-subpage power-up-page"
    >
      <SettingsSection
        ariaLabel="AI power-up"
        footer="18+ only. Keys stay on this device. Requests send selected cards, notes and your answers to the provider. Free-tier Gemini content may be used by Google to improve products."
      >
        <Group ariaLabel="AI power-up">
          <Row
            title="AI power-up"
            subtitle="Optional quizzes, feedback and chat"
            trailing={
              <Switch
                checked={settings.enabled}
                onChange={(enabled) => void save({ enabled })}
                ariaLabel="AI power-up"
              />
            }
          />
        </Group>
      </SettingsSection>

      <SettingsSection
        title="OpenRouter"
        footer={
          router
            ? 'Recommended. The default model is fast and rarely fails. Data policies vary by model.'
            : `Recommended. Sign in to use free models; the default is fast and rarely fails. Connect on each device: the key stays here and never syncs.${hasPendingOpenRouter() ? ' New OpenRouter accounts can end on its home page after sign-up: tap Connect again to authorize.' : ''} Data policies vary by model.`
        }
      >
        <Group ariaLabel="OpenRouter">
          {router ? (
            <>
              <Row
                title="OpenRouter"
                subtitle="Free models via OpenRouter"
                value={<SettingsStatus tone="ok">Connected</SettingsStatus>}
              />
              <Row
                title="Disconnect OpenRouter"
                tone="destructive"
                onClick={() =>
                  void setKey('openrouter')
                    .then(() => setRouter(false))
                    .catch(() =>
                      setError('Could not remove the key from this device.'),
                    )
                }
              />
            </>
          ) : (
            <Row
              title="OpenRouter"
              subtitle="Not connected"
              trailing={
                <Button
                  variant="primary"
                  onClick={() =>
                    void beginOpenRouter()
                      .then((url) => location.assign(url))
                      .catch(() =>
                        setError(
                          'Could not start connection. Please try again.',
                        ),
                      )
                  }
                >
                  Connect OpenRouter
                </Button>
              }
            />
          )}
        </Group>
      </SettingsSection>

      <SettingsSection
        title="Gemini"
        footer={
          gemini
            ? 'Used when OpenRouter isn’t connected, and for Search by meaning.'
            : 'Used when OpenRouter isn’t connected. School and Workspace accounts may be blocked; try a personal account.'
        }
      >
        <Group ariaLabel="Gemini">
          {gemini ? (
            <>
              <Row
                title="Gemini"
                subtitle="Key saved on this device"
                value={<SettingsStatus tone="ok">Connected</SettingsStatus>}
              />
              <Row
                title="Remove Gemini key"
                tone="destructive"
                onClick={() =>
                  void setKey('gemini')
                    .then(() => setGemini(false))
                    .catch(() =>
                      setError('Could not remove the key from this device.'),
                    )
                }
              />
            </>
          ) : (
            <div className="settings-card-body">
              <ol className="settings-steps">
                <li>
                  Open{' '}
                  <a
                    className="settings-link"
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google AI Studio
                  </a>{' '}
                  with a personal Google account.
                </li>
                <li>Copy your key, or choose Create API key.</li>
                <li>Come back and paste it here.</li>
              </ol>
              <label className="settings-field">
                <span className="settings-field-label">Gemini API key</span>
                <input
                  className="settings-input"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setInput(e.target.value)}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text');
                    e.preventDefault();
                    setInput(text);
                    if (text.trim()) void validate(text);
                  }}
                />
              </label>
              <div className="settings-inline-actions">
                <Button
                  variant="primary"
                  disabled={busy || !key.trim()}
                  onClick={() => void validate()}
                >
                  {busy ? 'Checking…' : 'Validate key'}
                </Button>
              </div>
            </div>
          )}
        </Group>
      </SettingsSection>

      <SettingsSection title="Provider">
        <Group overflowVisible ariaLabel="Provider">
          <Row
            title="Provider"
            subtitle={
              settings.provider === 'auto'
                ? active
                  ? `Using ${providerName(active)}`
                  : 'OpenRouter when connected, else Gemini'
                : undefined
            }
            trailing={
              <Select
                ariaLabel="Provider"
                options={PROVIDER_OPTIONS}
                value={settings.provider}
                onChange={(provider) => void save({ provider, models: {} })}
              />
            }
          />
        </Group>
      </SettingsSection>

      {active && (
        <ModelSettings
          key={active}
          settings={settings}
          provider={active}
          save={save}
        />
      )}

      <EmbeddingSettings
        subjects={subjects}
        enabled={Boolean(settings.embeddings)}
        available={settings.enabled && gemini}
        onChange={(embeddings) => save({ embeddings })}
      />

      {error && (
        <SectionFooter className="section-footer-error">
          <span role="alert">{error}</span>
        </SectionFooter>
      )}

      <SectionFooter>
        Deck generation stays with the{' '}
        <a href="#/import" className="settings-link">
          Import with your AI
        </a>{' '}
        prompt.
      </SectionFooter>
    </SettingsPage>
  );
}
