#!/usr/bin/env node
/**
 * Text contrast over the animated gradient, across the whole loop.
 * Mirrors the fragment shader in src/gradient/meshRenderer.ts (keep them in step) and checks
 * white text at 80% opacity (the secondary labels; pure white is higher) over the text zone of
 * each place that puts text on a full-intensity gradient. Fails below WCAG AA 4.5:1.
 *
 *   node scripts/gradient-contrast.cjs            # every palette
 *   node scripts/gradient-contrast.cjs moss gold  # just these
 *   node scripts/gradient-contrast.cjs ocean --surface "Home backdrop" --surface "Practice backdrop"
 */
const PAL = {
  ocean: ['#0a0f2e', '#1a2bd6', '#3fd8e8', '#dcdcdc', '#070b24'],
  dusk: ['#1a1a2a', '#3b3a9e', '#5a5ad8', '#d6b0e0', '#141420'],
  ember: ['#2a0710', '#8e0c2c', '#c8143c', '#f5a040', '#3d0814'],
  moss: ['#07130d', '#194a30', '#4a9256', '#c8da98', '#06110b'],
  twilight: ['#0c1424', '#2c4a7a', '#c86a6a', '#f2c9a8', '#0a1020'],
  glacier: ['#05111a', '#12405a', '#62b2b4', '#c8dde0', '#05101a'],
  rose: ['#210a17', '#7a2350', '#d0587e', '#f6d2d6', '#1a0712'],
  gold: ['#1a1005', '#5a390d', '#c08a28', '#e6ca84', '#140d04'],
  ink: ['#07080c', '#262a34', '#56607a', '#c4c9d2', '#050608'],
};
/* Palette ids must match src/settings.ts GRADIENT_PALETTES and src/gradient/gradient.css. */
const SCRIM = 0.7;
const SCRIM_PX = 300;
// [label, css width, css height, text box as fractions of the surface: x0, x1, y0, y1 (y from top), optional scrimPx, optional scrim, optional dom, optional full (variant="full"), optional 'exempt' (reported as EXMT, never fails)]
const SURFACES = [
  ['Today hero 390', 358, 148, 0.05, 0.62, 0.15, 0.85],
  ['Today hero 1280', 712, 116, 0.02, 0.21, 0.15, 0.85],
  // Full-page Home (Today), default vivid look (src/main.tsx): the onboarding field as is (scrim 0).
  // EXEMPT (reported, never fails): by design the mesh is never dimmed or desaturated here;
  // readability comes from CSS on the type only (a local deep veil under the date/count/Study
  // cluster, ~0.45 at its core, modelled via dom; text shadows; the white Study pill). Do not
  // "fix" these rows by raising the shader scrim.
  ['Home backdrop 390', 390, 844, 0.12, 0.88, 0.25, 0.7, 0, 0, 0.45, false, 'exempt'],
  ['Home backdrop 1280', 1280, 800, 0.36, 0.64, 0.25, 0.7, 0, 0, 0.45, false, 'exempt'],
  // Home with Reduced gradient on: centred white text over the even field, scrim 0.75 + 0.34 radial veil.
  ['Home reduced 390', 390, 844, 0.08, 0.92, 0.2, 0.85, 4000, 0.75, 0.34, true],
  ['Home reduced 1280', 1280, 800, 0.25, 0.75, 0.2, 0.85, 4000, 0.75, 0.34, true],
  // Practice / chat / power-up heroes (src/quiz/practice.css): text kept in the left 82%; their
  // extra 24% shade is left out here, so this checks the stricter, brighter case.
  ['Practice headers 390', 358, 136, 0.045, 0.82, 0.12, 0.9, 900, 0.9],
  ['Practice headers 1280', 760, 124, 0.025, 0.82, 0.12, 0.9, 900, 0.9],
  // Full-page practice gradient, default vivid look (src/quiz/PracticeBackdrop.tsx). EXEMPT like
  // Home backdrop: the onboarding field (scrim 0); white page text relies on text shadows plus
  // onboarding's top/bottom edge veils (dom 0.3 is a conservative mid-page average).
  ['Practice backdrop 390', 390, 844, 0.04, 0.82, 0.0, 1.0, 0, 0, 0.3, false, 'exempt'],
  ['Practice backdrop 1280', 1280, 800, 0.2, 0.8, 0.0, 1.0, 0, 0, 0.3, false, 'exempt'],
  // Practice with Reduced gradient on: white text anywhere top to bottom across the full width at
  // 390, in the centred column at 1280; even 0.75 scrim (variant="full").
  ['Practice reduced 390', 390, 844, 0.04, 0.96, 0.0, 1.0, 4000, 0.75, 0, true],
  ['Practice reduced 1280', 1280, 800, 0.2, 0.8, 0.0, 1.0, 4000, 0.75, 0, true],
  ['Notes hero 390', 358, 168, 0.05, 0.55, 0.4, 0.95],
  ['Notes hero 1280', 712, 130, 0.02, 0.2, 0.4, 0.95],
  ['Subject hero 390', 358, 148, 0.2, 0.76, 0.12, 0.52, 360],
  ['Subject hero 1280', 712, 116, 0.1, 0.45, 0.15, 0.85, 360],
  ['Progress hero 390', 358, 150, 0.05, 0.9, 0.15, 0.9, 520, 0.78],
  ['Progress hero 1280', 712, 150, 0.02, 0.6, 0.15, 0.9, 520, 0.78],
  ['Settings preview 390', 358, 132, 0.05, 0.62, 0.45, 0.88, 240],
  ['Settings preview 1280', 712, 132, 0.03, 0.32, 0.45, 0.88, 240],
  ['Import complete 390', 358, 124, 0.18, 0.82, 0.25, 0.78, 340],
  ['Import complete 1280', 712, 124, 0.1, 0.45, 0.25, 0.78, 340],
  ['AI entry hero 390', 358, 96, 0.16, 0.88, 0.14, 0.86, 540, 0.78],
  ['AI entry hero 1280', 712, 96, 0.1, 0.62, 0.14, 0.86, 540, 0.78],
  ['AI import hero 390', 350, 320, 0.05, 0.9, 0.06, 0.92, 800, 0.82],
  ['AI import hero 1280', 892, 230, 0.03, 0.88, 0.08, 0.92, 800, 0.82],
  ['Empty decks hero 390', 358, 200, 0.05, 0.88, 0.15, 0.85, 520, 0.78],
  ['Empty decks hero 1280', 712, 200, 0.03, 0.6, 0.15, 0.85, 520, 0.78],
  // Full-screen onboarding stage (scrim=0, scrimPx=0; CSS scrim bands + radial text halos modelled via dom)
  ['Onb top bar 390', 390, 844, 0.04, 0.96, 0.0, 0.09, 0, 0, 0.65],
  ['Onb title 390', 390, 844, 0.05, 0.95, 0.08, 0.3, 0, 0, 0.65],
  ['Onb actions 390', 390, 844, 0.05, 0.95, 0.86, 1.0, 0, 0, 0.7],
  ['Onb top bar 1280', 1280, 800, 0.28, 0.72, 0.0, 0.1, 0, 0, 0.65],
  ['Onb title 1280', 1280, 800, 0.28, 0.72, 0.08, 0.32, 0, 0, 0.65],
  ['Onb actions 1280', 1280, 800, 0.28, 0.72, 0.84, 1.0, 0, 0, 0.7],
];
const INTENSITY = { bold: 1 }; // 'subtle' is no longer offered (renders as bold)
const PLACES = [];
const args = process.argv.slice(2);
// --surface "Home backdrop" (repeatable) limits the run to surfaces whose label contains it.
const surf = args.flatMap((a, i) => (args[i - 1] === '--surface' ? [a] : []));
const only = args.filter((a, i) => a !== '--surface' && args[i - 1] !== '--surface');
for (const pal of Object.keys(PAL).filter((p) => !only.length || only.includes(p))) {
  for (const [level, k] of Object.entries(INTENSITY)) {
    for (const [label, ...rest] of SURFACES) {
      if (surf.length && !surf.some((f) => label.includes(f))) continue;
      PLACES.push([`${label} ${pal}/${level}`, pal, k, ...rest]);
    }
  }
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a.map((v, i) => v * (1 - k) + b[i] * k);
const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

function pixel(C, k, W, H, end, scrim, u, vv, t, dom = 0, full = false) {
  const asp = Math.min(W / H, 2.4);
  let qx = u * asp, qy = vv, a, b;
  a = qx + 0.30 * Math.sin(qy * 2.1 + t * 0.31); b = qy + 0.30 * Math.cos(qx * 1.7 - t * 0.23); qx = a; qy = b;
  a = qx + 0.20 * Math.sin(qy * 3.3 - t * 0.27 + 1.7); b = qy + 0.20 * Math.cos(qx * 2.9 + t * 0.19 + 0.4); qx = a; qy = b;
  a = qx + 0.10 * Math.sin(qy * 5.1 + t * 0.37); b = qy + 0.10 * Math.cos(qx * 4.3 - t * 0.29); qx = a; qy = b;
  let v;
  if (full) {
    const diag = (u + (1 - vv)) * 0.5;
    v = 0.38 + 0.16 * (diag - 0.5) + 0.24 * Math.sin(qx * 2.2 + t * 0.11) * Math.sin(qy * 1.9 - t * 0.09 + 1.3)
      + 0.16 * Math.sin(qy * 2.6 + qx * 0.8 + t * 0.25) + 0.08 * Math.sin((qx + qy) * 3.1 - t * 0.2);
  } else {
    const shift = Math.max(0, end - 0.42);
    v = ((u - shift) / (1 - shift)) * 1.02 - 0.06 + 0.20 * Math.sin(qy * 2.6 + qx * 0.8 + t * 0.25) + 0.10 * Math.sin((qx + qy) * 3.1 - t * 0.2);
  }
  let c = mix(C[0], C[1], ss(0.02, 0.4, v));
  c = mix(c, C[2], ss(0.4, 0.7, v));
  c = mix(c, C[3], ss(0.7, 1, v));
  c = mix(c, C[3], Math.exp(-(((v - 0.66) * 6) ** 2)) * 0.18);
  const pk = ss(0.35, 0.95, (0.5 + 0.5 * Math.sin(qx * 3.3 + t * 0.17)) * (0.5 + 0.5 * Math.sin(qy * 2.7 - t * 0.13 + 2)));
  c = mix(c, C[4], pk * 0.55);
  const deep = mix(C[0], C[1], 0.35);
  c = mix(deep, c, k);
  c = mix(c, deep, scrim * (1 - (full ? 0 : ss(end * 0.92, end + 0.16, u))));
  if (dom > 0) c = mix(c, deep, dom);
  return c;
}

let failed = false;
for (const [label, pal, k, cssW, cssH, x0, x1, y0, y1, scrimPx = SCRIM_PX, scrim = SCRIM, dom = 0, full = false, exempt] of PLACES) {
  const C = PAL[pal].map(hex);
  const W = Math.min(480, Math.round(cssW * 0.5)), H = Math.round((W * cssH) / cssW); // the shader's render size
  const end = scrim > 0 ? Math.min(0.9, scrimPx / cssW) : 0;
  let worst = 99, at = 0;
  for (let t = 0; t < 300; t += 1.1) {
    const crs = [];
    for (let y = Math.floor(y0 * H); y < y1 * H; y++) {
      for (let x = Math.floor(x0 * W); x < x1 * W; x++) {
        const bg = pixel(C, k, W, H, end, scrim, (x + 0.5) / W, 1 - (y + 0.5) / H, t, dom, full);
        const fg = bg.map((v) => 0.8 + 0.2 * v);
        crs.push((lum(fg) + 0.05) / (lum(bg) + 0.05));
      }
    }
    crs.sort((a, b) => a - b);
    const m = crs[Math.floor(crs.length * 0.02)]; // ignore the 2% of pixels between glyphs at the zone edge
    if (m < worst) { worst = m; at = t; }
  }
  const ok = worst >= 4.5;
  if (!exempt) failed ||= !ok;
  console.log(`${ok ? 'PASS' : exempt ? 'EXMT' : 'FAIL'}  ${label.padEnd(32)} worst ${worst.toFixed(2)}:1 (t=${at.toFixed(1)})`);
}
process.exit(failed ? 1 : 0);
