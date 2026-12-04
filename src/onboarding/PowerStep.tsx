/**
 * "Turn on AI in Flipwise": sign in to OpenRouter (Google works, free account and free models).
 * Unlocks quizzes, answer feedback and chat with your notes. OpenRouter redirects back here;
 * the flow's progress is persisted, so it resumes on this step and finishes the key exchange.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { beginOpenRouter, finishOpenRouter } from '../ai/connect';
import { getAiSettings, getKey, writeLocal } from '../ai/storage';
import { Button, CheckIcon, SparklesIcon } from '../ui';

const sv = (vars: Record<string, string | number>) => vars as CSSProperties;

const FEATURES = [
  { title: 'Quiz me', sub: 'Fresh questions from your cards' },
  { title: 'Check my answer', sub: 'Type it, get feedback' },
  { title: 'Ask my notes', sub: 'Chat with your lectures' },
] as const;

/** Connected state for OpenRouter; also completes a pending redirect. */
export function useOpenRouter() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void finishOpenRouter()
      .then(async (justConnected) => {
        if (justConnected) {
          // Connecting from setup also switches the AI features on.
          const s = await getAiSettings();
          if (!s.enabled) await writeLocal('settings', { ...s, enabled: true });
        }
      })
      .catch((e: Error) => live && setError(e.message))
      .then(() => getKey('openrouter'))
      .then((k) => live && setConnected(Boolean(k)))
      .catch(() => live && setConnected(false));
    return () => {
      live = false;
    };
  }, []);
  return { connected, error, setError };
}

export function PowerStep({
  returnHash,
  heading = true,
  newDevice = false,
}: {
  returnHash: string;
  heading?: boolean;
  /** Signed in on another device before: say why this step is here again. */
  newDevice?: boolean;
}) {
  const { connected, error, setError } = useOpenRouter();
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      location.assign(await beginOpenRouter(undefined, returnHash));
    } catch {
      setBusy(false);
      setError('Could not start the connection. Please try again.');
    }
  };

  return (
    <>
      {heading && (
        <header className="ob-head on-stage">
          <h1 className="ob-title">{newDevice ? 'Welcome back. One more thing' : 'Turn on AI in Flipwise'}</h1>
          <p className="ob-lead">
            {newDevice
              ? 'Your cards are here. AI features connect per device, so sign in to OpenRouter on this one too. It’s free and takes a few seconds.'
              : 'Sign in to OpenRouter with your Google account. It’s free, and it powers quizzes, answer feedback and chat right here in the app.'}
          </p>
        </header>
      )}

      <div className={`ob-card pw-card${connected ? ' is-on' : ''}`} style={sv({ '--i': 0 })}>
        <div className="pw-orbit" aria-hidden="true">
          <span className="pw-core">
            {connected ? <CheckIcon size={26} /> : <SparklesIcon size={26} />}
          </span>
          <span className="pw-ring" />
          <span className="pw-ring pw-ring-2" />
        </div>
        <ul className="pw-features">
          {FEATURES.map((f, i) => (
            <li key={f.title} className="pw-feature" style={sv({ '--i': i })}>
              <span className="pw-feature-title">{f.title}</span>
              <span className="pw-feature-sub">{f.sub}</span>
            </li>
          ))}
        </ul>
      </div>

      {connected ? (
        <p className="ob-note on-stage" role="status">
          OpenRouter is connected and AI features are on. Change models any time in Settings › AI power-up.
        </p>
      ) : (
        <div className="ob-card pw-how" style={sv({ '--i': 1 })}>
          <ol className="pw-steps">
            <li>
              <span className="ob-step-num">1</span>Tap Connect OpenRouter
            </li>
            <li>
              <span className="ob-step-num">2</span>Choose “Continue with Google”
            </li>
            <li>
              <span className="ob-step-num">3</span>Approve, and you’re back here
            </li>
          </ol>
          <Button variant="primary" size="full" disabled={busy || connected === null} onClick={() => void connect()}>
            {busy ? 'Opening OpenRouter…' : 'Connect OpenRouter (free)'}
          </Button>
          <p className="ob-note pw-fine">
            Connect once on each device: the key stays on this device and never syncs. 18+. Requests send the cards
            and notes you use to the model provider.
          </p>
        </div>
      )}
      {error && (
        <p className="ob-note ob-note-error on-stage" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
