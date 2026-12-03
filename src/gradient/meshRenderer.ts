/**
 * Lazy chunk: ONE WebGL context for every gradient surface in the app.
 *
 * Each <Ambient> gets a small 2D canvas. A single offscreen WebGL canvas runs the shader once
 * per visible surface (at that surface's size and settings) and copies the result into its 2D
 * canvas, all from one rAF loop capped at 30 fps. Surfaces render at half CSS resolution: the
 * field is soft, so the upscale is invisible. Grain and streaks are static CSS on top.
 */
export interface MeshHandle {
  setAnimate(animate: boolean): void;
  destroy(): void;
}

const SCALE = 0.5; // canvas px per CSS px
const MAX_W = 480;
const FRAME_MS = 1000 / 30;
const SPEED = 1.1; // shader seconds per real second (~2x faster drift, full drift ~10s)

const VERT = `attribute vec2 a;varying vec2 vUv;void main(){vUv=a*.5+.5;gl_Position=vec4(a,0.,1.);}`;

/* scripts/gradient-contrast.cjs mirrors this shader to check text contrast; keep them in step. */
const FRAG = `precision mediump float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uScrim;
uniform float uEnd;       // fraction of the width that carries text
uniform float uIntensity; // 1 bold, < 1 subtle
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

  // Domain warp: three octaves of sines give the liquid S-curves.
  vec2 q = p;
  q += 0.30 * vec2(sin(q.y * 2.1 + t * 0.31), cos(q.x * 1.7 - t * 0.23));
  q += 0.20 * vec2(sin(q.y * 3.3 - t * 0.27 + 1.7), cos(q.x * 2.9 + t * 0.19 + 0.4));
  q += 0.10 * vec2(sin(q.y * 5.1 + t * 0.37), cos(q.x * 4.3 - t * 0.29));

  // Dark on the left, flowing to the light colour on the right, with wavy band edges.
  // On narrow surfaces the colour starts after the text zone.
  float shift = max(0.0, uEnd - 0.42);
  float v = (uv.x - shift) / (1.0 - shift) * 1.02 - 0.06
    + 0.20 * sin(q.y * 2.6 + q.x * 0.8 + t * 0.25)
    + 0.10 * sin((q.x + q.y) * 3.1 - t * 0.20);
  vec3 col = ramp(v);

  // A soft glowing band along one contour.
  float band = exp(-pow((v - 0.66) * 6.0, 2.0));
  col = mix(col, uC3, band * 0.18);

  // Deep pockets drifting through the field.
  float pocket = smoothstep(0.35, 0.95, (0.5 + 0.5 * sin(q.x * 3.3 + t * 0.17)) * (0.5 + 0.5 * sin(q.y * 2.7 - t * 0.13 + 2.0)));
  col = mix(col, uC4, pocket * 0.55);

  // Subtle: the same field, pulled back towards the palette's deep tone.
  vec3 deep = mix(uC0, uC1, 0.35);
  col = mix(deep, col, uIntensity);

  // Text zone: deepen at full strength, then release.
  col = mix(col, deep, uScrim * (1.0 - smoothstep(uEnd * 0.92, uEnd + 0.16, uv.x)));

  gl_FragColor = vec4(col, 1.0);
}`;

type Vec3 = [number, number, number];

function parseColor(raw: string): Vec3 {
  const s = raw.trim().replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(s)) return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Vec3;
  return [0, 0, 0];
}

interface Surface {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scrim: number;
  scrimPx: number;
  colors: Vec3[];
  intensity: number;
  time: number;
  w: number;
  h: number;
  end: number;
  animate: boolean;
  onscreen: boolean;
  dirty: boolean; // needs one still frame
}

interface Renderer {
  gl: WebGLRenderingContext;
  canvas: HTMLCanvasElement;
  u: Record<string, WebGLUniformLocation | null>;
}

let renderer: Renderer | null = null;
let rendererState: 'idle' | 'linking' | 'ready' | 'failed' = 'idle';
const surfaces = new Set<Surface>();
let raf = 0;
let last = 0;
let io: IntersectionObserver | null = null;
let ro: ResizeObserver | null = null;
const byHost = new Map<Element, Surface>();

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
    for (const name of ['uRes', 'uTime', 'uScrim', 'uEnd', 'uIntensity', 'uC0', 'uC1', 'uC2', 'uC3', 'uC4']) {
      u[name] = gl.getUniformLocation(prog, name);
    }
    renderer = { gl, canvas, u };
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

/** No WebGL (or a lost context): drop every 2D canvas so the CSS mesh underneath shows. */
function fail() {
  rendererState = 'failed';
  renderer = null;
  for (const s of surfaces) s.canvas.remove();
}

function render(s: Surface) {
  if (!renderer) return;
  const { gl, canvas, u } = renderer;
  if (canvas.width !== s.w || canvas.height !== s.h) {
    canvas.width = s.w;
    canvas.height = s.h;
  }
  gl.viewport(0, 0, s.w, s.h);
  gl.uniform2f(u.uRes, s.w, s.h);
  gl.uniform1f(u.uTime, s.time);
  gl.uniform1f(u.uScrim, s.scrim);
  gl.uniform1f(u.uEnd, s.end);
  gl.uniform1f(u.uIntensity, s.intensity);
  s.colors.forEach((c, i) => gl.uniform3fv(u[`uC${i}`], c));
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // Same task as the draw, so the drawing buffer is still intact.
  s.ctx.drawImage(canvas, 0, 0);
  s.dirty = false;
  if (!s.canvas.classList.contains('is-ready')) s.canvas.classList.add('is-ready');
}

const pageVisible = () => document.visibilityState === 'visible';
const moving = (s: Surface) => s.animate && s.onscreen && pageVisible();

function schedule() {
  if (raf || rendererState !== 'ready') return;
  let needed = false;
  for (const s of surfaces) if (s.dirty || moving(s)) needed = true;
  if (!needed) return;
  last = 0;
  raf = requestAnimationFrame(tick);
}

function tick(now: number) {
  raf = 0;
  if (!renderer) return;
  const dt = last ? now - last : FRAME_MS;
  const step = dt >= FRAME_MS;
  if (step) last = now;
  let again = false;
  for (const s of surfaces) {
    if (moving(s)) {
      again = true;
      if (step) {
        s.time += (Math.min(dt, 100) / 1000) * SPEED;
        render(s);
      }
    } else if (s.dirty && s.w) {
      render(s);
    }
  }
  if (again) raf = requestAnimationFrame(tick);
}

function measure(s: Surface) {
  const r = s.host.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const w = Math.max(32, Math.min(MAX_W, Math.round(r.width * SCALE)));
  const h = Math.max(16, Math.round((w * r.height) / r.width));
  s.end = s.scrim > 0 ? Math.min(0.9, s.scrimPx / r.width) : 0;
  if (s.w !== w || s.h !== h) {
    s.w = w;
    s.h = h;
    s.canvas.width = w;
    s.canvas.height = h;
  }
  s.dirty = true;
}

function observers() {
  if (!io && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = byHost.get(e.target);
        if (s) s.onscreen = e.isIntersecting;
      }
      schedule();
    });
    document.addEventListener('visibilitychange', schedule);
  }
  if (!ro && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const s = byHost.get(e.target);
        if (s) measure(s);
      }
      schedule();
    });
  }
}

export function mountMesh(
  host: HTMLElement,
  opts: { scrim: number; scrimPx: number; animate: boolean },
): MeshHandle | null {
  initRenderer();
  if (rendererState === 'failed') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'ambient-canvas';
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const css = getComputedStyle(host);
  const s: Surface = {
    host,
    canvas,
    ctx,
    scrim: opts.scrim,
    scrimPx: opts.scrimPx,
    colors: [0, 1, 2, 3, 4].map((i) => parseColor(css.getPropertyValue(`--g${i}`))),
    intensity: parseFloat(css.getPropertyValue('--g-intensity')) || 1,
    time: 7 + Math.random() * 40, // each surface starts at its own point in the loop
    w: 0,
    h: 0,
    end: 0,
    animate: opts.animate,
    onscreen: true,
    dirty: true,
  };
  host.prepend(canvas);
  surfaces.add(s);
  byHost.set(host, s);
  observers();
  io?.observe(host);
  ro?.observe(host);
  measure(s);
  schedule();

  let dead = false;
  return {
    setAnimate(next) {
      s.animate = next;
      s.dirty = true;
      schedule();
    },
    destroy() {
      if (dead) return;
      dead = true;
      surfaces.delete(s);
      byHost.delete(host);
      io?.unobserve(host);
      ro?.unobserve(host);
      canvas.remove();
    },
  };
}
