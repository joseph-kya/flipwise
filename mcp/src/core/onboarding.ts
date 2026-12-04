/**
 * "Onboard me": the guided first-run setup an AI client runs through the MCP connection.
 *
 * Three ways reach it, so it works in every client:
 * - server `instructions` (sent on initialize; Claude and others read them),
 * - the `onboarding_guide` read tool (every client supports tools),
 * - the `onboard` prompt (clients with prompt pickers, e.g. Claude's "+" menu).
 * `list_subjects` also points at it when the library is empty.
 */
import { z } from 'zod';
import { materializeLibrary } from './decoder.js';
import { okJson, READ_ONLY_ANNOTATIONS, toolError, type ToolCallResult, type ToolRuntimeContext } from './tools.js';
import { MAX_ADD_CARDS } from './writeTools.js';

export const ONBOARDING_TOOL = 'onboarding_guide';
export const ONBOARDING_PROMPT = 'onboard';

/** Sent to the client on initialize. Kept short: the full playbook lives in the tool result. */
export const SERVER_INSTRUCTIONS = `Flipwise is the user's spaced-repetition flashcard app (FSRS scheduling, courses = subjects, lectures = decks).
When the user says "onboard me", "set up Flipwise", "get me started", or when list_subjects shows an empty library, call ${ONBOARDING_TOOL} first and follow the playbook it returns: interview the user about their courses, then create subjects, lecture decks and cards for them.
Write tools preview by default (dry_run true); set dry_run false to save. Every change syncs to the user's devices.`;

export const OnboardingGuideInputSchema = z
  .object({
    focus: z
      .enum(['full', 'add_course', 'add_lecture'])
      .optional()
      .default('full')
      .describe('full = first-time setup; add_course / add_lecture = the user already has a library and wants more.'),
  })
  .strict();

export const ONBOARDING_TOOL_SPEC = {
  name: ONBOARDING_TOOL,
  title: 'Onboard me to Flipwise',
  description:
    'Start here when the user asks to be onboarded or set up, or when their Flipwise library is empty. Returns the current library state, whether this connection may write, and a step-by-step playbook: interview the user about their courses, then create subjects, lecture decks and good flashcards.',
  inputSchema: OnboardingGuideInputSchema,
  annotations: READ_ONLY_ANNOTATIONS,
} as const;

const PLAYBOOK = (canWrite: boolean) => [
  '## Flipwise onboarding playbook',
  '',
  'Goal: in one relaxed conversation, get the user from an empty Flipwise to every current course set up with lecture decks and good cards. Be warm and brief. One short round of questions at a time; wait for answers. Use the defaults in [brackets] when the user does not care.',
  '',
  canWrite
    ? 'This connection CAN write. Create things directly with the write tools; the user does not need to copy anything.'
    : 'This connection is READ-ONLY. Before the interview, tell the user: "To let me set Flipwise up for you, reconnect Flipwise in your connector settings and tick \'Change your flashcards\' on the consent screen." If they cannot, fall back to writing a FLIPWISE CARDS v1 block they import in the app (Add cards → Import with your AI).',
  '',
  '### Round 1: who and what',
  '1. What are you studying, and which term/semester is this? (Used as the course group label, e.g. "Winter 2026".) [default: "My courses"]',
  '2. Which courses do you want in Flipwise? Use the names you want to see in the app.',
  '3. Card language, and the language of the slides. [default: the slides\' language]',
  '',
  '### Round 2: per course',
  '4. For each course: exam date and exam type (written, multiple choice, oral, open book). [default: unknown, written]',
  '5. Which lectures have happened so far? (Number + short title is enough; you can create the decks before any material arrives.)',
  '6. How much time per day for Flipwise? Map it to new cards per day: 10 min ≈ 10 new, 20 min ≈ 20 new, 30+ min ≈ 30 new. [default: 20]',
  '',
  '### Round 3: card style (ask once)',
  '7. Style: question & answer, fill-in-the-blank, or a mix. [default: mix]',
  '8. Density per lecture: light (8–12), standard (15–25), thorough (30–45). [default: standard]',
  '',
  'Then summarise the plan in at most six lines and ask the user to confirm.',
  '',
  '### Build the skeleton (after confirmation)',
  '- create_subject for each course (name, collectionLabel = the term label).',
  '- create_deck for each lecture already held, titled `L<number> <short title>`, e.g. `L03 Mitochondria`.',
  '- update_study_settings: scope "global" with newPerDay from question 6; scope "subject" with targetDate = exam date (YYYY-MM-DD) for each course with a known date.',
  '- Tell the user what now exists (it already shows in the Flipwise app; it syncs within seconds).',
  '',
  '### Fill the decks',
  'Ask the user to send material one lecture at a time: slide PDFs, photos of notes, or pasted text. For each lecture:',
  '1. Read the whole document first. If pages are unreadable, say which; never pretend you covered them.',
  `2. Write cards and save them with add_cards (deckId, or subjectName + deckTitle), at most ${MAX_ADD_CARDS} per call. First call with dry_run true, show the user a 3-card sample and the count, then call again with dry_run false. If the user says "just do it", skip the preview.`,
  '3. Report in at most four lines: card count, slides covered, slides skipped and why, anything uncertain. Then ask for the next lecture.',
  '',
  '### Card quality rules',
  '- One fact per card, checkable in a few seconds. If the answer joins two facts with "and", split it.',
  '- Answers 1–25 words, never over 40. Formulas and single terms are ideal.',
  '- Questions stand alone: name the context ("In a perfectly competitive market, …"). Never "according to the slide".',
  '- Never give the answer away in the question. Avoid yes/no.',
  '- No trivia: skip lecturer names, logistics, slide numbers, anecdotes.',
  '- Lists: ask about each item so it is distinguishable; don\'t ask "name all seven".',
  '- Formulas: ask what it is, what a symbol means, or when it applies; add one small worked example when the exam would test it.',
  '- Base every card on the material. If the slides seem wrong, follow them and add the tag `check`.',
  '- Math uses LaTeX \\( … \\) inline and \\[ … \\] display; **bold**, `code` and "- " lists work.',
  '- Put the slide or page in `source` (e.g. "Slide 12"). Use type basic_reverse only for true two-way pairs (term ↔ definition).',
  '- Keep cards in lecture order. Never duplicate a fact across lectures.',
  '',
  '### Finish',
  'Tell the user they\'re set: open Flipwise once a day and study what Today shows. They can come back any time and say "add lecture 5 of <course>" to keep going.',
].join('\n');

export async function handleOnboardingGuide(
  rawArgs: unknown,
  ctx: ToolRuntimeContext,
  canWrite: boolean,
): Promise<ToolCallResult> {
  const parsed = OnboardingGuideInputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) return toolError(`Invalid input: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  try {
    const library = materializeLibrary(await ctx.dataSource.fetchRecords());
    const subjects = library.subjects.map((s) => ({
      subjectId: s.id,
      name: s.name,
      ...(s.collectionLabel ? { collectionLabel: s.collectionLabel } : {}),
      decks: s.decks.map((d) => ({ deckId: d.deckId, title: d.title, cardCount: d.cards.length })),
    }));
    const totalCards = library.subjects.reduce((n, s) => n + s.total, 0);
    const empty = totalCards === 0 && subjects.length === 0;
    return okJson({
      libraryEmpty: empty,
      canWrite,
      focus: parsed.data.focus,
      library: { totalSubjects: subjects.length, totalCards, subjects },
      next: empty
        ? 'Library is empty: greet the user and start Round 1 of the playbook.'
        : 'The user already has courses: confirm what exists, ask what is missing (new courses, new lectures), and skip questions already answered by the library.',
      playbook: PLAYBOOK(canWrite),
    });
  } catch (err) {
    return toolError(`Tool "${ONBOARDING_TOOL}" failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Text of the `onboard` prompt: a user message that kicks the flow off in prompt-aware clients. */
export const ONBOARD_PROMPT_TEXT = `Onboard me to Flipwise. Call ${ONBOARDING_TOOL} first, then interview me about my courses and set everything up for me.`;
