# Home (Today) vs Subjects

## Why they were blurred

Previously, the Today tab (`#/`) and the Subjects tab (`#/subjects`) rendered the same collapsible `SubjectGroup` accordion list. Today stacked a due-count card, an optional catch-up row, and a "Due today" subject accordion; Subjects rendered the same accordion plus Search and Add cards. Meanwhile, the dedicated Subject page (`#/subjects/<id>`) had no direct link from the Subjects list, leaving subject actions (Study all, Quick quiz, Test me, Ask, Study options) split awkwardly across hidden routes and an inline accordion.

Duplicating the library on Today hurt both tabs:

- **Today** stopped feeling like a single clear entry point into studying. Seeing a list of courses and lessons invites browsing and postponing instead of starting the queue.
- **Subjects** felt redundant because users had already scrolled past the same rows one tab over.

## The separation of jobs

| Surface | Job | What belongs here | What stays out |
| --- | --- | --- | --- |
| **Today (`#/`)** | *What should I do right now?* | Full-bleed gradient canvas, today's date, due count with a concise new/review breakdown, glanceable streak pill, one primary **Study** button (`#/study/global/all`), and a quiet **Catch up** link only when the backlog exceeds the threshold. | Course lists, lesson rows, search, import controls, study settings, quiz tiles. |
| **Subjects (`#/subjects`)** | *Browse and manage the library* | All courses with card counts, Search, Add cards, quick lesson expansion, and direct navigation into each Subject page (`#/subjects/<id>`). | Global due hero and global streak chrome. |
| **Subject page (`#/subjects/<id>`)** | *Act on one specific course* | Subject hero with queue count and **Study all**, **Study options** sheet, a dedicated **Practice** section (**Quick quiz**, **Test me**, **Ask**), and the full **Lessons** list with per-lesson options. | Global queue actions. |

## Visual consequence

Removing the duplicate list from Today lets the screen become a calm, single-screen action canvas at both 390px and 1280px. With gradients enabled, the shared `<Ambient>` mesh fills the viewport edge-to-edge behind translucent navigation chrome, keeping the due count and primary **Study** action unmistakable. When gradients are off, the same hierarchy falls back cleanly to the active light, dark, or True Black theme.
