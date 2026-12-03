import { EmbeddingSettings } from './EmbeddingSettings';
import type { Subject } from '../demoSubjects';
import { ModelSettings } from './ModelSettings';
import { useEffect, useState } from 'react';
import { Button, Group, Switch } from '../ui';
import { PracticeHeader } from '../quiz/PracticeHeader';
import { beginOpenRouter, finishOpenRouter, geminiModels } from './connect';
import {
  getAiSettings,
  getKey,
  setKey,
  writeLocal,
  type AiSettings,
  type Provider,
  defaultSettings,
} from './storage';
import '../quiz/practice.css';
export function PowerUpPage({ subjects }: { subjects: readonly Subject[] }) {
  const [settings, setSettings] = useState<AiSettings>(defaultSettings),
    [gemini, setGemini] = useState(false),
    [router, setRouter] = useState(false),
    [key, setInput] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const refresh = async () => {
    setSettings(await getAiSettings());
    setGemini(Boolean(await getKey('gemini')));
    setRouter(Boolean(await getKey('openrouter')));
  };
  useEffect(() => {
    void finishOpenRouter()
      .then(refresh)
      .catch(() =>
        setError('Could not connect OpenRouter. Try connecting again.'),
      );
  }, []);
  // The provider requests go to (mirrors resolveProvider): the pick if connected, else the other.
  const order: Provider[] =
    settings.provider === 'gemini' ? ['gemini', 'openrouter'] : ['openrouter', 'gemini'];
  const active =
    order.find((p) => (p === 'gemini' ? gemini : router)) ?? null;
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
    <div className="section-stack practice power-up-page">
      <PracticeHeader
        title="AI power-up"
        backHref="#/settings"
        backLabel="Settings"
        subtitle="Connect OpenRouter (or Gemini) for quizzes, feedback and chat."
      />
      <Group>
        <div className="group-row power-up-toggle">
          <span>AI power-up</span>
          <Switch
            checked={settings.enabled}
            onChange={(enabled) => void save({ enabled })}
            ariaLabel="AI power-up"
          />
        </div>
      </Group>
      <p className="row-sub">
        18+ only. Keys stay on this device. Requests send selected cards, notes
        and your answers to the provider. Free-tier Gemini content may be used
        by Google to improve products.
      </p>
      <section className="power-up-provider">
        <h2>OpenRouter</h2>
        <Group>
          <div className="practice-content">
            <p>
              Recommended. Sign in to use free models; the default is fast and
              rarely fails. Data policies vary by model.
            </p>
            {router ? (
              <>
                <strong className="power-up-status">OpenRouter connected</strong>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void setKey('openrouter')
                      .then(() => setRouter(false))
                      .catch(() =>
                        setError('Could not remove the key from this device.'),
                      )
                  }
                >
                  Disconnect OpenRouter
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                onClick={() =>
                  void beginOpenRouter()
                    .then((url) => location.assign(url))
                    .catch(() =>
                      setError('Could not start connection. Please try again.'),
                    )
                }
              >
                Connect OpenRouter
              </Button>
            )}
          </div>
        </Group>
      </section>
      <section className="power-up-provider">
        <h2>Gemini</h2>
        <p className="row-sub">Used when OpenRouter isn't connected.</p>
        {gemini ? (
          <Group>
            <div className="practice-content">
              <strong className="power-up-status">Gemini connected</strong>
              <p>Key saved on this device.</p>
              <Button
                variant="secondary"
                onClick={() =>
                  void setKey('gemini')
                    .then(() => setGemini(false))
                    .catch(() =>
                      setError('Could not remove the key from this device.'),
                    )
                }
              >
                Remove Gemini key
              </Button>
            </div>
          </Group>
        ) : (
          <Group>
            <div className="practice-content">
              <ol>
                <li>
                  Open{' '}
                  <a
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
              <label>
                Gemini API key
                <input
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
              <Button
                variant="primary"
                disabled={busy || !key.trim()}
                onClick={() => void validate()}
              >
                {busy ? 'Checking…' : 'Validate key'}
              </Button>
              <p className="row-sub">
                School and Workspace accounts may be blocked. Try a personal
                account.
              </p>
            </div>
          </Group>
        )}
      </section>
      <label>
        Provider
        <select
          aria-label="Provider"
          value={settings.provider}
          onChange={(e) =>
            void save({
              provider: e.target.value as AiSettings['provider'],
              models: {},
            })
          }
        >
          <option value="auto">Automatic (OpenRouter, else Gemini)</option>
          <option value="openrouter">OpenRouter</option>
          <option value="gemini">Gemini</option>
        </select>
      </label>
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
      {error && <p role="alert">{error}</p>}
      <p className="row-sub">
        Deck generation stays with the{' '}
        <a href="#/import">Import with your AI</a> prompt.
      </p>
    </div>
  );
}
