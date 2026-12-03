import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Subject } from '../demoSubjects';
import { fetchNotesIndex } from '../notes/sourceLink';
import type { NotesIndex } from '../notes/types';
import { useAiReady } from '../quiz/useAiReady';
import { noteDocuments } from '../search/documents';
import type { SearchDocument } from '../search/keyword';
import { Button, SparklesIcon } from '../ui';
import { PracticeHeader } from '../quiz/PracticeHeader';
import { ChatIcon } from './AskEntry';
import { askCards, chatCardDraft } from './chat';
import {
  loadTurns,
  readPageContext,
  saveTurns,
  scopeDocuments,
  scopeLabel,
  starterQuestions,
  type ChatScope,
} from './chatScope';

type Reply = NonNullable<Awaited<ReturnType<typeof askCards>>>;
/** reply: undefined while waiting, null when nothing in scope matched. */
type Turn = { question: string; reply?: Reply | null };

const SendIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);

/** Reply text with [n] turned into links to the cited card or note. */
function Cited({ reply }: { reply: Reply }) {
  return (
    <p className="chat-reply">
      {reply.text.split(/(\[\d+\])/g).map((part, i) => {
        const match = /^\[(\d+)\]$/.exec(part);
        const source = match && reply.sources[Number(match[1]) - 1];
        return source ? (
          <a key={i} className="chat-cite" href={source.href} title={source.title}>
            {match[1]}
          </a>
        ) : (
          part
        );
      })}
    </p>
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
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns<Turn>(routeScope));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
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
  useEffect(
    () => saveTurns(routeScope, turns.filter((turn) => turn.reply !== undefined)),
    [routeScope, turns],
  );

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

  async function ask(event: FormEvent | null, text = question) {
    event?.preventDefault();
    const asked = text.trim();
    if (!ready || !asked || pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    setQuestion('');
    setTurns((previous) => [...previous, { question: asked }]);
    const pinned: SearchDocument | undefined =
      page && page.text
        ? { id: `page:${page.href}`, href: page.href, title: `${page.title} › ${page.heading}`, text: page.text, kind: 'note' }
        : undefined;
    try {
      const reply = await askCards(
        asked,
        documents,
        turns.flatMap((turn) => (turn.reply ? [{ question: turn.question, answer: turn.reply.text }] : [])),
        { pinned, narrow: scope.kind !== 'all' },
      );
      setTurns((previous) => [...previous.slice(0, -1), { question: asked, reply }]);
    } catch (error) {
      setTurns((previous) => previous.slice(0, -1));
      setQuestion(asked);
      setNotice(
        error instanceof Error && error.name === 'AiUnavailable'
          ? error.message
          : 'AI could not answer just now. Try again, or search your cards and notes.',
      );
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
        subtitle={ready ? undefined : 'Answers come from your own material, with links back to it.'}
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
                  <span>{prompt}</span>
                </button>
              ))}
            </section>
          )}
          <div className="chat-history" aria-label="Conversation" aria-live="polite">
            {turns.map(({ question: asked, reply }, i) => (
              <article key={i} className="chat-turn" ref={i === turns.length - 1 ? lastTurn : undefined}>
                <p className="chat-bubble chat-question">{asked}</p>
                <div className="chat-bubble chat-answer" ref={i === turns.length - 1 ? last : undefined}>
                  {reply ? (
                    <>
                      <Cited reply={reply} />
                      {reply.sources.length > 0 && (
                        <ol className="chat-sources" aria-label="Sources">
                          {reply.sources.map((source, n) => (
                            <li key={source.href}>
                              <a href={source.href}>
                                <span className="chat-cite" aria-hidden="true">
                                  {n + 1}
                                </span>
                                <span className="chat-source-title">{source.title}</span>
                              </a>
                            </li>
                          ))}
                        </ol>
                      )}
                      <div className="chat-answer-foot">
                        <span className="row-sub">
                          {reply.provider === 'gemini' ? 'Gemini' : 'OpenRouter'} · {reply.model} ·{' '}
                          {reply.remaining === undefined
                            ? `${reply.used} today`
                            : `about ${reply.remaining} left today`}
                        </span>
                        <Button
                          variant="plain"
                          className="btn-compact"
                          onClick={() => onDraft(chatCardDraft(asked, reply.text, deck))}
                        >
                          Make a card
                        </Button>
                      </div>
                    </>
                  ) : reply === undefined ? (
                    <p className="chat-typing" aria-label="Looking through your study material">
                      <span />
                      <span />
                      <span />
                    </p>
                  ) : (
                    <p>Nothing in {label} matches that. Try a term from your cards, or ask about all cards.</p>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="chat-dock" ref={dock}>
            <form className="chat-composer" onSubmit={(event) => void ask(event)}>
              {notice && (
                <p className="chat-notice" role="alert">
                  {notice}
                </p>
              )}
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

