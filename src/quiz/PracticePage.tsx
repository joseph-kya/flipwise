import { flagNames, type CardFlag, type CardStatus } from '../cardStatus';
import { isStudyEligible, studyDay } from '../scheduler';
import { embeddingsReady, semanticSearch } from '../ai/embeddings';
import { ChatIcon, LockIcon } from '../ai/AskEntry';
import { AiFeedback, feedbackError, gradeAnswer, type FeedbackState } from './AiTestRound';
import { aiErrorMessage } from '../ai/providers';
import { RichInline } from '../ai/RichText';
import { useAiReady } from './useAiReady';
import { makeAiQuiz } from './aiQuiz';
import { sourceDocuments } from '../sources/source';
import { useSources } from '../sources/store';
import { RatingButtons } from '../study/RatingButtons';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { stableCardId } from '../anki/types';
import { CardContent } from '../anki/content';
import { Button, CheckIcon, ChevronRight, SparklesIcon } from '../ui';
import { makeQuestion, gradeQuestion } from './local';
import { keywordSearch, rankDocuments, type SearchDocument } from '../search/keyword';
import { cardDocuments, noteDocuments, plainText } from '../search/documents';
import type { Rating, ReviewEvent } from '../reviewLog';
import { ratingEvent } from '../scheduler';
import { AnswerReveal, PracticeHeader, PracticeProgress } from './PracticeHeader';
import './practice.css';

export interface PracticeProps {
  subjects: readonly Subject[];
  mode: string;
  subjectId?: string;
  lectureId?: string;
  log: readonly ReviewEvent[];
  retention: number;
  onAppend: (event: ReviewEvent) => Promise<unknown>;
  media?: Record<string, string>;
  today?: string;
  updateCardStatus?: (ids: readonly string[], patch: CardStatus) => Promise<void>;
  editableCardIds?: ReadonlySet<string>;
}

const CrossIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
const SearchGlyph = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </svg>
);

/** Soft locked note: what the power-up adds here, and where to set it up. Never blocks practice. */
function PowerUpHint({ children }: { children: string }) {
  return (
    <a className="practice-locked" href="#/settings/ai">
      <LockIcon size={13} />
      <span>{children}</span>
      <span className="practice-locked-link">Set up</span>
    </a>
  );
}

export function PracticePage(props: PracticeProps) {
  return props.mode === 'search' ? <SearchView {...props} /> : <PracticeRound {...props} />;
}

function PracticeRound({
  subjects,
  mode,
  subjectId,
  lectureId,
  log,
  retention,
  onAppend,
  media = {},
  today,
}: PracticeProps) {
  const [index, setIndex] = useState(0),
    [selected, setSelected] = useState<number | null>(null),
    [answer, setAnswer] = useState(''),
    [revealed, setRevealed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [score, setScore] = useState(0);
  const pending = useRef(false),
    started = useRef(Date.now());
  const cards = useMemo(
    () =>
      subjects.flatMap((s) =>
        s.lectures.flatMap((l) =>
          l.cards.map((c) => ({
            ...c,
            queuePosition: c.queuePosition ?? 0,
            cardId: stableCardId(s.id, l.id, c),
            subjectId: s.id,
            lessonId: l.id,
          })),
        ),
      ),
    [subjects],
  );
  const deck = useMemo(
    () =>
      cards.filter((c) =>
        mode === 'card'
          ? c.cardId === subjectId
          : isStudyEligible(c, today ?? studyDay(new Date())) && (!subjectId || c.subjectId === subjectId) &&
            (!lectureId || lectureId === 'all' || c.lessonId === lectureId),
      ),
    [cards, mode, subjectId, lectureId, today],
  );
  // The subject's imported notes: the slide matching a card grounds Test me feedback and quiz distractors.
  const sources = useSources(subjectId);
  const slideDocs = useMemo(() => sourceDocuments(sources), [sources]);
  const slideFor = (card: { front: string; back: string }) => {
    if (!slideDocs.length) return undefined;
    const [match] = rankDocuments(slideDocs, plainText(`${card.front} ${card.back}`), 1).map((m) => m.document);
    return match ? `${match.title}\n${match.text}` : undefined;
  };
  const ready = useAiReady();
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const checking = useRef<AbortController | null>(null);
  useEffect(() => () => checking.current?.abort(), []);
  const [aiQuestions, setAiQuestions] = useState<
    Awaited<ReturnType<typeof makeAiQuiz<(typeof deck)[number]>>>
  >([]);
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const localQuestions = useMemo(
    () =>
      deck
        .map((c) =>
          makeQuestion(
            c,
            deck.filter(
              (other) =>
                other.subjectId === c.subjectId &&
                other.lessonId === c.lessonId,
            ),
          ),
        )
        .filter((q) => q !== null),
    [deck],
  );
  const questions = aiQuestions.length ? aiQuestions : localQuestions;
  const question = questions[index],
    card = mode === 'quiz' ? question?.card : deck[index];
  const total = mode === 'quiz' ? questions.length : deck.length;
  const reset = () => {
    setIndex(0);
    setSelected(null);
    setScore(0);
    setAnswer('');
    setRevealed(false);
  };
  const startAiQuiz = async () => {
    setLoadingQuiz(true);
    setError('');
    try {
      const generated = await makeAiQuiz(deck, slideFor);
      if (!generated.length) throw new Error();
      setAiQuestions(generated);
      reset();
    } catch (failure) {
      setAiQuestions([]);
      reset();
      setError(
        `${aiErrorMessage(failure, 'The AI could not write a quiz just now.')} Practise with these questions meanwhile.`,
      );
    } finally {
      setLoadingQuiz(false);
    }
  };
  const next = () => {
    checking.current?.abort();
    setFeedback(null);
    setIndex((i) => i + 1);
    setSelected(null);
    setAnswer('');
    setRevealed(false);
    started.current = Date.now();
  };
  const choose = (option: number) => {
    if (selected !== null || !question) return;
    setSelected(option);
    if (gradeQuestion(question, option)) setScore((value) => value + 1);
  };
  const saveRating = async (
    card: (typeof deck)[number],
    rating: Rating,
    duration: number,
  ) => {
    await onAppend(
      ratingEvent(
        card,
        rating,
        log,
        new Date(),
        duration,
        retention,
        crypto.randomUUID(),
      ),
    );
  };
  const rate = async (rating: Rating) => {
    const current = deck[index];
    if (!current || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await saveRating(current, rating, Date.now() - started.current);
      next();
    } catch {
      setError('Could not save your rating. Please try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  /** Test me with AI: grade this answer and show the feedback before the student rates it. */
  const aiCheck = ready && mode === 'test';
  const check = async () => {
    const current = deck[index];
    if (!current || !answer.trim()) return;
    checking.current?.abort();
    const controller = (checking.current = new AbortController());
    setFeedback({ status: 'checking' });
    try {
      const grade = await gradeAnswer(current, answer.trim(), controller.signal, slideFor(current));
      if (controller.signal.aborted) return;
      setFeedback({ status: 'done', grade });
      setRevealed(true);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setFeedback({ status: 'error', message: feedbackError(failure) });
    }
  };
  const subject = subjects.find((item) => item.id === subjectId);
  const correct = question && selected !== null && gradeQuestion(question, selected);

  return (
    <div className={`section-stack practice practice-${mode}`}>
      <PracticeHeader
        title={mode === 'quiz' ? 'Quick quiz' : mode === 'card' ? 'Your card' : 'Test me'}
        plain={mode !== 'card'}
        backHref={
          mode === 'card'
            ? '#/practice/search'
            : subject
              ? `#/subjects/${encodeURIComponent(subject.id)}`
              : '#/subjects'
        }
        backLabel={mode === 'card' ? 'Search' : (subject?.name ?? 'Subjects')}
        subtitle={
          mode === 'quiz'
            ? 'Pick the answer. Quizzes never change your review schedule.'
            : mode === 'card'
              ? 'Recall it, check the answer, then rate it like a review.'
              : 'Answer in your own words, then rate yourself like a review.'
        }
      >
        {card && mode !== 'card' && (
          <PracticeProgress
            label={`${mode === 'quiz' ? 'Question' : 'Card'} ${index + 1} of ${total}`}
            value={index + (mode === 'quiz' ? (selected === null ? 0 : 1) : revealed ? 1 : 0)}
            total={total}
          />
        )}
      </PracticeHeader>

      {mode !== 'card' && (subject || deck.length > 0) && (
        <div className="practice-toolbar">
          {subject && (
            <label className="practice-select">
              <select
                aria-label="Lecture"
                value={lectureId ?? 'all'}
                onChange={(event) => {
                  location.hash = `/practice/${mode}/${encodeURIComponent(subject.id)}/${encodeURIComponent(event.target.value)}`;
                }}
              >
                <option value="all">All lectures</option>
                {subject.lectures.map((lecture) => (
                  <option key={lecture.id} value={lecture.id}>
                    {lecture.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ready && deck.length > 0 && mode === 'quiz' && (
            <Button variant="secondary" disabled={loadingQuiz} onClick={() => void startAiQuiz()}>
              <SparklesIcon size={16} />
              {loadingQuiz ? 'Writing quiz…' : aiQuestions.length ? 'New AI quiz' : 'AI quiz'}
            </Button>
          )}
        </div>
      )}
      {!ready && mode === 'quiz' && deck.length > 0 && (
        <PowerUpHint>AI can write trickier questions</PowerUpHint>
      )}
      {!ready && mode === 'test' && deck.length > 0 && (
        <PowerUpHint>Get AI feedback on what you wrote</PowerUpHint>
      )}
      {error && (
        <p className="practice-error" role="alert">
          {error}
        </p>
      )}

      {card ? (
        <>
          <article className="practice-card" aria-label="Question">
            {question && 'stem' in question && typeof question.stem === 'string' && mode === 'quiz' ? (
              <p className="practice-stem">
                <RichInline text={question.stem} />
              </p>
            ) : (
              <CardContent card={card} side="front" media={media} math />
            )}
          </article>
          {mode === 'quiz' && question ? (
            <>
              <div className="practice-options" role="group" aria-label="Answers">
                {question.options.map((option, i) => {
                  const isCorrect = i === question.correctIndex;
                  const state =
                    selected === null ? '' : isCorrect ? 'practice-correct' : selected === i ? 'practice-wrong' : 'practice-dim';
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={selected === i}
                      className={`practice-option ${state}`}
                      disabled={selected !== null}
                      onClick={() => choose(i)}
                    >
                      <span className="option-key" aria-hidden="true">
                        {selected !== null && isCorrect ? (
                          <CheckIcon size={15} />
                        ) : selected === i ? (
                          <CrossIcon />
                        ) : (
                          String.fromCharCode(65 + i)
                        )}
                      </span>
                      <span className="option-text">
                        <RichInline text={card.format === 'anki' ? plainText(option) : option} />
                      </span>
                      {selected !== null && isCorrect && <span className="option-verdict">Correct</span>}
                      {selected === i && !isCorrect && <span className="option-verdict">Incorrect</span>}
                    </button>
                  );
                })}
              </div>
              {selected !== null && (
                <AnswerReveal status className={correct ? 'is-correct' : 'is-wrong'}>
                  <h2 className="reveal-title">{correct ? 'Correct' : 'Not quite'}</h2>
                  <div className="reveal-answer">
                    <CardContent card={card} side="back" media={media} math />
                  </div>
                  <div className="practice-answer-actions">
                    {!correct && (
                      <Button
                        variant="secondary"
                        href={`#/practice/card/${encodeURIComponent((card as (typeof deck)[number]).cardId)}`}
                      >
                        Study this card
                      </Button>
                    )}
                    <Button variant="primary" onClick={next}>
                      {index + 1 < total ? 'Next question' : 'See result'}
                    </Button>
                  </div>
                </AnswerReveal>
              )}
            </>
          ) : (
            <>
              <label className="practice-field">
                <span>Your answer</span>
                <textarea
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Explain it in your own words"
                  readOnly={revealed || feedback?.status === 'checking'}
                />
              </label>
              {feedback && (revealed ? feedback.status === 'done' : feedback.status !== 'done') && (
                <AiFeedback state={feedback} onRetry={() => void check()} onSelfRate={() => setRevealed(true)} />
              )}
              {!revealed ? (
                aiCheck ? (
                  feedback?.status !== 'error' && (
                    <div className="practice-answer-actions">
                      <Button
                        variant="primary"
                        disabled={!answer.trim() || feedback?.status === 'checking'}
                        onClick={() => void check()}
                      >
                        <SparklesIcon size={16} />
                        {feedback?.status === 'checking' ? 'Checking…' : 'Check my answer'}
                      </Button>
                      <Button variant="secondary" disabled={feedback?.status === 'checking'} onClick={() => setRevealed(true)}>
                        Show answer
                      </Button>
                    </div>
                  )
                ) : (
                  <Button variant="primary" size="full" onClick={() => setRevealed(true)}>
                    Reveal answer
                  </Button>
                )
              ) : (
                <>
                  <AnswerReveal className="reveal-compare">
                    <h2 className="reveal-label">Card answer</h2>
                    <div className="reveal-answer">
                      <CardContent card={card} side="back" media={media} math />
                    </div>
                    <p className="row-sub">
                      {feedback?.status === 'done' ? 'Rate it, then the next card comes up.' : 'How well did your answer match?'}
                    </p>
                  </AnswerReveal>
                  <RatingButtons rate={rate} saving={busy} />
                </>
              )}
            </>
          )}
        </>
      ) : (
        <div className="practice-done">
          <h2>{index ? 'Round complete' : 'No questions yet'}</h2>
          <p>
            {index
              ? mode === 'quiz'
                ? `You got ${score} of ${total} right.`
                : 'Your ratings are saved to your schedule.'
              : mode === 'quiz'
                ? 'A quiz needs at least two cards with different answers. Try Test me instead.'
                : 'Choose a lecture with cards to practise.'}
          </p>
          <div className="practice-answer-actions">
            {index > 0 && (
              <Button variant="primary" onClick={reset}>
                {mode === 'quiz' ? 'Quiz again' : 'Go again'}
              </Button>
            )}
            <Button variant="secondary" href={subject ? `#/subjects/${encodeURIComponent(subject.id)}` : '#/subjects'}>
              Back to {subject?.name ?? 'subjects'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

type SearchMode = 'words' | 'meaning';
function SearchView({ subjects, updateCardStatus, editableCardIds }: PracticeProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [savingStatus, setSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState('');
  const applyStatus = async (patch: CardStatus) => {
    const ids = [...selected].filter(id => editableCardIds?.has(id));
    if (!ids.length || !updateCardStatus) return;
    setSavingStatus(true);
    setStatusError('');
    try {
      await updateCardStatus(ids, patch);
    } catch {
      setStatusError('Could not update the selected cards.');
    } finally {
      setSavingStatus(false);
    }
  };
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<SearchDocument[]>([]);
  const [semanticAvailable, setSemanticAvailable] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>('words');
  const [semantic, setSemantic] = useState<Awaited<ReturnType<typeof semanticSearch>>>([]);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void noteDocuments()
      .then((n) => active && setNotes(n))
      .catch(() => undefined);
    void embeddingsReady()
      .then((value) => {
        if (!active) return;
        setSemanticAvailable(value);
        if (value) setSearchMode('meaning');
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const documents = useMemo(() => [...cardDocuments(subjects), ...notes], [subjects, notes]);
  const keyword = useMemo(() => keywordSearch(documents, query), [documents, query]);
  // Meaning search waits for a pause in typing (each query is one embedding request).
  useEffect(() => {
    setSemantic([]);
    setNotice('');
    if (searchMode !== 'meaning' || query.trim().length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setNotice('Searching by meaning…');
      semanticSearch(documents, query, controller.signal).then(
        (matches) => {
          if (controller.signal.aborted) return;
          setSemantic(matches);
          setNotice(matches.length ? '' : 'Nothing close in meaning yet. Showing word matches.');
        },
        (failure: unknown) => {
          if (controller.signal.aborted) return;
          setNotice(
            failure instanceof Error && failure.name === 'AiUnavailable'
              ? `${failure.message} Showing word matches.`
              : 'Search by meaning is unavailable. Showing word matches.',
          );
        },
      );
    }, 450);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchMode, query, documents]);
  const results = semantic.length ? semantic : keyword;
  const trimmed = query.trim();
  return (
    <div className="section-stack practice practice-search">
      <PracticeHeader
        title="Search your cards and notes"
        subtitle={semanticAvailable ? 'Find a term, or search by what it means.' : 'Find a term across every card and lecture note.'}
        backHref="#/subjects"
        backLabel="Subjects"
      />
      <form className="search-bar" role="search" onSubmit={(event) => event.preventDefault()}>
        <SearchGlyph />
        <input
          type="search"
          aria-label="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={searchMode === 'meaning' ? 'Describe what you are looking for' : 'Words, topics or tags'}
          enterKeyHint="search"
        />
      </form>
      {semanticAvailable && (
        <div className="search-modes" role="group" aria-label="Search by">
          {(['words', 'meaning'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={searchMode === value}
              onClick={() => setSearchMode(value)}
            >
              {value === 'words' ? 'Words' : 'Meaning'}
            </button>
          ))}
        </div>
      )}
      {notice && (
        <p className="row-sub search-notice" role="status">
          {notice}
        </p>
      )}
      {selected.size > 0 && (
        <div className="card-status-actions">
          <span>{selected.size} selected</span>
          <Button variant="plain" disabled={savingStatus} onClick={() => void applyStatus({ suspended: true })}>Suspend</Button>
          <Button variant="plain" disabled={savingStatus} onClick={() => void applyStatus({ suspended: false })}>Unsuspend</Button>
          <select aria-label="Flag selected cards" value="" disabled={savingStatus} onChange={e => void applyStatus({ flag: Number(e.target.value) as CardFlag })}>
            <option value="" disabled>Set flag</option>
            {flagNames.map((name, value) => <option key={name} value={value}>{name}</option>)}
          </select>
          <Button variant="plain" disabled={savingStatus} onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}
      {statusError && <p role="alert">{statusError}</p>}
      {results.length > 0 && (
        <div className="search-results" aria-label="Results">
          {semantic.length > 0 && <p className="search-caption">Closest in meaning</p>}
          <div className="group">
            {results.map(({ document: d }) => (
              <div className="card-selection-row" key={d.id}>
                {d.kind === 'card' && editableCardIds?.has(d.id) && (
                  <input type="checkbox" aria-label={`Select ${d.title}`} checked={selected.has(d.id)} onChange={e => {
                    const checked = e.target.checked;
                    setSelected(previous => {
                      const next = new Set(previous);
                      if (checked) next.add(d.id); else next.delete(d.id);
                      return next;
                    });
                  }} />
                )}
                <a className="group-row practice-result" href={d.href}>
                  <span className={`result-kind result-${d.kind}`} aria-hidden="true">
                    {d.kind === 'card' ? 'Card' : 'Note'}
                  </span>
                  <span className="result-text">
                    <strong>{d.title}</strong>
                    <span className="row-sub">{d.text.slice(0, 140)}</span>
                  </span>
                  <ChevronRight size={14} className="row-chevron" />
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
      {trimmed && !results.length && !notice.startsWith('Searching') && (
        <div className="practice-empty">
          <strong>No matches for “{trimmed}”</strong>
          <p className="row-sub">
            {semanticAvailable && searchMode === 'words'
              ? 'Try Meaning to find cards that say it differently.'
              : 'Try a shorter word, or a term from the card’s front.'}
          </p>
        </div>
      )}
      <a className="practice-ask-row" href="#/practice/chat">
        <span className="practice-entry-icon">
          <ChatIcon />
        </span>
        <strong>Chat with your cards & notes</strong>
        <ChevronRight size={14} className="row-chevron" />
      </a>
    </div>
  );
}
