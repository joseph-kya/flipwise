import { describe, it, expect } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { effectiveReviewAt, previewRatings, sessionCounts, sessionOutcome, nextAvailableAt, ratingEvent, queueCounts, engine, schedule, replay, queue, studyDay, reviewDueDay, isDueState, intervalLabel, STUDY_CONFIG } from './scheduler';
import type { ReviewEvent } from './reviewLog';
const at=new Date(2026,10,23,12);
const event=(cardId: string, rating: ReviewEvent['rating'], time=at): ReviewEvent=>({id:cardId+ +time,cardId,subjectId:'physics-1',lessonId:'a',rating,at:time.toISOString(),durationMs:1000,isNew:true,fuzz:false});
describe('scheduler',()=>{
 it('advances 1m then 10m then graduates',()=>{
  const a=schedule(undefined,'again',at,.9,false); expect(+a.due- +at).toBe(60000);
  const b=schedule(a,'good',a.due,.9,false); expect(+b.due- +a.due).toBe(600000);
  expect(schedule(b,'good',b.due,.9,false).state).toBe(State.Review);
 });
 it('grows consecutive Good review intervals and relearns lapses',()=>{
  let c=schedule(undefined,'easy',at,.9,false);
  for(let i=0;i<4;i++){const next=schedule(c,'good',c.due,.9,false);expect(next.scheduled_days).toBeGreaterThan(c.scheduled_days);c=next;}
  const lapse=schedule(c,'again',c.due,.9,false);expect(lapse.state).toBe(State.Relearning);expect(lapse.lapses).toBe(c.lapses+1);
 });
 it.each(['again','hard','good','easy'] as const)('matches direct reference for %s',rating=>{
  const grade={again:1,hard:2,good:3,easy:4} as const;
  expect(schedule(undefined,rating,at,.9,false)).toEqual(engine(.9,false).next(createEmptyCard(at),at,grade[rating]).card);
 });
 it('replays exactly including fuzz and historical retention',()=>{
  const a={...event('x','easy'),fuzz:true,retention:.95};const first=schedule(undefined,a.rating,at,.95,true);
  const b={...event('x','good',first.due),fuzz:true,retention:.85};
  expect(replay([a,b]).get('x')).toEqual(schedule(first,'good',first.due,.85,true));
 });
  const cards=Object.keys(STUDY_CONFIG.courseNew).flatMap(subjectId=>Array.from({length:60},(_,queuePosition)=>({subjectId,lessonId:'a',cardId:subjectId+queuePosition,queuePosition})));
  it('respects all course caps and global cap',()=>{const q=queue(cards,[],at);expect(q).toHaveLength(40);for(const [id,cap] of Object.entries(STUDY_CONFIG.courseNew)) expect(q.filter(c=>c.subjectId===id)).toHaveLength(cap);});
  it('respects custom global, course and lecture new and review caps',()=>{
   const limits = {
    globalNew: 16,
    globalReviews: 4,
    course: (id: string) => id === 'physics-1' ? { newPerDay: 6, reviewsPerDay: 3 } : { newPerDay: 5, reviewsPerDay: 5 },
    lecture: (s: string, l: string) => s === 'physics-1' && l === 'a' ? { newPerDay: 4, reviewsPerDay: 2 } : undefined,
   };
   const q = queue(cards, [], at, limits);
   expect(q).toHaveLength(16);
   expect(q.filter(c => c.subjectId === 'physics-1')).toHaveLength(4);
   // Review caps at lecture, course and global levels
   const past = new Date(+at - 86400000 * 15);
   const physicsCards = cards.filter(c => c.subjectId === 'physics-1').slice(0, 8);
   const revEvents = physicsCards.map(c => ({ ...event(c.cardId, 'easy', past), subjectId: c.subjectId, lessonId: c.lessonId }));
   const rq = queue(physicsCards, revEvents, at, limits);
   expect(rq).toHaveLength(2); // physics-1/a lecture review cap = 2
  });
 it('counts first introductions only and resets at local 4am',()=>{
  const before=new Date(2026,10,23,3,59),after=new Date(2026,10,23,4);
  const events=cards.filter(c=>c.subjectId==='physics-1').slice(0,18).map(c=>event(c.cardId,'easy',before));
  expect(queue(cards.filter(c=>c.subjectId==='physics-1'),events,before)).toHaveLength(0);
  expect(queue(cards.filter(c=>c.subjectId==='physics-1'),events,after)).toHaveLength(18);
  expect(studyDay(before)).not.toBe(studyDay(after));
 });
 it('orders learning then due reviews then positions with stable ties',()=>{
  const cs=['new2','review','learn','new1'].map((cardId,i)=>({cardId,subjectId:'analysis-1',lessonId:'a',queuePosition:4-i}));
  const past=new Date(+at-86400000*10);
  expect(queue(cs,[event('review','easy',past),event('learn','again',past)],at).map(c=>c.cardId)).toEqual(['learn','review','new1','new2']);
 });
});
it('matches the direct reference on a mature card for all four grades',()=>{
 const c=schedule(undefined,'easy',at,.9,false);
 for (const [rating,grade] of Object.entries({again:1,hard:2,good:3,easy:4} as const)) {
  expect(schedule(c,rating as ReviewEvent['rating'],c.due,.9,false)).toEqual(engine(.9,false).next(c,c.due,grade).card);
 }
});
it('counts repeated ratings as one new introduction',()=>{
 const cs=Array.from({length:30},(_,i)=>({cardId:String(i),subjectId:'physics-1',lessonId:'a',queuePosition:i}));
 const first=event('0','again');const second={...event('0','good'),isNew:false};
 expect(queue(cs,[first,second],at).filter(c=>c.cardId!=='0')).toHaveLength(17);
});

it('rates copied queue cards from a fresh session and resumes after three ratings',()=>{
 const catalog=Array.from({length:8},(_,i)=>({cardId:`physics-1/lecture-1/${i}`,subjectId:'physics-1',lessonId:'lecture-1',queuePosition:i}));
 let log: ReviewEvent[]=[];
 expect(queueCounts(queue(catalog,log,at),log)).toEqual({total:8,new:8,review:0,learning:0});
 for(let i=0;i<3;i++) {
  const card={...queue(catalog,log,at)[0]};
  const e=ratingEvent(card,'good',log,at,1000,.9,String(i));
  expect(e.lessonId).toBe('lecture-1');expect(e.cardId).toBe(catalog[i].cardId);
  log=[...log,e];
 }
 const reloaded=JSON.parse(JSON.stringify(log));
 expect(reloaded).toHaveLength(3);
 expect(queue(catalog,reloaded,at)[0].cardId).toBe(catalog[3].cardId);
 expect(queueCounts(queue(catalog,reloaded,at),reloaded).new).toBe(5);
});

it('does not celebrate a fresh empty queue and gives the next learning time',()=>{
 expect(sessionOutcome(true,0,0)).toBe('caught-up');
 expect(sessionOutcome(true,0,1)).toBe('complete');
 expect(sessionOutcome(true,1,1)).toBe('studying');
 const first=event('x','again');const cards=[{cardId:'x',subjectId:'physics-1',lessonId:'a',queuePosition:0}];
 expect(nextAvailableAt(cards,[first],at)).toEqual(new Date(+at+60000));
});
it('offers new cards again at the next local rollover when caps are exhausted',()=>{
 const late=new Date(2026,10,23,23,30);
 expect(nextAvailableAt([{cardId:'fresh',subjectId:'physics-1',lessonId:'a',queuePosition:0}],[],late)).toEqual(new Date(2026,10,24,4));
});

describe('messy history & negative delta_t resilience', () => {
  it('schedule clamps timestamps earlier than last_review instead of throwing Invalid delta_t', () => {
    const t0 = new Date('2026-12-03T02:15:00Z');
    const learning = schedule(undefined, 'again', t0, 0.9, false);
    const yesterdayNoon = new Date('2026-12-02T12:00:00Z');
    const tenDaysEarlier = new Date('2026-11-23T12:00:00Z');

    const a = schedule(learning, 'good', yesterdayNoon, 0.9, false);
    expect(Number.isFinite(+a.due)).toBe(true);
    expect(+a.last_review!).toBe(+t0);

    const b = schedule(learning, 'good', tenDaysEarlier, 0.9, false);
    expect(Number.isFinite(+b.due)).toBe(true);
    expect(+b.last_review!).toBe(+t0);

    // Also works on a Review-state card with negative delta_t
    const rev = schedule(undefined, 'easy', t0, 0.9, false);
    const revNext = schedule(rev, 'good', tenDaysEarlier, 0.9, false);
    expect(revNext.state).toBe(State.Review);
    expect(Number.isFinite(+revNext.due)).toBe(true);
  });

  it('replay handles out-of-order, same-ms duplicates, future clock skew, and invalid dates without mutating input', () => {
    const t1 = new Date('2026-11-20T10:00:00Z');
    const t2 = new Date('2026-11-25T10:00:00Z');
    const t3 = new Date('2026-12-01T10:00:00Z');
    const tFuture = new Date('2026-12-10T15:00:00Z');

    const messy: ReviewEvent[] = [
      // Out of order (t3 before t1)
      { ...event('c-ooo', 'good', t3), id: 'ooo-late' },
      { ...event('c-ooo', 'easy', t1), id: 'ooo-early' },
      { ...event('c-ooo', 'good', t2), id: 'ooo-mid' },
      // Same-ms duplicate events
      { ...event('c-dup', 'good', t2), id: 'dup-1' },
      { ...event('c-dup', 'good', t2), id: 'dup-2' },
      // Future clock skew before past event
      { ...event('c-skew', 'easy', tFuture), id: 'skew-future' },
      { ...event('c-skew', 'good', t1), id: 'skew-past' },
      // Invalid timestamp mixed in
      { ...event('c-bad', 'good', t1), id: 'bad-ts', at: 'not-a-date' },
    ];
    const snapshot = messy.map((e) => ({ ...e }));

    const states = replay(messy);
    // Input array was not mutated or reordered
    expect(messy).toEqual(snapshot);

    // Out-of-order card matches chronologically sorted replay
    const sortedExpected = replay([messy[1], messy[2], messy[0]]).get('c-ooo');
    expect(states.get('c-ooo')).toEqual(sortedExpected);
    expect(states.get('c-dup')?.reps).toBe(2);
    expect(states.get('c-skew')?.reps).toBe(2);
    expect(states.has('c-bad')).toBe(false);
  });

  it('queue handles messy out-of-order and future logs without throwing', () => {
    const cards = [
      { cardId: 'c-ooo', subjectId: 'physics-1', lessonId: 'a', queuePosition: 0 },
      { cardId: 'c-dup', subjectId: 'physics-1', lessonId: 'a', queuePosition: 1 },
      { cardId: 'c-fresh', subjectId: 'physics-1', lessonId: 'a', queuePosition: 2 },
    ];
    const tEarly = new Date('2026-11-20T10:00:00Z');
    const tLate = new Date('2026-12-01T10:00:00Z');
    const tFuture = new Date('2026-12-05T10:00:00Z');
    const messy: ReviewEvent[] = [
      { ...event('c-ooo', 'good', tLate), id: 'q-late' },
      { ...event('c-ooo', 'again', tEarly), id: 'q-early' },
      { ...event('c-dup', 'again', tFuture), id: 'q-dup-1' },
      { ...event('c-dup', 'good', tFuture), id: 'q-dup-2' },
    ];
    const q = queue(cards, messy, new Date('2026-12-03T03:40:00Z'));
    expect(q.length).toBeGreaterThan(0);
    expect(q.some((c) => c.cardId === 'c-fresh')).toBe(true);
  });
});

describe('Anki session parity', () => {
 const card = (cardId: string, extra: { guid?: string; queuePosition?: number } = {}) => ({ cardId, subjectId: 'physics-1', lessonId: 'a', queuePosition: 0, ...extra });
 const ev = (cardId: string, rating: ReviewEvent['rating'], time: Date): ReviewEvent => ({ id: cardId + +time, cardId, subjectId: 'physics-1', lessonId: 'a', rating, at: time.toISOString(), durationMs: 1000, isNew: true, fuzz: false });

 it('brings the last card back via the 20m learn-ahead after Again instead of ending', () => {
  const log = [ev('x', 'again', at)];
  expect(queue([card('x')], log, at).map(c => c.cardId)).toEqual(['x']);
  expect(sessionOutcome(true, 1, 1)).toBe('studying');
 });
 it('only learns ahead when nothing else is left', () => {
  const log = [ev('x', 'again', at)];
  expect(queue([card('x'), card('y', { queuePosition: 1 })], log, at).map(c => c.cardId)).toEqual(['y']);
 });
 it('waits (never completes) for learning cards beyond the learn-ahead window today', () => {
  const answered = new Date(+at + 30 * 60_000); // Good → due 10 min after the answer
  const log = [ev('x', 'good', answered)];
  const early = new Date(+at + 15 * 60_000);  // due in 25 min: beyond 20m
  expect(queue([card('x')], log, early)).toEqual([]);
  const next = nextAvailableAt([card('x')], log, early)!;
  expect(+next).toBe(+answered + 10 * 60_000);
  expect(studyDay(next)).toBe(studyDay(early));
  expect(sessionOutcome(true, 0, 3, true)).toBe('waiting');
  expect(queue([card('x')], log, new Date(+early + 6 * 60_000)).map(c => c.cardId)).toEqual(['x']); // now within 20m
 });
 it('completes only when nothing remains today', () => {
  expect(sessionOutcome(true, 0, 3, false)).toBe('complete');
  expect(sessionOutcome(true, 0, 0, false)).toBe('caught-up');
 });

 it('buries new and review siblings of a note answered today, and brings them back after 4 AM', () => {
  const fwd = card('fwd', { guid: 'n1' }), rev = card('rev', { guid: 'n1', queuePosition: 1 }), other = card('o', { queuePosition: 2 });
  const log = [ev('fwd', 'good', at)];
  expect(queue([fwd, rev, other], log, at).map(c => c.cardId)).toEqual(['o']);
  // Next study day (after the 4 AM rollover) the sibling is back.
  expect(queue([fwd, rev, other], log, new Date(2026, 10, 24, 4, 0)).map(c => c.cardId)).toContain('rev');
  expect(queue([fwd, rev, other], log, new Date(2026, 10, 24, 3, 59)).map(c => c.cardId)).not.toContain('rev');
  // Review-state siblings are buried too.
  const past = new Date(2026, 9, 1, 12);
  const reviewLog = [ev('fwd', 'easy', past), ev('rev', 'easy', past), ev('fwd', 'good', at)];
  expect(queue([fwd, rev], reviewLog, at).map(c => c.cardId)).not.toContain('rev');
  // Undo (removing the answer) unburies.
  expect(queue([fwd, rev], [], at).map(c => c.cardId)).toEqual(['fwd', 'rev']);
 });
 it('does not bury learning siblings, nor cards without a note id', () => {
  const fwd = card('fwd', { guid: 'n1' }), rev = card('rev', { guid: 'n1', queuePosition: 1 });
  const log = [ev('rev', 'again', new Date(+at - 5 * 60_000)), ev('fwd', 'good', at)];
  expect(queue([fwd, rev], log, at).map(c => c.cardId)).toContain('rev');
  expect(queue([card('a'), card('b', { queuePosition: 1 })], [ev('a', 'good', at)], at).map(c => c.cardId)).toContain('b');
 });

 it('saves exactly the interval the button previewed for the same presentation timestamp (with fuzz)', () => {
  const past = new Date(2026, 6, 1, 12);
  const history: ReviewEvent[] = [{ ...ev('z', 'easy', past), fuzz: true }];
  const state = replay(history).get('z')!;
  const shownAt = new Date(+state.due + 123_456);
  const preview = previewRatings(state, shownAt, .9);
  for (const r of ['again', 'hard', 'good', 'easy'] as const) {
   const saved = ratingEvent(card('z'), r, history, shownAt, 4000, .9, 'id-' + r);
   const replayed = replay([...history, saved]).get('z')!;
   expect(intervalLabel(replayed, new Date(saved.at))).toBe(preview.labels[r]);
   expect(+replayed.due).toBe(+preview.cards[r].due);
  }
 });
 it('clamps at to last_review in both previewRatings and ratingEvent so clock skew never scrambles replay', () => {
  const futureReview = new Date(2026, 10, 24, 12, 5, 0);
  const history: ReviewEvent[] = [{ ...ev('z', 'again', futureReview), fuzz: true }];
  const states = replay(history);
  const state = states.get('z')!;
  const behindClock = new Date(2026, 10, 24, 12, 0, 0);
  expect(+effectiveReviewAt(state, behindClock)).toBe(+futureReview);

  const preview = previewRatings(state, behindClock, .9);
  expect(+preview.at).toBe(+futureReview);
  // Works both with precomputedStates and without it.
  for (const passStates of [states, undefined]) {
   const saved = ratingEvent(card('z'), 'good', history, behindClock, 2000, .9, 'skew', passStates);
   expect(Date.parse(saved.at)).toBe(+futureReview);
   const replayed = replay([...history, saved]).get('z')!;
   expect(replayed.reps).toBe(2);
   expect(intervalLabel(replayed, new Date(saved.at))).toBe(preview.labels.good);
   expect(+replayed.due).toBe(+preview.cards.good.due);
  }
 });
 it('formats long intervals as mo/y like Anki', () => {
  const due = (days: number) => ({ ...createEmptyCard(at), due: new Date(+at + days * 86_400_000) });
  expect(intervalLabel(due(12), at)).toBe('12d');
  expect(intervalLabel(due(45), at)).toBe('1.5mo');
  expect(intervalLabel(due(90), at)).toBe('3mo');
  expect(intervalLabel(due(450), at)).toBe('1.2y');
 });

 describe('sessionCounts (Anki live new + learning + review)', () => {
  const counts = (scope: ReturnType<typeof card>[], log: ReviewEvent[], when: Date) => sessionCounts(queue(scope, log, when), scope, replay(log), when);
  const past = new Date(2026, 9, 1, 12);
  // a, b new; r a review card due today; f a review card not yet due (waits, uncounted).
  const scope = [card('a'), card('b', { queuePosition: 1 }), card('r'), card('f')];
  const history = [ev('r', 'easy', past), ev('f', 'easy', new Date(+at - 60_000))];
  it('starts with every bucket and the shown card current', () => {
   expect(counts(scope, history, at)).toEqual({ new: 2, learning: 0, review: 1, current: 'review' });
  });
  it('Good on a new card: new goes down, the card waits in learning (10m step is inside learn-ahead)', () => {
   expect(counts(scope, [...history, ev('a', 'good', at)], at)).toEqual({ new: 1, learning: 1, review: 1, current: 'review' });
   // Easy graduates it: it leaves the session entirely.
   expect(counts(scope, [...history, ev('a', 'easy', at)], at)).toEqual({ new: 1, learning: 0, review: 1, current: 'review' });
  });
  it('Again on the last new card: new goes to 0, learning goes up and is current (learn-ahead)', () => {
   const log = [...history, ev('r', 'good', at), ev('a', 'good', at), ev('b', 'again', new Date(+at + 1000))];
   const c = counts(scope, log, new Date(+at + 2000));
   expect(c.new).toBe(0); expect(c.review).toBe(0); expect(c.learning).toBe(2);
   expect(c.current).toBe('learning');
  });
  it('Hard on a learning card keeps it in learning', () => {
   const t1 = new Date(+at + 60_000);
   const log = [ev('x', 'again', at), ev('x', 'hard', t1)];
   expect(counts([card('x')], log, t1)).toEqual({ new: 0, learning: 1, review: 0, current: 'learning' });
  });
  it('excludes buried siblings immediately after the first sibling is answered', () => {
   const fwd = card('fwd', { guid: 'n1' }), rev = card('rev', { guid: 'n1', queuePosition: 1 }), o = card('o', { queuePosition: 2 });
   expect(counts([fwd, rev, o], [], at)).toMatchObject({ new: 3 });
   expect(counts([fwd, rev, o], [ev('fwd', 'good', at)], at)).toEqual({ new: 1, learning: 1, review: 0, current: 'new' });
  });
  it('does not count a learning card due beyond the 20m learn-ahead window', () => {
   const log = [ev('x', 'good', new Date(+at + 30 * 60_000))]; // due at +40m
   expect(counts([card('x'), card('y')], log, new Date(+at + 15 * 60_000))).toEqual({ new: 1, learning: 0, review: 0, current: 'new' });
  });
 });

 it('nextAvailableAt gives today 4 AM between midnight and 3:59', () => {
  const night = new Date(2026, 10, 24, 1, 30);
  expect(nextAvailableAt([card('fresh')], [], night)).toEqual(new Date(2026, 10, 24, 4));
  expect(nextAvailableAt([card('fresh')], [], new Date(2026, 10, 24, 4, 30))).toEqual(new Date(2026, 10, 25, 4));
 });

 it('replays old review logs (no guid, legacy fields) identically', () => {
  const legacy = [
   { id: '1', cardId: 'old', subjectId: 's', lessonId: 'l', rating: 'good', at: '2025-01-10T09:00:00.000Z', durationMs: 240000, isNew: true },
   { id: '2', cardId: 'old', subjectId: 's', lessonId: 'l', rating: 'good', at: '2025-01-10T09:12:00.000Z', durationMs: 5000, isNew: false },
   { id: '3', cardId: 'old', subjectId: 's', lessonId: 'l', rating: 'hard', at: '2025-01-14T09:00:00.000Z', durationMs: 7000, isNew: false, retention: .85, fuzz: true },
   { id: '4', cardId: 'old', subjectId: 's', lessonId: 'l', rating: 'again', at: '2025-02-20T09:00:00.000Z', durationMs: 9000, isNew: false },
  ] as ReviewEvent[];
  const c = replay(legacy).get('old')!;
  expect({ due: c.due.toISOString(), state: c.state, reps: c.reps, lapses: c.lapses, s: +c.stability.toFixed(4), d: +c.difficulty.toFixed(4) }).toMatchInlineSnapshot(`
    {
      "d": 8.259,
      "due": "2025-02-20T09:10:00.000Z",
      "lapses": 1,
      "reps": 4,
      "s": 1.7129,
      "state": 3,
    }
  `);
  // Stored durations are never rewritten by the 60 s cap: it applies only to new answers.
  expect(legacy[0].durationMs).toBe(240000);
 });

 it('keeps Review due days aligned to last_review study day + scheduled_days across DST shifts', () => {
  // Simulates Autumn DST fallback: answered at 04:30 local (study day Oct 26), +8*24h UTC lands at 03:30 local on Nov 3.
  const autumnReview = new Date(2024, 9, 26, 4, 30, 0);
  const autumnCard = {
   ...createEmptyCard(autumnReview),
   state: State.Review,
   last_review: autumnReview,
   scheduled_days: 8,
   due: new Date(2024, 10, 3, 3, 30, 0),
  };
  expect(reviewDueDay(autumnCard)).toBe('2024-11-03');
  expect(isDueState(autumnCard, new Date(2024, 10, 2, 12, 0, 0))).toBe(false);
  expect(isDueState(autumnCard, new Date(2024, 10, 3, 4, 0, 0))).toBe(true);

  // Simulates Spring DST forward jump: answered at 03:30 local (study day Mar 28), +8*24h UTC lands at 04:30 local on Apr 6.
  const springReview = new Date(2025, 2, 29, 3, 30, 0);
  const springCard = {
   ...createEmptyCard(springReview),
   state: State.Review,
   last_review: springReview,
   scheduled_days: 8,
   due: new Date(2025, 3, 6, 4, 30, 0),
  };
  expect(reviewDueDay(springCard)).toBe('2025-04-05');
  expect(isDueState(springCard, new Date(2025, 3, 5, 4, 0, 0))).toBe(true);
 });
});
