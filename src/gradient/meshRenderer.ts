/**
 * Lazy chunk: ONE WebGL context for every gradient surface in the app.
 *
 * Each <Ambient> gets a small 2D canvas. A single offscreen WebGL canvas runs the shader once
 * per visible surface (at that surface's size and settings) and copies the result into its 2D
 * canvas, all from one rAF loop capped at 30 fps while drifting and raised to 60 fps only on
 * surfaces actively responding to touch/pointer input (and during their ~1.2s ease-out).
 * Surfaces render at half CSS resolution: the field is soft, so the upscale is invisible.
 * Grain and streaks are static CSS on top.
 */
export interface MeshHandle {
  setAnimate(animate: boolean): void;
  /** Palette or intensity changed on <html>: re-read the colours, crossfading when animated. */
  refreshLook(): void;
  destroy(): void;
}

const SCALE = 0.5; // canvas px per CSS px
const MAX_W = 480;
const MAX_PIXELS = 42000; // caps tall/full-screen backing stores so 4x CPU drag stays 60fps
const FRAME_MS_IDLE = 1000 / 30;
const FRAME_MS_ACTIVE = 14.5; // ~60fps without skipping frames on 60Hz screens
/** rAF timestamps jitter by a ms or two; without slack a 33.3ms cap lands on every 2nd or 3rd vsync (~22fps, judder). */
const FRAME_SLACK_MS = 4;
/** Pointer glide: the swirl centre eases toward the pointer instead of jumping (1/s, exponential). */
const PTR_FOLLOW_HOVER = 7;
const PTR_FOLLOW_DRAG = 16;
const SPEED = 1.1; // shader seconds per real second (~2x faster drift, full drift ~10s)
const MAX_FLOW = 1.4;
const MAX_HOVER_FLOW = 0.55;
const RIPPLE_DURATION_SEC = 1.05;
const SPRING_K = 14.0;
const SPRING_C = 6.58; // damping ratio ~0.88 -> ~1.25s organic settle
const LOOK_FADE_MS = 420; // palette crossfade; instant when still / reduced motion

const INTERACTIVE_SEL =
  'a, button, input, select, textarea, summary, label, [role="button"], [role="link"], [role="switch"], [role="radio"], [role="tab"], [role="slider"], [contenteditable="true"]';

const VERT = `attribute vec2 a;varying vec2 vUv;void main(){vUv=a*.5+.5;gl_Position=vec4(a,0.,1.);}`;

/* scripts/gradient-contrast.cjs mirrors this shader to check text contrast; keep them in step. */
const FRAG = `precision mediump float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uScrim;
uniform float uEnd;       // fraction of the width that carries text
uniform float uFull;      // 1: viewport-sized backdrop (balanced field, even scrim), 0: card / hero
uniform float uIntensity; // 1 bold, < 1 subtle
uniform vec2 uPtr;        // pointer position in UV [0..1]
uniform vec2 uFlow;       // directional drag/swirl vector
uniform float uTouch;     // interaction presence [0..1]
uniform float uSwirl;     // 1 animated, 0 still (static subtle highlight only)
uniform vec2 uRipplePos;  // tap ripple center in UV [0..1]
uniform float uRipple;    // tap ripple progress 0 (off) .. 1 (done)
uniform vec3 uC0, uC1, uC2, uC3, uC4;

vec3 ramp(float v) {
  vec3 c = mix(uC0, uC1, smoothstep(0.02, 0.40, v));
  c = mix(c, uC2, smoothstep(0.40, 0.70, v));
  return mix(c, uC3, smoothstep(0.70, 1.00, v));
}

void main() {
  vec2 uv = vUv;
  float asp = min(uRes.x / uRes.y, 2.4);
  vec2 p = vec2(uv.x * asp, uv.y);
  float t = uTime;

  // Interactive fluid field: finger pushes and swirls domain coordinates like liquid.
  // Guarded on uniform uTouch so idle 30fps drift skips exp/cos/sin/length ALU per pixel (identical pixels).
  vec2 ptrWarp = vec2(0.0);
  float influence = 0.0;
  float lift = 0.0;
  float bloom = 0.0;
  if (uTouch > 0.001) {
    vec2 d = vec2((uv.x - uPtr.x) * asp, uv.y - uPtr.y);
    float r2 = dot(d, d);
    float basin = exp(-r2 * 2.2) * uTouch;
    influence = exp(-r2 * 4.5) * uTouch;
    float core = exp(-r2 * 12.0) * uTouch;
    if (uSwirl > 0.5) {
      float spd = length(uFlow);
      float spin = (uFlow.x - uFlow.y) >= 0.0 ? 1.0 : -1.0;
      float ang = spin * (0.65 * core + 1.45 * influence * clamp(spd * 0.9 + 0.35, 0.0, 2.0));
      float cs = cos(ang);
      float sn = sin(ang);
      vec2 rotD = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs) - d;
      ptrWarp = -uFlow * (1.15 * basin + 0.45 * core) + rotD * 1.15;
      lift = 0.34 * influence + 0.24 * basin * clamp(spd, 0.0, 1.4);
      bloom = core * 0.22 + influence * clamp(spd * 0.14, 0.0, 0.18);
    } else {
      // Still / reduced motion: no swirl, at most a faint static highlight on press.
      bloom = core * 0.08;
    }
  }
  if (uSwirl > 0.5 && uRipple > 0.001) {
    vec2 rd = vec2((uv.x - uRipplePos.x) * asp, uv.y - uRipplePos.y);
    float rDist = length(rd);
    float ringR = uRipple * 1.15;
    float fade = (1.0 - uRipple) * (1.0 - uRipple);
    float wave = exp(-pow((rDist - ringR) * 6.5, 2.0)) * fade;
    ptrWarp -= (rd / (rDist + 0.001)) * (wave * 0.32);
    lift += wave * 0.36;
    bloom += wave * 0.32;
  }

  // Domain warp: three octaves of sines give the liquid S-curves.
  vec2 q = p + ptrWarp;
  q += 0.30 * vec2(sin(q.y * 2.1 + t * 0.31), cos(q.x * 1.7 - t * 0.23));
  q += 0.20 * vec2(sin(q.y * 3.3 - t * 0.27 + 1.7), cos(q.x * 2.9 + t * 0.19 + 0.4));
  q += 0.10 * vec2(sin(q.y * 5.1 + t * 0.37), cos(q.x * 4.3 - t * 0.29));

  float ux = uv.x + ptrWarp.x * (0.70 / max(asp, 1.0));
  float v;
  if (uFull > 0.5) {
    // Full screen: soft colour pools drifting over the whole viewport on a gentle diagonal
    // (deeper top-left, lighter bottom-right), so no edge carries a bright band.
    float diag = (ux + (1.0 - uv.y)) * 0.5;
    v = 0.38 + 0.16 * (diag - 0.5)
      + 0.24 * sin(q.x * 2.2 + t * 0.11) * sin(q.y * 1.9 - t * 0.09 + 1.3)
      + 0.16 * sin(q.y * 2.6 + q.x * 0.8 + t * 0.25)
      + 0.08 * sin((q.x + q.y) * 3.1 - t * 0.20)
      + lift;
  } else {
    // Cards / heroes: dark on the left, flowing to the light colour on the right, with wavy
    // band edges. On narrow surfaces the colour starts after the text zone.
    float shift = max(0.0, uEnd - 0.42);
    v = (ux - shift) / (1.0 - shift) * 1.02 - 0.06
      + 0.20 * sin(q.y * 2.6 + q.x * 0.8 + t * 0.25)
      + 0.10 * sin((q.x + q.y) * 3.1 - t * 0.20)
      + lift;
  }
  vec3 col = ramp(v);

  // A soft glowing band along one contour.
  float band = exp(-pow((v - 0.66) * 6.0, 2.0));
  col = mix(col, uC3, band * 0.18);

  // Deep pockets drifting through the field.
  float pocket = smoothstep(0.35, 0.95, (0.5 + 0.5 * sin(q.x * 3.3 + t * 0.17)) * (0.5 + 0.5 * sin(q.y * 2.7 - t * 0.13 + 2.0)));
  col = mix(col, uC4, pocket * 0.55);

  // Soft luminous touch / tap bloom.
  col = mix(col, uC3, clamp(bloom, 0.0, 0.42));

  // Subtle: the same field, pulled back towards the palette's deep tone.
  vec3 deep = mix(uC0, uC1, 0.35);
  col = mix(deep, col, uIntensity);

  // Text zone: deepen at full strength, then release (soften slightly inside active eddy).
  // Full screen: text can sit anywhere, so the scrim is even across the viewport.
  float scrimAmt = uScrim * (1.0 - 0.45 * clamp(influence + bloom, 0.0, 1.0));
  float release = uFull > 0.5 ? 0.0 : smoothstep(uEnd * 0.92, uEnd + 0.16, uv.x);
  col = mix(col, deep, scrimAmt * (1.0 - release));

  gl_FragColor = vec4(col, 1.0);
}`;

type Vec3 = [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Ease-out cubic: the new palette arrives quickly, then settles. */
export function lookFadeProgress(elapsedMs: number, durationMs = LOOK_FADE_MS): number {
  const k = clamp(elapsedMs / durationMs, 0, 1);
  return 1 - (1 - k) ** 3;
}

export function mixColors(from: Vec3[], to: Vec3[], k: number): Vec3[] {
  return to.map((c, i) => {
    const f = from[i] ?? c;
    return [f[0] + (c[0] - f[0]) * k, f[1] + (c[1] - f[1]) * k, f[2] + (c[2] - f[2]) * k] as Vec3;
  });
}

function parseColor(raw: string): Vec3 {
  const s = raw.trim().replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(s)) return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Vec3;
  return [0, 0, 0];
}

export interface InteractionState {
  /** Raw pointer position (UV). */
  px: number;
  py: number;
  /** Smoothed position the shader draws at; glides toward px/py in stepInteraction. */
  sx: number;
  sy: number;
  flowX: number;
  flowY: number;
  flowVx: number;
  flowVy: number;
  releaseVx: number;
  releaseVy: number;
  touch: number;
  touchTarget: number;
  rippleX: number;
  rippleY: number;
  ripple: number;
  active: boolean;
  hovering: boolean;
  pointerId: number | null;
  lastMoveAt: number;
  stillHighlight: number;
}

export function createInteractionState(): InteractionState {
  return {
    px: 0.5,
    py: 0.5,
    sx: 0.5,
    sy: 0.5,
    flowX: 0,
    flowY: 0,
    flowVx: 0,
    flowVy: 0,
    releaseVx: 0,
    releaseVy: 0,
    touch: 0,
    touchTarget: 0,
    rippleX: 0.5,
    rippleY: 0.5,
    ripple: 0,
    active: false,
    hovering: false,
    pointerId: null,
    lastMoveAt: 0,
    stillHighlight: 0,
  };
}

export function resetInteractionState(st: InteractionState): void {
  st.flowX = 0;
  st.flowY = 0;
  st.flowVx = 0;
  st.flowVy = 0;
  st.releaseVx = 0;
  st.releaseVy = 0;
  st.touch = 0;
  st.touchTarget = 0;
  st.ripple = 0;
  st.active = false;
  st.hovering = false;
  st.pointerId = null;
  st.stillHighlight = 0;
}

function isGliding(st: InteractionState): boolean {
  return Math.abs(st.px - st.sx) > 0.002 || Math.abs(st.py - st.sy) > 0.002;
}

export function isInteractionActive(st: InteractionState): boolean {
  return (
    (st.touch > 0.008 && isGliding(st)) ||
    st.active ||
    st.hovering ||
    st.touch > 0.008 ||
    Math.hypot(st.flowX, st.flowY) > 0.006 ||
    Math.hypot(st.flowVx, st.flowVy) > 0.01 ||
    st.ripple > 0
  );
}

/** True only while pointer is active or easing out — keeps idle/parked hover at 30fps. */
export function needsFastFrame(st: InteractionState): boolean {
  if (st.active || st.ripple > 0) return true;
  if (st.touch > 0.008 && isGliding(st)) return true;
  if (Math.abs(st.touch - st.touchTarget) > 0.008) return true;
  if (Math.hypot(st.flowX, st.flowY) > 0.006 || Math.hypot(st.flowVx, st.flowVy) > 0.01) return true;
  return false;
}

export function applyPointerDown(
  st: InteractionState,
  u: number,
  v: number,
  pointerId: number,
  now: number,
  animate: boolean,
): boolean {
  if (st.pointerId !== null && st.pointerId !== pointerId) return false;
  st.px = u;
  st.py = v;
  // Nothing visible yet: start the eddy under the finger rather than gliding in from elsewhere.
  if (st.touch < 0.05) {
    st.sx = u;
    st.sy = v;
  }
  st.pointerId = pointerId;
  st.active = true;
  st.hovering = false;
  st.lastMoveAt = now;
  if (!animate) {
    st.stillHighlight = 1;
    st.touch = 0;
    st.touchTarget = 0;
    st.flowX = 0;
    st.flowY = 0;
    st.flowVx = 0;
    st.flowVy = 0;
    st.ripple = 0;
    return true;
  }
  st.stillHighlight = 0;
  st.touchTarget = 1;
  st.touch = Math.max(st.touch, 0.65);
  st.flowVx = 0;
  st.flowVy = 0;
  st.releaseVx = 0;
  st.releaseVy = 0;
  st.rippleX = u;
  st.rippleY = v;
  st.ripple = 0.001;
  return true;
}

export function applyPointerMove(
  st: InteractionState,
  u: number,
  v: number,
  asp: number,
  pointerId: number,
  pointerType: string,
  buttons: number,
  now: number,
  animate: boolean,
): boolean {
  if (!animate) return false;
  if (st.active && st.pointerId === pointerId) {
    const dt = clamp((now - st.lastMoveAt) / 1000, 0.004, 0.1);
    const du = (u - st.px) * asp;
    const dv = v - st.py;
    st.px = u;
    st.py = v;
    st.lastMoveAt = now;
    st.touchTarget = 1;
    st.touch = Math.max(st.touch, 0.85);
    const nx = st.flowX + du * 1.45;
    const ny = st.flowY + dv * 1.45;
    const mag = Math.hypot(nx, ny);
    if (mag > MAX_FLOW) {
      const k = MAX_FLOW / mag;
      st.flowX = nx * k;
      st.flowY = ny * k;
    } else {
      st.flowX = nx;
      st.flowY = ny;
    }
    const instVx = clamp(du / dt, -5, 5);
    const instVy = clamp(dv / dt, -5, 5);
    st.releaseVx = st.releaseVx * 0.45 + instVx * 0.55;
    st.releaseVy = st.releaseVy * 0.45 + instVy * 0.55;
    return true;
  }
  if (!st.active && st.pointerId === null && pointerType === 'mouse' && buttons === 0) {
    if (!st.hovering) {
      st.px = u;
      st.py = v;
      if (st.touch < 0.05) {
        st.sx = u;
        st.sy = v;
      }
      st.hovering = true;
      st.lastMoveAt = now;
      st.touchTarget = 0.34;
      st.touch = Math.max(st.touch, 0.12);
      return true;
    }
    const du = (u - st.px) * asp;
    const dv = v - st.py;
    st.px = u;
    st.py = v;
    st.lastMoveAt = now;
    st.touchTarget = 0.34;
    const nx = st.flowX + du * 0.55;
    const ny = st.flowY + dv * 0.55;
    const mag = Math.hypot(nx, ny);
    if (mag > MAX_HOVER_FLOW) {
      const k = MAX_HOVER_FLOW / mag;
      st.flowX = nx * k;
      st.flowY = ny * k;
    } else {
      st.flowX = nx;
      st.flowY = ny;
    }
    return true;
  }
  return false;
}

export function applyPointerUp(
  st: InteractionState,
  pointerId: number,
  animate: boolean,
  isCancel = false,
): boolean {
  if (st.pointerId !== pointerId) return false;
  st.pointerId = null;
  st.active = false;
  if (!animate) {
    st.stillHighlight = 0;
    return true;
  }
  st.touchTarget = 0;
  if (!isCancel) {
    st.flowVx = clamp(st.releaseVx * 0.22, -1.6, 1.6);
    st.flowVy = clamp(st.releaseVy * 0.22, -1.6, 1.6);
  }
  st.releaseVx = 0;
  st.releaseVy = 0;
  return true;
}

export function applyPointerLeave(st: InteractionState, animate: boolean): boolean {
  if (st.active) return false;
  if (!animate) {
    if (!st.stillHighlight) return false;
    st.stillHighlight = 0;
    return true;
  }
  if (!st.hovering) return false;
  st.hovering = false;
  st.touchTarget = 0;
  return true;
}

export function stepInteraction(st: InteractionState, dtSec: number): boolean {
  const dt = clamp(dtSec, 0, 0.05);
  const follow = 1 - Math.exp(-dt * (st.active ? PTR_FOLLOW_DRAG : PTR_FOLLOW_HOVER));
  st.sx += (st.px - st.sx) * follow;
  st.sy += (st.py - st.sy) * follow;
  if (st.touchTarget > st.touch) {
    st.touch += (st.touchTarget - st.touch) * (1 - Math.exp(-dt * 24));
  } else {
    st.touch += (st.touchTarget - st.touch) * (1 - Math.exp(-dt * 3.35));
  }

  if (st.active) {
    const damp = Math.exp(-dt * 1.9);
    st.flowX *= damp;
    st.flowY *= damp;
    const velDamp = Math.exp(-dt * 12);
    st.releaseVx *= velDamp;
    st.releaseVy *= velDamp;
  } else if (st.hovering) {
    const damp = Math.exp(-dt * 3.8);
    st.flowX *= damp;
    st.flowY *= damp;
  } else {
    const steps = dt > 0.02 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const ax = -SPRING_K * st.flowX - SPRING_C * st.flowVx;
      const ay = -SPRING_K * st.flowY - SPRING_C * st.flowVy;
      st.flowVx += ax * h;
      st.flowVy += ay * h;
      st.flowX += st.flowVx * h;
      st.flowY += st.flowVy * h;
    }
  }

  if (st.ripple > 0) {
    st.ripple += dt / RIPPLE_DURATION_SEC;
    if (st.ripple >= 1) st.ripple = 0;
  }

  if (
    !st.active &&
    !st.hovering &&
    st.touch <= 0.008 &&
    Math.hypot(st.flowX, st.flowY) <= 0.006 &&
    Math.hypot(st.flowVx, st.flowVy) <= 0.01 &&
    st.ripple === 0
  ) {
    st.touch = 0;
    st.flowX = 0;
    st.flowY = 0;
    st.flowVx = 0;
    st.flowVy = 0;
    st.sx = st.px;
    st.sy = st.py;
  }
  return isInteractionActive(st);
}

export function isInteractiveTarget(target: EventTarget | null, root: HTMLElement): boolean {
  if (!target || !(target instanceof Element)) return false;
  const hit = target.closest(INTERACTIVE_SEL);
  return hit !== null && hit !== root && root.contains(hit);
}

interface Surface {
  host: HTMLElement;
  target: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scrim: number;
  scrimPx: number;
  /** Viewport-sized backdrop: balanced field and an even scrim instead of a left text zone. */
  full: boolean;
  colors: Vec3[];
  /** Palette crossfade in flight: from → to, started at fadeStart (performance.now()). */
  fade: { from: Vec3[]; to: Vec3[]; start: number } | null;
  intensity: number;
  time: number;
  w: number;
  h: number;
  end: number;
  animate: boolean;
  onscreen: boolean;
  dirty: boolean; // needs one still frame
  ready: boolean; // first frame drawn (canvas faded in)
  lastRender: number;
  rect: DOMRect | null;
  ptr: InteractionState;
  unbindPointer: (() => void) | null;
}

interface Renderer {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  u: Record<string, WebGLUniformLocation | null>;
  /** uC0…uC4, resolved once so a frame does no string building. */
  uColors: (WebGLUniformLocation | null)[];
}

let renderer: Renderer | null = null;
let rendererState: 'idle' | 'linking' | 'ready' | 'failed' = 'idle';
const surfaces = new Set<Surface>();
let raf = 0;
let io: IntersectionObserver | null = null;
let ro: ResizeObserver | null = null;
const byHost = new Map<Element, Surface>();

const UNIFORM_NAMES = [
  'uRes',
  'uTime',
  'uScrim',
  'uEnd',
  'uFull',
  'uIntensity',
  'uPtr',
  'uFlow',
  'uTouch',
  'uSwirl',
  'uRipplePos',
  'uRipple',
  'uC0',
  'uC1',
  'uC2',
  'uC3',
  'uC4',
] as const;

function initRenderer() {
  if (rendererState !== 'idle') return;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (!gl) {
    rendererState = 'failed';
    return;
  }
  const prog = gl.createProgram();
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!prog || !vs || !fs) {
    rendererState = 'failed';
    return;
  }
  gl.shaderSource(vs, VERT);
  gl.shaderSource(fs, FRAG);
  gl.compileShader(vs);
  gl.compileShader(fs);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  rendererState = 'linking';

  // Linking can take tens of ms on software GL. With KHR_parallel_shader_compile we poll on
  // later frames instead of blocking the main thread on the status query.
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const finish = () => {
    if (parallel && !gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR)) {
      requestAnimationFrame(finish);
      return;
    }
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      fail();
      return;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u: Renderer['u'] = {};
    for (const name of UNIFORM_NAMES) {
      u[name] = gl.getUniformLocation(prog, name);
    }
    renderer = { gl, canvas, u, uColors: [u.uC0, u.uC1, u.uC2, u.uC3, u.uC4] };
    rendererState = 'ready';
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      fail();
    });
    for (const s of surfaces) s.dirty = true;
    schedule();
  };
  requestAnimationFrame(finish);
}

/** No WebGL (or a lost context): drop every 2D canvas & pointer listener so CSS fallback shows cleanly. */
function fail() {
  rendererState = 'failed';
  renderer = null;
  for (const s of surfaces) {
    s.unbindPointer?.();
    s.unbindPointer = null;
    s.canvas.remove();
  }
}

function render(s: Surface) {
  if (!renderer) return;
  const { gl, canvas, u, uColors } = renderer;
  if (canvas.width !== s.w || canvas.height !== s.h) {
    canvas.width = s.w;
    canvas.height = s.h;
  }
  gl.viewport(0, 0, s.w, s.h);
  gl.uniform2f(u.uRes, s.w, s.h);
  gl.uniform1f(u.uTime, s.time);
  gl.uniform1f(u.uScrim, s.scrim);
  gl.uniform1f(u.uEnd, s.end);
  gl.uniform1f(u.uFull, s.full ? 1 : 0);
  gl.uniform1f(u.uIntensity, s.intensity);
  const touch = s.animate ? s.ptr.touch : s.ptr.stillHighlight;
  gl.uniform2f(u.uPtr, s.ptr.sx, s.ptr.sy);
  gl.uniform2f(u.uFlow, s.animate ? s.ptr.flowX : 0, s.animate ? s.ptr.flowY : 0);
  gl.uniform1f(u.uTouch, touch);
  gl.uniform1f(u.uSwirl, s.animate ? 1 : 0);
  gl.uniform2f(u.uRipplePos, s.ptr.rippleX, s.ptr.rippleY);
  gl.uniform1f(u.uRipple, s.animate ? s.ptr.ripple : 0);
  for (let i = 0; i < 5; i++) gl.uniform3fv(uColors[i], s.colors[i]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // Same task as the draw, so the drawing buffer is still intact.
  s.ctx.drawImage(canvas, 0, 0);
  s.dirty = false;
  if (!s.ready) {
    s.ready = true;
    s.canvas.classList.add('is-ready');
  }
}

const pageVisible = () => document.visibilityState === 'visible';
const moving = (s: Surface) => (s.animate || s.fade !== null) && s.onscreen && pageVisible();

function stepFade(s: Surface, now: number) {
  if (!s.fade) return;
  const k = lookFadeProgress(now - s.fade.start);
  s.colors = mixColors(s.fade.from, s.fade.to, k);
  if (k >= 1) s.fade = null;
  s.dirty = true;
}

function schedule() {
  if (raf || rendererState !== 'ready') return;
  let needed = false;
  const visible = pageVisible();
  for (const s of surfaces) {
    if ((s.dirty && s.onscreen && visible) || moving(s)) {
      needed = true;
      break;
    }
  }
  if (!needed) return;
  raf = requestAnimationFrame(tick);
}

function tick(now: number) {
  raf = 0;
  if (!renderer) return;
  const visible = pageVisible();
  let again = false;
  for (const s of surfaces) {
    if (!s.w) continue;
    if (s.fade && s.onscreen && visible) {
      stepFade(s, now);
      if (s.fade) again = true;
    }
    if (s.animate && s.onscreen && visible) {
      again = true;
      const cap = needsFastFrame(s.ptr) || s.fade ? FRAME_MS_ACTIVE : FRAME_MS_IDLE;
      const dt = s.lastRender ? now - s.lastRender : cap;
      if (s.dirty || dt >= cap - FRAME_SLACK_MS) {
        const dtSec = Math.min(dt, 100) / 1000;
        s.lastRender = now;
        s.time += dtSec * SPEED;
        if (isInteractionActive(s.ptr)) stepInteraction(s.ptr, dtSec);
        render(s);
      }
    } else if (s.dirty && s.onscreen && visible) {
      render(s);
    }
  }
  if (again) raf = requestAnimationFrame(tick);
}

function applySize(s: Surface, cssW: number, cssH: number) {
  if (!cssW || !cssH) return;
  let w = Math.max(32, Math.min(MAX_W, Math.round(cssW * SCALE)));
  let h = Math.max(16, Math.round((w * cssH) / cssW));
  if (w * h > MAX_PIXELS) {
    const k = Math.sqrt(MAX_PIXELS / (w * h));
    w = Math.max(32, Math.round(w * k));
    h = Math.max(16, Math.round(h * k));
  }
  s.end = s.scrim > 0 ? Math.min(0.9, s.scrimPx / cssW) : 0;
  if (s.w !== w || s.h !== h) {
    s.w = w;
    s.h = h;
    s.canvas.width = w;
    s.canvas.height = h;
    s.dirty = true;
  }
}

function measure(s: Surface, rect?: DOMRect) {
  const r = rect ?? s.host.getBoundingClientRect();
  s.rect = r.width && r.height ? r : null;
  if (!r.width || !r.height) return;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
  if (vh > 0 && vw > 0) {
    s.onscreen = r.bottom >= 0 && r.top <= vh && r.right >= 0 && r.left <= vw;
  }
  applySize(s, r.width, r.height);
}

function onVisibilityChange() {
  if (!pageVisible()) {
    for (const s of surfaces) {
      if (s.ptr.active || s.ptr.hovering || s.ptr.stillHighlight) {
        resetInteractionState(s.ptr);
        s.dirty = true;
      }
    }
  } else {
    for (const s of surfaces) s.lastRender = 0;
  }
  schedule();
}

function observers() {
  if (!io && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = byHost.get(e.target);
        if (s) {
          s.onscreen = e.isIntersecting;
          if (!e.isIntersecting) {
            resetInteractionState(s.ptr);
          } else {
            s.lastRender = 0;
          }
        }
      }
      schedule();
    });
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (!ro && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const s = byHost.get(e.target);
        if (s) {
          s.rect = null;
          const prevW = s.w;
          const prevH = s.h;
          applySize(s, e.contentRect.width, e.contentRect.height);
          if (s.w !== prevW || s.h !== prevH) changed = true;
        }
      }
      if (changed) schedule();
    });
  }
}

function bindSurfacePointer(s: Surface): () => void {
  const target = s.target;
  let winBound = false;

  const getRect = (refresh: boolean): DOMRect | null => {
    if (refresh || !s.rect || !s.rect.width || !s.rect.height) {
      const r = s.host.getBoundingClientRect();
      s.rect = r.width && r.height ? r : null;
    }
    return s.rect;
  };

  const toUv = (e: PointerEvent, r: DOMRect) => ({
    u: clamp((e.clientX - r.left) / r.width, -0.15, 1.15),
    v: clamp(1 - (e.clientY - r.top) / r.height, -0.15, 1.15),
    asp: Math.min(r.width / Math.max(1, r.height), 2.4),
  });

  const withinHost = (e: PointerEvent, r: DOMRect) =>
    e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;

  const onWinMove = (e: PointerEvent) => {
    if (!s.ptr.active || e.pointerId !== s.ptr.pointerId) return;
    const r = getRect(false);
    if (!r) return;
    const { u, v, asp } = toUv(e, r);
    if (applyPointerMove(s.ptr, u, v, asp, e.pointerId, e.pointerType, e.buttons, performance.now(), s.animate)) {
      s.dirty = true;
      schedule();
    }
  };

  const finishActive = (e: PointerEvent, isCancel: boolean) => {
    if (applyPointerUp(s.ptr, e.pointerId, s.animate, isCancel)) {
      unbindWin();
      s.dirty = true;
      schedule();
    }
  };

  const onWinUp = (e: PointerEvent) => finishActive(e, false);
  const onWinCancel = (e: PointerEvent) => finishActive(e, true);

  const bindWin = () => {
    if (winBound) return;
    winBound = true;
    window.addEventListener('pointermove', onWinMove, { passive: true });
    window.addEventListener('pointerup', onWinUp, { passive: true });
    window.addEventListener('pointercancel', onWinCancel, { passive: true });
  };

  const unbindWin = () => {
    if (!winBound) return;
    winBound = false;
    window.removeEventListener('pointermove', onWinMove);
    window.removeEventListener('pointerup', onWinUp);
    window.removeEventListener('pointercancel', onWinCancel);
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isInteractiveTarget(e.target, target)) return;
    const r = getRect(true);
    if (!r || !withinHost(e, r)) return;
    const { u, v } = toUv(e, r);
    if (applyPointerDown(s.ptr, u, v, e.pointerId, performance.now(), s.animate)) {
      bindWin();
      s.dirty = true;
      schedule();
    }
  };

  const onEnter = () => {
    getRect(true);
  };

  const onMove = (e: PointerEvent) => {
    // Active drag is handled on window so dragging past edges stays seamless.
    if (s.ptr.active) return;
    if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
    const r = getRect(false);
    if (!r) return;
    if (!withinHost(e, r)) {
      if (applyPointerLeave(s.ptr, s.animate)) {
        s.dirty = true;
        schedule();
      }
      return;
    }
    const { u, v, asp } = toUv(e, r);
    if (applyPointerMove(s.ptr, u, v, asp, e.pointerId, e.pointerType, e.buttons, performance.now(), s.animate)) {
      s.dirty = true;
      schedule();
    }
  };

  const onLeave = () => {
    if (applyPointerLeave(s.ptr, s.animate)) {
      s.dirty = true;
      schedule();
    }
  };

  target.addEventListener('pointerdown', onDown, { passive: true });
  target.addEventListener('pointerenter', onEnter, { passive: true });
  target.addEventListener('pointermove', onMove, { passive: true });
  target.addEventListener('pointerleave', onLeave, { passive: true });

  return () => {
    unbindWin();
    target.removeEventListener('pointerdown', onDown);
    target.removeEventListener('pointerenter', onEnter);
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerleave', onLeave);
  };
}

const readColors = (css: CSSStyleDeclaration) =>
  [0, 1, 2, 3, 4].map((i) => parseColor(css.getPropertyValue(`--g${i}`)));
const readIntensity = (css: CSSStyleDeclaration) => parseFloat(css.getPropertyValue('--g-intensity')) || 1;

export function mountMesh(
  host: HTMLElement,
  opts: { scrim: number; scrimPx: number; animate: boolean; full?: boolean; target?: HTMLElement | null },
): MeshHandle | null {
  initRenderer();
  if (rendererState === 'failed') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'ambient-canvas';
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  // Read layout & computed styles BEFORE mutating the DOM (host.prepend) to avoid forced reflow.
  const css = getComputedStyle(host);
  const initialRect = host.getBoundingClientRect();
  const s: Surface = {
    host,
    target: opts.target ?? host.parentElement ?? host,
    canvas,
    ctx,
    scrim: opts.scrim,
    scrimPx: opts.scrimPx,
    full: opts.full ?? false,
    colors: readColors(css),
    fade: null,
    intensity: readIntensity(css),
    time: 7 + Math.random() * 40, // each surface starts at its own point in the loop
    w: 0,
    h: 0,
    end: 0,
    animate: opts.animate,
    onscreen: true,
    dirty: true,
    ready: false,
    lastRender: 0,
    rect: null,
    ptr: createInteractionState(),
    unbindPointer: null,
  };
  measure(s, initialRect);
  s.unbindPointer = bindSurfacePointer(s);
  host.prepend(canvas);
  surfaces.add(s);
  byHost.set(host, s);
  observers();
  io?.observe(host);
  ro?.observe(host);
  schedule();

  let dead = false;
  return {
    setAnimate(next) {
      s.animate = next;
      if (!next) {
        resetInteractionState(s.ptr);
        if (s.fade) {
          s.colors = s.fade.to;
          s.fade = null;
        }
      }
      s.dirty = true;
      schedule();
    },
    refreshLook() {
      if (dead) return;
      const css = getComputedStyle(host);
      const to = readColors(css);
      s.intensity = readIntensity(css);
      if (s.animate && s.onscreen && pageVisible()) {
        // Swirl state is untouched, so a finger mid-drag keeps flowing through the change.
        s.fade = { from: s.colors, to, start: performance.now() };
      } else {
        s.fade = null;
        s.colors = to;
      }
      s.dirty = true;
      schedule();
    },
    destroy() {
      if (dead) return;
      dead = true;
      s.unbindPointer?.();
      s.unbindPointer = null;
      surfaces.delete(s);
      byHost.delete(host);
      io?.unobserve(host);
      ro?.unobserve(host);
      canvas.remove();
    },
  };
}
