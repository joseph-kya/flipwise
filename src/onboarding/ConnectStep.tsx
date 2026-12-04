/**
 * "Connect your AI": add the Flipwise plugin to ChatGPT or Claude with the MCP link, then say
 * "Onboard me to Flipwise". The AI interviews the user and creates their courses, lecture decks
 * and cards through the connection; they sync in here live.
 *
 * Motion: a looping mock of the chosen app walks through each step (transform/opacity only,
 * restarted per step by key). Tapping a step jumps there and pauses the loop for a while.
 * Motion Reduced/Off shows each step's finished frame and never auto-advances.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ImportedData } from '../anki/types';
import { plural } from '../plural';
import { Button, CheckIcon, CopyIcon, Segmented, SubjectTile } from '../ui';
import { AI_CLIENTS, MCP_URL, ONBOARD_PHRASE, type AiClient, type AiClientId, type WalkStep } from './aiClients';
import { currentMotion } from './Explainer';

const sv = (vars: Record<string, string | number>) => vars as CSSProperties;
const CLIENT_KEY = 'flipwise.onboarding-client.v1';

function readClient(): AiClientId {
  try {
    const v = localStorage.getItem(CLIENT_KEY);
    if (v === 'chatgpt' || v === 'claude') return v;
  } catch {}
  return 'chatgpt';
}

export function CopyField({ value, label, mono = false }: { value: string; label: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setManual(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setManual(true);
      input.current?.focus();
      input.current?.select();
    }
  };
  return (
    <div className={`cf${copied ? ' is-copied' : ''}`}>
      <input
        ref={input}
        className={`cf-value${mono ? ' is-mono' : ''}`}
        readOnly
        value={value}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
      />
      <button type="button" className="cf-btn" onClick={() => void copy()} aria-label={`Copy ${label.toLowerCase()}`}>
        <span className="cf-btn-icon" aria-hidden="true">
          {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
        </span>
        <span>{copied ? 'Copied' : 'Copy'}</span>
      </button>
      <span className="sr-only" role="status">
        {copied ? `${label} copied.` : manual ? 'Select the text and copy it.' : ''}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The animated mock window

function Cursor({ x, y }: { x: string; y: string }) {
  return (
    <span className="cd-cursor" style={sv({ left: x, top: y })} aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24">
        <path d="M5 3l14 8-6.5 1.6L9.5 19z" fill="#fff" stroke="#111" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      <span className="cd-tap" />
    </span>
  );
}

function DemoScreen({ step, client }: { step: WalkStep; client: AiClient }) {
  switch (step.screen) {
    case 'settings': {
      const rows = ['General', step.target ?? 'Connectors', 'Personalization', 'Account'];
      return (
        <div className="cd-screen">
          <span className="cd-heading">Settings</span>
          <ul className="cd-list">
            {rows.map((r, i) => (
              <li key={r} className={`cd-row${i === 1 ? ' is-target' : ''}`} style={sv({ '--i': i })}>
                <span className="cd-row-icon" />
                {r}
                <span className="cd-row-chev">›</span>
              </li>
            ))}
          </ul>
          <Cursor x="62%" y="49%" />
        </div>
      );
    }
    case 'toggle':
      return (
        <div className="cd-screen">
          <span className="cd-heading">Advanced settings</span>
          <ul className="cd-list">
            <li className="cd-row" style={sv({ '--i': 0 })}>
              <span className="cd-row-icon" />
              {step.target}
              <span className="cd-switch" />
            </li>
            <li className="cd-row cd-row-muted" style={sv({ '--i': 1 })}>
              Plugins can read and write your data.
            </li>
          </ul>
          <Cursor x="84%" y="34%" />
        </div>
      );
    case 'paste':
      return (
        <div className="cd-screen">
          <span className="cd-heading">Add plugin</span>
          <div className="cd-field" style={sv({ '--i': 0 })}>
            <span className="cd-field-label">Name</span>
            <span className="cd-type cd-type-short">Flipwise</span>
          </div>
          <div className="cd-field" style={sv({ '--i': 1 })}>
            <span className="cd-field-label">URL</span>
            <span className="cd-type cd-type-long">{MCP_URL.replace(/^https:\/\//, '')}</span>
          </div>
          <span className="cd-button" style={{ '--hue': client.hue } as CSSProperties}>
            {client.id === 'chatgpt' ? 'Create' : 'Add'}
          </span>
          <Cursor x="78%" y="86%" />
        </div>
      );
    case 'consent':
      return (
        <div className="cd-screen cd-consent">
          <span className="cd-heading">Connect Flipwise</span>
          <span className="cd-check is-on" style={sv({ '--i': 0 })}>
            <span className="cd-box">✓</span>Read your flashcards
          </span>
          <span className="cd-check cd-check-late" style={sv({ '--i': 1 })}>
            <span className="cd-box">✓</span>Change your flashcards
          </span>
          <span className="cd-google">
            <span className="cd-g" aria-hidden="true">G</span>Continue with Google
          </span>
          <Cursor x="18%" y="55%" />
        </div>
      );
    case 'chat':
      return (
        <div className="cd-screen cd-chat">
          <span className="cd-bubble cd-user">{ONBOARD_PHRASE}</span>
          <span className="cd-typing" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="cd-bubble cd-ai">Hi! Which courses are you taking this term?</span>
          <span className="cd-chips">
            <span className="cd-chip" style={sv({ '--i': 0 })}>+ Analysis 1</span>
            <span className="cd-chip" style={sv({ '--i': 1 })}>+ Physics 1</span>
            <span className="cd-chip" style={sv({ '--i': 2 })}>+ 48 cards</span>
          </span>
        </div>
      );
  }
}

const durationOf = (step: WalkStep) => (step.screen === 'chat' ? 5200 : 3000);

function ConnectDemo({ client }: { client: AiClient }) {
  const [index, setIndex] = useState(0);
  const [pausedUntil, setPausedUntil] = useState(0);
  const [visible, setVisible] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const motion = currentMotion();
  const animated = motion === 'full';

  useEffect(() => setIndex(0), [client.id]);

  // Only loop while on screen (and the tab is visible).
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!animated || !visible) return;
    const wait = Math.max(durationOf(client.steps[index]), pausedUntil - Date.now());
    const id = window.setTimeout(() => setIndex((i) => (i + 1) % client.steps.length), wait);
    return () => window.clearTimeout(id);
  }, [animated, visible, index, client, pausedUntil]);

  const step = client.steps[index];
  const host = client.href.replace(/^https:\/\//, '').replace(/\/$/, '');

  return (
    <div ref={root} className="cd" data-motion={animated ? 'full' : 'still'}>
      <div className="cd-window ob-card" style={{ '--hue': client.hue } as CSSProperties} aria-hidden="true">
        <div className="cd-bar">
          <span className="cd-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="cd-url">{host}</span>
        </div>
        <div key={`${client.id}-${index}`} className="cd-stage">
          <DemoScreen step={step} client={client} />
        </div>
        {animated && (
          <div className="cd-timeline">
            {client.steps.map((s, i) => (
              <span
                key={i}
                className={`cd-tick${i < index ? ' is-done' : ''}${i === index ? ' is-current' : ''}`}
                style={i === index ? sv({ '--dur': `${durationOf(s)}ms` }) : undefined}
              />
            ))}
          </div>
        )}
      </div>

      <ol className="cd-steps group" aria-label={`Connect ${client.name}`}>
        {client.steps.map((s, i) => (
          <li key={i} className={`cd-step${i === index ? ' is-current' : ''}${i < index ? ' is-done' : ''}`}>
            <button
              type="button"
              className="cd-step-btn"
              aria-current={i === index ? 'step' : undefined}
              onClick={() => {
                setIndex(i);
                setPausedUntil(Date.now() + 9000);
              }}
            >
              <span className="ob-step-num cd-num">{i < index ? <CheckIcon size={14} /> : i + 1}</span>
              <span className="cd-step-copy">
                <span className="cd-step-title">{s.title}</span>
                {s.detail && <span className="cd-step-detail">{s.detail}</span>}
              </span>
            </button>
            {s.screen === 'paste' && <CopyField value={MCP_URL} label="Flipwise link" mono />}
            {s.screen === 'chat' && <CopyField value={ONBOARD_PHRASE} label="Onboarding message" />}
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live arrival: cards the AI creates sync in while this screen is open.

function libraryStats(data: ImportedData | null) {
  const subjects = data?.subjects.filter((s) => s.lectures.some((l) => l.cards.length)) ?? [];
  const cards = subjects.reduce((n, s) => n + s.lectures.reduce((m, l) => m + l.cards.length, 0), 0);
  return { subjects, cards };
}

function Arrivals({ imported, onRefresh }: { imported: ImportedData | null; onRefresh?: () => void }) {
  const { subjects, cards } = useMemo(() => libraryStats(imported), [imported]);
  // Poll while waiting so the cards appear without a reload (sync also runs on tab focus).
  useEffect(() => {
    if (!onRefresh) return;
    const id = window.setInterval(onRefresh, cards ? 15_000 : 6_000);
    return () => window.clearInterval(id);
  }, [onRefresh, cards]);

  if (!cards) {
    return (
      <div className="cd-arrivals ob-card is-waiting" role="status">
        <span className="cd-pulse" aria-hidden="true" />
        <span className="cd-arrivals-copy">
          <span className="cd-arrivals-title">Waiting for your AI</span>
          <span className="cd-arrivals-sub">Your courses and cards appear here as it creates them.</span>
        </span>
      </div>
    );
  }
  return (
    <div className="cd-arrivals ob-card is-arrived" role="status">
      <span className="cd-arrived-badge" aria-hidden="true">
        <CheckIcon size={18} />
      </span>
      <span className="cd-arrivals-copy">
        <span className="cd-arrivals-title">
          {plural(cards, 'card')} in {plural(subjects.length, 'course')}
        </span>
        <span className="cd-arrived-list">
          {subjects.slice(0, 4).map((s, i) => (
            <span key={s.id} className="cd-arrived-item" style={sv({ '--i': i })}>
              <SubjectTile subjectId={s.id} name={s.name} size="sm" />
              {s.name}
            </span>
          ))}
        </span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function ConnectStep({
  signedIn,
  canSignIn,
  signingIn,
  onSignIn,
  imported,
  onRefresh,
  other,
  heading = true,
}: {
  signedIn: boolean;
  /** Sign-in is configured and online. */
  canSignIn: boolean;
  signingIn?: boolean;
  onSignIn?: () => void;
  imported: ImportedData | null;
  onRefresh?: () => void;
  /** "Other ways to add cards": copy-prompt import, Anki, starter set. */
  other: ReactNode;
  heading?: boolean;
}) {
  const [clientId, setClientId] = useState<AiClientId>(readClient);
  const client = AI_CLIENTS.find((c) => c.id === clientId)!;
  const pick = (id: AiClientId) => {
    setClientId(id);
    try {
      localStorage.setItem(CLIENT_KEY, id);
    } catch {}
  };

  return (
    <>
      {heading && (
        <header className="ob-head on-stage">
          <h1 className="ob-title">Let your AI set you up</h1>
          <p className="ob-lead">
            Add the Flipwise plugin to ChatGPT or Claude, then say “{ONBOARD_PHRASE}”. It asks about your courses and creates
            your lectures and cards for you.
          </p>
        </header>
      )}

      {!signedIn ? (
        <div className="ob-card cd-signin" style={sv({ '--i': 0 })}>
          <p className="ob-note">
            Your AI writes into your Flipwise account, so sign in first.
            {!canSignIn && ' Sign-in isn’t available right now; use one of the other ways below.'}
          </p>
          {canSignIn && onSignIn && (
            <Button variant="primary" size="full" disabled={signingIn} onClick={onSignIn}>
              {signingIn ? 'Signing in…' : 'Sign in with Google'}
            </Button>
          )}
        </div>
      ) : (
        <>
          <section aria-label="Choose your AI" className="cd-picker" style={sv({ '--i': 0 })}>
            <Segmented
              ariaLabel="Your AI"
              value={clientId}
              onChange={pick}
              options={AI_CLIENTS.map((c) => ({ value: c.id, label: c.name }))}
            />
          </section>
          <section aria-label={`Connect ${client.name}`} style={sv({ '--i': 1 })}>
            <ConnectDemo client={client} />
            {client.note && <p className="ob-note cd-client-note">{client.note}</p>}
            <div className="cd-open">
              <Button variant="secondary" size="full" href={client.href} external>
                Open {client.name}
              </Button>
            </div>
          </section>
          <section aria-label="Progress" style={sv({ '--i': 2 })}>
            <Arrivals imported={imported} onRefresh={onRefresh} />
          </section>
        </>
      )}

      <section aria-label="Other ways to add cards" style={sv({ '--i': 3 })}>{other}</section>
    </>
  );
}

export { libraryStats };
