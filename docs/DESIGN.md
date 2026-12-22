# Flipwise design guide

## 1. Start with the study task

Today answers “What’s due?” first. Give the count and Study action the most space, then show the queue by subject and the last seven study days. Use the same queue and 04:00 day boundary as Study and Progress. When the queue is empty, link to the library with total card counts. Keep questions, answers and reading material on quiet surfaces.

The Oura and Notion references in awesome-design-md informed the spacing, single primary action and restrained use of tinted icons.

## 2. Colour

Define colours in `src/style.css`. Components use role tokens and inherit the selected theme. The default accent is blue. Each alternative in Appearance has a light and dark value, shared with the swatch picker.

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Canvas | `--bg` | #F5F7FB | #101520 |
| Group or card | `--surface` | #FFFFFF | #1A2231 |
| Inset or selected row | `--surface-subtle` | #F3F6FA | #232E40 |
| Main text | `--label` | #1A2231 | #F3F6FC |
| Supporting text | `--label-secondary` | #56647A | #B0BED2 |
| Card edge | `--edge` | #E2E7EF | #303949 |
| Action | `--accent` | #2454C6 | #A2BFFF |
| On accent | `--accent-ink` | #FFFFFF | #101520 |

Auto follows the operating system. True Black uses a black canvas with #121214 surfaces. Keep the PWA manifest and browser theme colours aligned with the canvas. Give subjects a stable hue across Today, Subjects, Notes and Progress. Pair rating and mastery colours with words or symbols.

## 3. Typography

Bundle DM Sans Variable locally with platform sans fallbacks. At the default size use 13px for metadata, 15px for supporting copy and controls, 16px for body and section labels, 20px for prominent content and 32–38px for page titles. Use the `--text-*` tokens so the reading-size setting carries through. Keep body line height around 1.45 and heading line height around 1.15. Use tabular figures for counts, intervals and timers. Use sentence case for actions and section titles.

## 4. Layout and navigation

Work in 4px increments. Start with 18px phone gutters, 12px between a section heading and its contents and 24px between sections. At 768px, move navigation to the top, increase gutters to 24px and limit the main container to 1008px including gutters. Keep active navigation visible with a tinted background, a label and `aria-current`.

Today puts recent activity beside the subject list from 768px. Settings groups preferences and library controls into columns from 860px. Study moves statistics into a 300px sidebar from 960px. Respect safe areas and reserve space for fixed navigation and ratings.

## 5. Surfaces and corners

Use `Group` with subtle inset dividers for related rows. Separate ordinary surfaces from the canvas with a 1px edge and `--surface-shadow`, a faint 2px vertical offset and 6px blur in light mode. Reserve a scrim and stronger elevation for temporary layers.

| Element | Radius |
| --- | --- |
| Inline detail | 8px · `--radius-xs` |
| Button, input, icon tile | 12px · `--radius-sm` |
| Rating | 14px · `--radius-rating` |
| Group and list | 20px · `--radius-md` |
| Review panel and flashcard | 24px · `--radius-lg` |
| Sheet | 28px · `--radius-sheet` |

Use pills for short filters and status indicators. Subtract the inset from a parent radius for nested shapes such as the segmented thumb.

## 6. Shared components

Use `PageHeader` for one page title. Place the back link and related tools in its toolbar. Group navigation rows with `NavRow`, use `SubjectTile` for subject identity and keep line icons at 1.75 units on a 24-unit grid. Let long lesson metadata move below the title on phones. Stack file inputs and wide controls beneath their labels.

Choose one filled primary button per decision, tinted secondary actions and plain links for navigation. Keep the study question in place on reveal. Label each remaining count and underline the current category. Expose rating shortcuts only in sessions that handle them.

## 7. Gradients

Use the shared `Ambient` renderer and palette in `src/gradient/gradient.css`. On Today, anchor the animated grain mesh to the review panel with frosted glass card-stack art and a warm ambient shadow. When gradients are enabled, allow a whisper-soft palette-matched top wash on non-True-Black canvases and a subtle specular sheen on the Study flashcard and Session panel so reading areas stay quiet, crisp, and high-contrast without feeling sterile. Keep navigation, tables, and lists opaque. Protect text that crosses a bright region with a scrim. Check gradients off, still and reduced as well as animated. Onboarding, completion, and immersive practice retain their full-screen backdrops.

## 8. Interaction and motion

Give standalone controls at least 44 × 44 CSS pixels. Use visible keyboard focus rings, inset when a group clips its children. Label icon-only controls. Keep the names and destinations of navigation links available at every width.

Acknowledge press in 80ms (`--press-scale: 0.97`), release with damped spring settle, and settle disclosures in 180–200ms. Sheets enter in 280ms. Lock outgoing study cards to the deck bounds (`position: absolute; inset: 0; overflow: hidden`) so ratings and swipes never stretch page height or overlap controls; carry release velocity into spring snap-backs and preserve live card offset when an interrupted swipe is caught mid-return. Prefer opacity and transform. Reserve hover effects for fine pointers. Honour reduced motion and Motion off, including gradient playback and suppressing departing card layers. Avoid repeating entrance effects on timers and count updates.

## 9. Review checklist

- Check 390 × 844 and 1280 × 800 in light and dark, plus large text with gradients off.
- Check first run, demo and imported subjects, expanded lessons, long titles, search, restore controls and the date picker.
- Reveal a card, rate it and undo using the keyboard. Check phone ratings and desktop session statistics.
- Check focus, wrapping, safe areas and reduced motion. Run `npm test` and `npm run build` after refinements.
