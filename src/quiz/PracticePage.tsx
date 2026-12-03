import { AiTestRound } from './AiTestRound';
import { useAiReady } from './useAiReady';
import { makeAiQuiz } from './aiQuiz';
import { RatingButtons } from '../study/RatingButtons';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Subject } from '../demoSubjects';
import { stableCardId } from '../anki/types';
import { CardContent } from '../anki/content';
import { Button, Group, PageHeader } from '../ui';
import { makeQuestion, gradeQuestion } from './local';
import { keywordSearch, type SearchDocument } from '../search/keyword';
import { cardDocuments, noteDocuments, plainText } from '../search/documents';
import type { Rating, ReviewEvent } from '../reviewLog';
import { ratingEvent } from '../scheduler';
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
}
export function PracticePage({
  subjects,
  mode,
  subjectId,
  lectureId,
  log,
  retention,
  onAppend,
  media = {},
}: PracticeProps) {
  const [index, setIndex] = useState(0),
    [selected, setSelected] = useState<number | null>(null),
    [answer, setAnswer] = useState(''),
    [revealed, setRevealed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState('');
  const [notes, setNotes] = useState<SearchDocument[]>([]);
  const pending = useRef(false),
    started = useRef(Date.now());
  useEffect(() => {
    let active = true;
    if (mode === 'search')
      void noteDocuments()
        .then((n) => {
          if (active) setNotes(n);
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mode]);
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
          : (!subjectId || c.subjectId === subjectId) &&
            (!lectureId || lectureId === 'all' || c.lessonId === lectureId),
      ),
    [cards, mode, subjectId, lectureId],
  );
  const ready = useAiReady();
  const [aiTest, setAiTest] = useState(false);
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
  const startAiQuiz = async () => {
    setLoadingQuiz(true);
    setError('');
    try {
      const generated = await makeAiQuiz(deck);
      if (!generated.length) throw new Error();
      setAiQuestions(generated);
      setIndex(0);
      setSelected(null);
    } catch (failure) {
      setAiQuestions([]);
      setIndex(0);
      setSelected(null);
      setError(
        failure instanceof Error && failure.name === 'AiUnavailable'
          ? failure.message
          : 'AI quiz unavailable. You can practise with your cards below.',
      );
    } finally {
      setLoadingQuiz(false);
    }
  };
  const next = () => {
    setIndex((i) => i + 1);
    setSelected(null);
    setAnswer('');
    setRevealed(false);
    started.current = Date.now();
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
  const results = useMemo(
    () =>
      mode === 'search'
        ? keywordSearch([...cardDocuments(subjects), ...notes], query)
        : [],
    [mode, subjects, notes, query],
  );
  if (mode === 'search')
    return (
      <div className="section-stack practice">
        <PageHeader
          title="Search your cards and notes"
          backHref="#/subjects"
          backLabel="Subjects"
        />
        <Button variant="secondary" href="#/practice/chat">Chat with your cards</Button>
        <label>
          Search
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Words, topics or tags"
          />
        </label>
        <Group>
          {results.map(({ document: d }) => (
            <a className="group-row" href={d.href} key={d.id}>
              <span>
                <strong>{d.title}</strong>
                <span className="row-sub">
                  {d.kind} · {d.text.slice(0, 140)}
                </span>
              </span>
            </a>
          ))}
        </Group>
        {query.trim() && !results.length && (
          <p>No matches. Try another word.</p>
        )}
      </div>
    );
  return (
    <div className="section-stack practice">
      <PageHeader
        title={
          mode === 'quiz'
            ? 'Quick quiz'
            : mode === 'card'
              ? 'Your card'
              : 'Test me'
        }
        backHref={
          mode === 'card'
            ? '#/practice/search'
            : subjectId
              ? `#/subjects/${encodeURIComponent(subjectId)}`
              : '#/subjects'
        }
        backLabel={mode === 'card' ? 'Search' : 'Subjects'}
      />
      <p>
        {mode === 'quiz'
          ? 'A quick check from your own cards. Quiz answers do not change your study schedule.'
          : 'Write your answer, reveal the card, then choose your rating. Ratings update your normal study schedule.'}
      </p>
      {mode === 'test' && ready && !aiTest && deck.length > 0 && (
        <Button variant="secondary" onClick={() => setAiTest(true)}>
          Start AI feedback round
        </Button>
      )}
      {mode === 'quiz' && ready && deck.length > 0 && (
        <Button
          variant="secondary"
          disabled={loadingQuiz}
          onClick={() => void startAiQuiz()}
        >
          {loadingQuiz ? 'Writing quiz…' : 'Generate AI quiz'}
        </Button>
      )}
      {!ready && mode !== 'card' && (
        <p className="row-sub">
          {mode === 'quiz'
            ? 'Try AI-written questions with the optional power-up.'
            : 'Get AI feedback with the optional power-up.'}{' '}
          <a href="#/settings/ai">Set it up</a>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {subjectId && mode !== 'card' && (
        <label>
          Lecture
          <select
            value={lectureId ?? 'all'}
            onChange={(event) => {
              location.hash = `/practice/${mode}/${encodeURIComponent(subjectId)}/${encodeURIComponent(event.target.value)}`;
            }}
          >
            <option value="all">All lectures</option>
            {subjects
              .find((subject) => subject.id === subjectId)
              ?.lectures.map((lecture) => (
                <option key={lecture.id} value={lecture.id}>
                  {lecture.title}
                </option>
              ))}
          </select>
        </label>
      )}
      {aiTest ? (
        <AiTestRound
          deck={deck}
          media={media}
          onRate={saveRating}
          onExit={() => setAiTest(false)}
        />
      ) : card ? (
        <>
          <p className="row-sub">
            {index + 1} / {mode === 'quiz' ? questions.length : deck.length}
          </p>
          <Group>
            <div className="practice-content">
              {question &&
              'stem' in question &&
              typeof question.stem === 'string' &&
              mode === 'quiz' ? (
                question.stem
              ) : (
                <CardContent card={card} side="front" media={media} />
              )}
            </div>
          </Group>
          {mode === 'quiz' && question ? (
            <>
              <div className="practice-options">
                {question.options.map((option, i) => (
                  <Button
                    key={i}
                    variant="secondary"
                    aria-pressed={selected === i}
                    className={
                      selected !== null && i === question.correctIndex
                        ? 'practice-correct'
                        : undefined
                    }
                    disabled={selected !== null}
                    onClick={() => setSelected(i)}
                  >
                    <span>
                      <b>{String.fromCharCode(65 + i)}.</b> {plainText(option)}
                    </span>
                  </Button>
                ))}
              </div>
              {selected !== null && (
                <Group>
                  <div className="practice-content" role="status">
                    <h2>
                      {gradeQuestion(question, selected)
                        ? 'Correct'
                        : 'Not quite'}
                    </h2>
                    <CardContent card={card} side="back" media={media} />
                    {!gradeQuestion(question, selected) && (
                      <Button
                        variant="secondary"
                        href={`#/practice/card/${encodeURIComponent((card as (typeof deck)[number]).cardId)}`}
                      >
                        Study this card
                      </Button>
                    )}
                    <Button variant="primary" onClick={next}>
                      Next question
                    </Button>
                  </div>
                </Group>
              )}
            </>
          ) : (
            <>
              <label>
                Your answer
                <textarea
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Explain it in your own words"
                  disabled={revealed}
                />
              </label>
              {!revealed ? (
                <Button variant="primary" onClick={() => setRevealed(true)}>
                  Reveal answer
                </Button>
              ) : (
                <>
                  <Group>
                    <div className="practice-content">
                      <CardContent card={card} side="back" media={media} />
                    </div>
                  </Group>
                  <RatingButtons rate={rate} saving={busy} />
                </>
              )}
            </>
          )}
        </>
      ) : (
        <Group>
          <div className="practice-content">
            <h2>{index ? 'Round complete' : 'No questions yet'}</h2>
            <p>
              {index
                ? mode === 'quiz'
                  ? 'You reached the end of the quiz.'
                  : 'Your ratings are saved.'
                : mode === 'quiz'
                  ? 'This deck needs at least two distinct answers. Try Test me instead.'
                  : 'Choose a lecture with cards to practise.'}
            </p>
            <Button variant="secondary" href="#/subjects">
              Back to subjects
            </Button>
          </div>
        </Group>
      )}
    </div>
  );
}
