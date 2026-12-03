#!/usr/bin/env node
/**
 * Text contrast over the animated gradient, across the whole loop.
 * Mirrors the fragment shader in src/gradient/meshRenderer.ts (keep them in step) and checks
 * white text at 80% opacity (the secondary labels; pure white is higher) over the text zone of
 * each place that puts text on a full-intensity gradient. Fails below WCAG AA 4.5:1.
 *
 *   node scripts/gradient-contrast.cjs
 */
const PAL = {
  ocean: ['#0a0f2e', '#1a2bd6', '#3fd8e8', '#dcdcdc', '#070b24'],
  dusk: ['#1a1a2a', '#3b3a9e', '#5a5ad8', '#d6b0e0', '#141420'],
  ember: ['#2a0710', '#8e0c2c', '#c8143c', '#f5a040', '#3d0814'],
};
const SCRIM = 0.7;
const SCRIM_PX = 300;
// [label, css width, css height, text box as fractions of the surface: x0, x1, y0, y1 (y from top), optional scrimPx]
const SURFACES = [
  ['Today hero 390', 358, 148, 0.05, 0.62, 0.15, 0.85],
  ['Today hero 1280', 712, 116, 0.02, 0.21, 0.15, 0.85],
  // Practice / chat / power-up heroes (src/quiz/practice.css): text kept in the left 82%; their
  // extra 24% shade is left out here, so this checks the stricter, brighter case.
  ['Practice headers 390', 358, 136, 0.045, 0.82, 0.12, 0.9, 900, 0.9],
  ['Practice headers 1280', 760, 124, 0.025, 0.82, 0.12, 0.9, 900, 0.9],
  // Full-page practice gradient (src/quiz/PracticeBackdrop.tsx): white page text anywhere top to
  // bottom in the left 82% at 390, in the centred 760px column at 1280; scrim 0.75 over the page.
  ['Practice backdrop 390', 390, 844, 0.04, 0.82, 0.0, 1.0, 4000, 0.75],
  ['Practice backdrop 1280', 1280, 800, 0.2, 0.8, 0.0, 1.0, 4000, 0.75],
  ['Notes hero 390', 358, 168, 0.05, 0.55, 0.4, 0.95],
  ['Notes hero 1280', 712, 130, 0.02, 0.2, 0.4, 0.95],
  ['Subject hero 390', 358, 148, 0.2, 0.76, 0.12, 0.52, 360],
  ['Subject hero 1280', 712, 116, 0.1, 0.45, 0.15, 0.85, 360],
  ['Settings preview 390', 358, 132, 0.05, 0.62, 0.45, 0.88, 240],
  ['Settings preview 1280', 712, 132, 0.03, 0.32, 0.45, 0.88, 240],
  ['Import complete 390', 358, 124, 0.18, 0.82, 0.25, 0.78, 340],
  ['Import complete 1280', 712, 124, 0.1, 0.45, 0.25, 0.78, 340],
  ['Onboarding done 390', 358, 212, 0.06, 0.88, 0.32, 0.9, 420],
  ['Onboarding done 1280', 528, 212, 0.05, 0.72, 0.32, 0.9, 420],
  ['Onboarding stage 390', 358, 430, 0.05, 0.9, 0.06, 0.92, 520, 0.82],
  ['Onboarding stage 1280', 528, 430, 0.04, 0.86, 0.06, 0.92, 520, 0.82],
  ['AI entry hero 390', 358, 96, 0.16, 0.88, 0.14, 0.86, 540, 0.78],
  ['AI entry hero 1280', 712, 96, 0.1, 0.62, 0.14, 0.86, 540, 0.78],
  ['AI import hero 390', 350, 320, 0.05, 0.9, 0.06, 0.92, 800, 0.82],
  ['AI import hero 1280', 892, 230, 0.03, 0.88, 0.08, 0.92, 800, 0.82],
  ['Empty decks hero 390', 358, 200, 0.05, 0.88, 0.15, 0.85, 520, 0.78],
  ['Empty decks hero 1280', 712, 200, 0.03, 0.6, 0.15, 0.85, 520, 0.78],
];
const INTENSITY = { bold: 1, subtle: 0.55 };
const PLACES = [];
for (const pal of Object.keys(PAL)) {
  for (const [level, k] of Object.entries(INTENSITY)) {
    for (const [label, ...rest] of SURFACES) PLACES.push([`${label} ${pal}/${level}`, pal, k, ...rest]);
  }
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a.map((v, i) => v * (1 - k) + b[i] * k);
const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);

function pixel(C, k, W, H, end, scrim, u, vv, t) {
  const asp = Math.min(W / H, 2.4);
  let qx = u * asp, qy = vv, a, b;
  a = qx + 0.30 * Math.sin(qy * 2.1 + t * 0.31); b = qy + 0.30 * Math.cos(qx * 1.7 - t * 0.23); qx = a; qy = b;
  a = qx + 0.20 * Math.sin(qy * 3.3 - t * 0.27 + 1.7); b = qy + 0.20 * Math.cos(qx * 2.9 + t * 0.19 + 0.4); qx = a; qy = b;
  a = qx + 0.10 * Math.sin(qy * 5.1 + t * 0.37); b = qy + 0.10 * Math.cos(qx * 4.3 - t * 0.29); qx = a; qy = b;
  const shift = Math.max(0, end - 0.42);
  const v = ((u - shift) / (1 - shift)) * 1.02 - 0.06 + 0.20 * Math.sin(qy * 2.6 + qx * 0.8 + t * 0.25) + 0.10 * Math.sin((qx + qy) * 3.1 - t * 0.2);
  let c = mix(C[0], C[1], ss(0.02, 0.4, v));
  c = mix(c, C[2], ss(0.4, 0.7, v));
  c = mix(c, C[3], ss(0.7, 1, v));
  c = mix(c, C[3], Math.exp(-(((v - 0.66) * 6) ** 2)) * 0.18);
  const pk = ss(0.35, 0.95, (0.5 + 0.5 * Math.sin(qx * 3.3 + t * 0.17)) * (0.5 + 0.5 * Math.sin(qy * 2.7 - t * 0.13 + 2)));
  c = mix(c, C[4], pk * 0.55);
  const deep = mix(C[0], C[1], 0.35);
  c = mix(deep, c, k);
  return mix(c, deep, scrim * (1 - ss(end * 0.92, end + 0.16, u)));
}

let failed = false;
for (const [label, pal, k, cssW, cssH, x0, x1, y0, y1, scrimPx = SCRIM_PX, scrim = SCRIM] of PLACES) {
  const C = PAL[pal].map(hex);
  const W = Math.round(cssW * 0.5), H = Math.round(cssH * 0.5); // the shader's render size
  const end = Math.min(0.9, scrimPx / cssW);
  let worst = 99, at = 0;
  for (let t = 0; t < 300; t += 1.1) {
    const crs = [];
    for (let y = Math.floor(y0 * H); y < y1 * H; y++) {
      for (let x = Math.floor(x0 * W); x < x1 * W; x++) {
        const bg = pixel(C, k, W, H, end, scrim, (x + 0.5) / W, 1 - (y + 0.5) / H, t);
        const fg = bg.map((v) => 0.8 + 0.2 * v);
        crs.push((lum(fg) + 0.05) / (lum(bg) + 0.05));
      }
    }
    crs.sort((a, b) => a - b);
    const m = crs[Math.floor(crs.length * 0.02)]; // ignore the 2% of pixels between glyphs at the zone edge
    if (m < worst) { worst = m; at = t; }
  }
  const ok = worst >= 4.5;
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(30)} worst ${worst.toFixed(2)}:1 (t=${at.toFixed(1)})`);
}
process.exit(failed ? 1 : 0);
