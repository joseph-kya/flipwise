import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Subject } from '../demoSubjects';
import { fetchNotesIndex } from '../notes/sourceLink';
import type { NotesIndex } from '../notes/types';
import { useAiReady } from '../quiz/useAiReady';
import { noteDocuments } from '../search/documents';
import type { SearchDocument } from '../search/keyword';
import { Button, SparklesIcon } from '../ui';
import { InlineCardText } from '../anki/content';
import { PracticeHeader } from '../quiz/PracticeHeader';
import { ChatIcon } from './AskEntry';
import { askCards, chatCardDraft, citedSources, scopeTopics } from './chat';
import { aiErrorMessage } from './providers';
import type { Provider } from './storage';
import { RichInline, RichText } from './RichText';
import {
  loadTurns,
  readPageContext,
  saveTurns,
  scopeDocuments,
  scopeLabel,
  starterQuestions,
  type ChatScope,
} from './chatScope';

/** One exchange. `text` grows while the answer streams; `error` is shown in the answer bubble. */
type Turn = {
  question: string;
  text: string;
  sources: SearchDocument[];
  status: 'waiting' | 'streaming' | 'done' | 'error';
  model?: string;
  provider?: Provider;
  error?: string;
  /** The error needs a fix in Settings (no key, rejected key). */
  setup?: boolean;
};
const restored = (turn: Partial<Turn> | null): turn is Turn =>
  Boolean(turn && typeof turn.question === 'string' && typeof turn.text === 'string' && Array.isArray(turn.sources));

const SendIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);

/** The answer, with small superscript links for the sources it cites, and those sources as chips. */
function Answer({ turn }: { turn: Turn }) {
  const cite = useCallback(
    (n: number) => {
      const source = turn.sources[n - 1];
      return source ? (
        <a className="chat-cite" href={source.href} title={source.title} aria-label={`Source ${n}: ${source.title}`}>
          {n}
        </a>
      ) : null;
    },
    [turn.sources],
  );
  const cited = turn.status === 'done' ? citedSources(turn.text, turn.sources) : [];
  return (
    <>
      <RichText className="chat-reply" text={turn.text} cite={cite} />
      {cited.length > 0 && (
        <ul className="chat-sources" aria-label="Sources">
          {cited.map(({ n, source }) => (
            <li key={source.href}>
              <a className="chat-source" href={source.href} title={source.title}>
                <span className="chat-source-n" aria-hidden="true">
                  {n}
                </span>
                <span className="chat-source-title">
                  <InlineCardText text={source.title} />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ChatPage({
  subjects,
  scope: routeScope = { kind: 'all' },
  onDraft,
}: {
  subjects: readonly Subject[];
  scope?: ChatScope;
  onDraft: (draft: string) => void;
}) {
  const ready = useAiReady();
  const [scope, setScope] = useState<ChatScope>(routeScope);
  const [index, setIndex] = useState<NotesIndex | null>(null);
  const [notes, setNotes] = useState<SearchDocument[]>([]);
  const [page, setPage] = useState(() => readPageContext(routeScope));
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns<Partial<Turn>>(routeScope).filter(restored));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const pageEl = useRef<HTMLDivElement>(null);
  const lastTurn = useRef<HTMLElement>(null);
  const last = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  /** Pixels of the layout viewport the floating composer (plus keyboard or safe area) covers. */
  const covered = useRef(96);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    void fetchNotesIndex().then((value) => active && setIndex(value), () => undefined);
    void noteDocuments().then((value) => active && setNotes(value), () => undefined);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!busy) saveTurns(routeScope, turns.filter((turn) => turn.status === 'done'));
  }, [routeScope, turns, busy]);

  const documents = useMemo(
    () => scopeDocuments(scope, subjects, notes, index),
    [scope, subjects, notes, index],
  );
  const label = scopeLabel(scope, subjects, index);
  const starters = starterQuestions(scope, subjects, documents, page);

  /**
   * Bring the newest message into view above the composer. A reply taller than the space above the
   * composer starts at its question instead, so its first lines are never scrolled off the top.
   */
  const scrollNewest = (behavior: ScrollBehavior) => {
    const turn = lastTurn.current;
    const answer = last.current;
    if (!turn || !answer) return;
    const viewport = window.visualViewport;
    const room = (viewport?.height ?? window.innerHeight) - covered.current - 24;
    if (turn.getBoundingClientRect().height > room) turn.scrollIntoView?.({ block: 'start', behavior });
    else answer.scrollIntoView?.({ block: 'end', behavior });
  };

  // The composer floats above the safe area or the on-screen keyboard (visualViewport shrinks, the
  // layout viewport doesn't). Publish the keyboard inset and how much the composer covers, so the
  // message list pads and scrolls clear of it (practice.css .chat-page).
  useEffect(() => {
    const root = pageEl.current;
    const dockEl = dock.current;
    if (!ready || !root || !dockEl) return;
    const viewport = window.visualViewport;
    let keyboard = 0;
    const update = () => {
      const inset = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      root.style.setProperty('--chat-keyboard-inset', `${Math.round(inset)}px`);
      covered.current = Math.ceil(Math.max(0, window.innerHeight - dockEl.getBoundingClientRect().top));
      root.style.setProperty('--chat-clear', `${covered.current}px`);
      // Keyboard opening or closing while typing: keep the newest message visible above the composer.
      if (Math.abs(inset - keyboard) > 1 && document.activeElement === input.current) {
        requestAnimationFrame(() => scrollNewest('auto'));
      }
      keyboard = inset;
    };
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(dockEl);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [ready]);
  useEffect(() => {
    if (turns.length || busy) scrollNewest('smooth');
  }, [turns, busy]);
  // Grow the composer with its text, up to five lines.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [question]);

  const update = (patch: Partial<Turn>) =>
    setTurns((previous) => [...previous.slice(0, -1), { ...previous[previous.length - 1], ...patch }]);

  async function ask(event: FormEvent | null, text = question, retry = false) {
    event?.preventDefault();
    const asked = text.trim();
    if (!ready || !asked || pending.current) return;
    pending.current = true;
    setBusy(true);
    setQuestion('');
    // Retrying replaces the failed turn instead of repeating the question.
    const earlier = retry ? turns.slice(0, -1) : turns;
    setTurns([...earlier, { question: asked, text: '', sources: [], status: 'waiting' }]);
    const pinned: SearchDocument | undefined =
      page && page.text
        ? { id: `page:${page.href}`, href: page.href, title: `${page.title} › ${page.heading}`, text: page.text, kind: 'note' }
        : undefined;
    controller.current?.abort();
    const abort = (controller.current = new AbortController());
    try {
      const reply = await askCards(
        asked,
        documents,
        earlier
          .filter((turn) => turn.status === 'done')
          .map((turn) => ({ question: turn.question, answer: turn.text, sources: turn.sources })),
        {
          pinned,
          context: {
            scope: label,
            topics: scope.kind === 'all' ? undefined : scopeTopics(documents),
            page: page ? { title: page.title, heading: page.heading } : undefined,
          },
          onText: (partial) => update({ text: partial, status: 'streaming' }),
          signal: abort.signal,
        },
      );
      update({ text: reply.text, sources: reply.sources, model: reply.model, provider: reply.provider, status: 'done' });
    } catch (error) {
      if (abort.signal.aborted) return;
      const kind = error instanceof Error && 'kind' in error ? (error as { kind: string }).kind : '';
      update({
        status: 'error',
        error: aiErrorMessage(error, 'The AI could not answer just now. Try again in a moment.'),
        setup: kind === 'setup' || kind === 'key' || kind === 'models',
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const deck = (() => {
    const subject = scope.kind === 'subject' ? subjects.find((s) => s.id === scope.subjectId) : undefined;
    return `${subject?.collectionLabel ?? 'Study'}::${subject?.name ?? 'Chat notes'}::Chat drafts`;
  })();

  const backSubject =
    routeScope.kind === 'subject' ? subjects.find((s) => s.id === routeScope.subjectId) : undefined;

  return (
    <div ref={pageEl} className={`practice section-stack chat-page${ready ? ' chat-active' : ''}`}>
      <PracticeHeader
        title="Chat with your cards & notes"
        plain
        backHref={
          routeScope.kind === 'subject'
            ? backSubject
              ? `#/subjects/${encodeURIComponent(backSubject.id)}`
              : '#/subjects'
            : routeScope.kind === 'note'
              ? `#/notes/${routeScope.courseSlug}/${routeScope.noteSlug}`
              : '#/practice/search'
        }
        backLabel={
          routeScope.kind === 'subject'
            ? (backSubject?.name ?? 'Subjects')
            : routeScope.kind === 'note'
              ? 'Notes'
              : 'Search'
        }
        subtitle={ready ? undefined : 'A tutor that knows your cards and notes, and links back to them.'}
      >
        {ready && (
          <div className="chat-scope">
            <span className="chat-scope-chip">
              <span className="chat-scope-kicker">Asking</span>
              <span className="chat-scope-label">{label}</span>
            </span>
            {scope.kind !== 'all' && (
              <button
                type="button"
                className="chat-scope-widen"
                onClick={() => {
                  setScope({ kind: 'all' });
                  setPage(null);
                }}
              >
                All cards
              </button>
            )}
          </div>
        )}
      </PracticeHeader>

      {!ready ? (
        <div className="practice-empty chat-locked">
          <span className="practice-entry-icon">
            <ChatIcon />
          </span>
          <strong>Ask your cards anything</strong>
          <p className="row-sub">
            Chat needs the optional AI power-up. Your study doesn’t: search, quizzes and Test me work without it.
          </p>
          <div className="practice-answer-actions">
            <Button variant="primary" href="#/settings/ai">
              Set up AI power-up
            </Button>
            <Button variant="secondary" href="#/practice/search">
              Search instead
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="chat-privacy">Matching excerpts and your recent questions go to your AI provider.</p>
          {page && (
            <p className="chat-page-context">
              About this section: <strong>{page.heading}</strong>
            </p>
          )}
          {!turns.length && (
            <section className="chat-starters" aria-label="Suggested questions">
              <p className="row-sub">
                {documents.length
                  ? 'Try one of these, or ask your own question below.'
                  : 'No cards or notes in this scope yet.'}
              </p>
              {starters.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="chat-starter"
                  disabled={busy}
                  onClick={() => void ask(null, prompt)}
                >
                  <SparklesIcon size={15} />
                  <span>
                    <InlineCardText text={prompt} />
                  </span>
                </button>
              ))}
            </section>
          )}
          <div className="chat-history" aria-label="Conversation" aria-live="polite">
            {turns.map((turn, i) => (
              <article key={i} className="chat-turn" ref={i === turns.length - 1 ? lastTurn : undefined}>
                <div className="chat-bubble chat-question">
                  <RichInline text={turn.question} />
                </div>
                <div
                  className={`chat-bubble chat-answer${turn.status === 'error' ? ' is-error' : ''}`}
                  ref={i === turns.length - 1 ? last : undefined}
                  aria-busy={turn.status === 'waiting' || turn.status === 'streaming'}
                >
                  {turn.status === 'waiting' ? (
                    <p className="chat-typing" aria-label="Thinking">
                      <span />
                      <span />
                      <span />
                    </p>
                  ) : (
                    turn.text && <Answer turn={turn} />
                  )}
                  {turn.status === 'error' && (
                    <div className="chat-error" role="alert">
                      <p>{turn.error}</p>
                      <div className="chat-error-actions">
                        {turn.setup ? (
                          <Button variant="secondary" className="btn-compact" href="#/settings/ai">
                            Open AI settings
                          </Button>
                        ) : (
                          i === turns.length - 1 && (
                            <Button
                              variant="secondary"
                              className="btn-compact"
                              disabled={busy}
                              onClick={() => void ask(null, turn.question, true)}
                            >
                              Try again
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  )}
                  {turn.status === 'done' && (
                    <div className="chat-answer-foot">
                      <span className="chat-model" title={turn.provider === 'openrouter' ? 'OpenRouter' : 'Gemini'}>
                        {turn.model}
                      </span>
                      <Button
                        variant="plain"
                        className="btn-compact"
                        onClick={() => onDraft(chatCardDraft(turn.question, turn.text, deck))}
                      >
                        Make a card
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="chat-dock" ref={dock}>
            <form className="chat-composer" onSubmit={(event) => void ask(event)}>
              <div className="chat-input-row">
                <textarea
                  ref={input}
                  aria-label="Ask a question"
                  placeholder={page ? 'Ask about this section…' : 'Ask a question…'}
                  rows={1}
                  value={question}
                  maxLength={700}
                  enterKeyHint="send"
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) void ask(event);
                  }}
                />
                <button
                  className="chat-send"
                  type="submit"
                  aria-label={busy ? 'Asking' : 'Ask'}
                  disabled={busy || !question.trim()}
                >
                  <SendIcon />
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}

