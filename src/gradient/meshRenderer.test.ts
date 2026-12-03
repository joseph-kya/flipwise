// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  applyPointerDown,
  applyPointerLeave,
  applyPointerMove,
  applyPointerUp,
  createInteractionState,
  isInteractiveTarget,
  lookFadeProgress,
  mixColors,
  mountMesh,
  needsFastFrame,
  stepInteraction,
} from './meshRenderer';

describe('gradient fluid pointer interaction', () => {
  it('responds immediately on pointerdown, swirls on drag, and eases back over ~1-1.5s without snapping', () => {
    const st = createInteractionState();
    expect(needsFastFrame(st)).toBe(false);

    // Press at (0.3, 0.5)
    expect(applyPointerDown(st, 0.3, 0.5, 1, 100, true)).toBe(true);
    expect(st.touch).toBeGreaterThanOrEqual(0.6);
    expect(st.ripple).toBeGreaterThan(0);
    expect(needsFastFrame(st)).toBe(true);

    // Drag right & slightly up over 4 frames (~16ms each)
    let now = 100;
    for (let i = 1; i <= 4; i++) {
      now += 16;
      expect(applyPointerMove(st, 0.3 + i * 0.1, 0.5 + i * 0.03, 2.0, 1, 'touch', 1, now, true)).toBe(true);
      stepInteraction(st, 0.016);
    }
    expect(st.px).toBeCloseTo(0.7, 5);
    expect(st.flowX).toBeGreaterThan(0.5);
    expect(st.flowY).toBeGreaterThan(0.05);
    expect(needsFastFrame(st)).toBe(true);

    // Release -> stays smooth (no instant snap to 0) and settles cleanly within ~1.0-1.6s
    expect(applyPointerUp(st, 1, true, false)).toBe(true);
    expect(st.active).toBe(false);
    expect(st.flowX).toBeGreaterThan(0.5); // no snap on release

    // After 250ms, still visibly easing back (fast 60fps loop still active)
    for (let i = 0; i < 15; i++) stepInteraction(st, 1 / 60);
    expect(st.touch).toBeGreaterThan(0.2);
    expect(needsFastFrame(st)).toBe(true);

    // Simulate up to 2.0s total and check settle time is in [0.9s, 2.0s]
    let elapsed = 15 / 60;
    while (needsFastFrame(st) && elapsed < 3.0) {
      stepInteraction(st, 1 / 60);
      elapsed += 1 / 60;
    }
    expect(elapsed).toBeGreaterThanOrEqual(0.95);
    expect(elapsed).toBeLessThanOrEqual(2.1);
    expect(needsFastFrame(st)).toBe(false);
    expect(st.touch).toBe(0);
    expect(st.flowX).toBe(0);
    expect(st.flowY).toBe(0);
    expect(st.ripple).toBe(0);
  });

  it('ignores secondary pointers (multi-touch) while one finger owns the surface', () => {
    const st = createInteractionState();
    expect(applyPointerDown(st, 0.2, 0.5, 1, 100, true)).toBe(true);
    expect(applyPointerDown(st, 0.8, 0.5, 2, 110, true)).toBe(false);
    expect(applyPointerMove(st, 0.9, 0.5, 2, 2, 'touch', 1, 120, true)).toBe(false);
    expect(st.px).toBeCloseTo(0.2, 5);
    expect(applyPointerUp(st, 2, true)).toBe(false);
    expect(st.active).toBe(true);
    expect(applyPointerUp(st, 1, true)).toBe(true);
    expect(st.active).toBe(false);
  });

  it('handles desktop mouse hover lightly and drops back to 30fps when parked', () => {
    const st = createInteractionState();
    expect(applyPointerMove(st, 0.4, 0.5, 2.0, 1, 'mouse', 0, 100, true)).toBe(true);
    expect(st.hovering).toBe(true);
    expect(st.active).toBe(false);
    expect(st.touchTarget).toBeCloseTo(0.34, 2);

    // Glide across
    expect(applyPointerMove(st, 0.55, 0.55, 2.0, 1, 'mouse', 0, 116, true)).toBe(true);
    expect(Math.hypot(st.flowX, st.flowY)).toBeGreaterThan(0.05);
    expect(Math.hypot(st.flowX, st.flowY)).toBeLessThanOrEqual(0.56);
    expect(needsFastFrame(st)).toBe(true);

    // Park the cursor: flow relaxes and fast-frame cap drops back to 30fps while still hovering
    for (let i = 0; i < 90; i++) stepInteraction(st, 1 / 60);
    expect(st.hovering).toBe(true);
    expect(needsFastFrame(st)).toBe(false);

    // Leave eases touch smoothly back to 0
    expect(applyPointerLeave(st, true)).toBe(true);
    expect(st.hovering).toBe(false);
    expect(needsFastFrame(st)).toBe(true);
    for (let i = 0; i < 120; i++) stepInteraction(st, 1 / 60);
    expect(st.touch).toBe(0);
    expect(needsFastFrame(st)).toBe(false);
  });

  it('produces no swirl or animation loop in still / reduced-motion mode', () => {
    const st = createInteractionState();
    expect(applyPointerDown(st, 0.5, 0.5, 1, 100, false)).toBe(true);
    expect(st.stillHighlight).toBe(1);
    expect(st.flowX).toBe(0);
    expect(st.flowY).toBe(0);
    expect(st.ripple).toBe(0);
    expect(st.touch).toBe(0);
    // Moving in still mode is a no-op
    expect(applyPointerMove(st, 0.7, 0.6, 2.0, 1, 'touch', 1, 116, false)).toBe(false);
    expect(st.flowX).toBe(0);
    expect(applyPointerUp(st, 1, false)).toBe(true);
    expect(st.stillHighlight).toBe(0);
  });

  it('keeps per-surface pointer state completely isolated', () => {
    const a = createInteractionState();
    const b = createInteractionState();
    applyPointerDown(a, 0.25, 0.5, 1, 100, true);
    applyPointerMove(a, 0.65, 0.5, 2.0, 1, 'touch', 1, 120, true);
    expect(a.flowX).toBeGreaterThan(0.5);
    expect(b.flowX).toBe(0);
    expect(b.touch).toBe(0);
    expect(needsFastFrame(b)).toBe(false);
  });

  it('skips interactive children so buttons, links, and controls on top of gradients are never hijacked', () => {
    const root = document.createElement('section');
    root.innerHTML = `
      <div class="due-row">
        <div class="due-figure">42</div>
        <a href="#/study" class="btn"><span class="btn-label">Study</span></a>
        <button type="button" class="btn">Options</button>
      </div>
    `;
    const fig = root.querySelector('.due-figure')!;
    const linkSpan = root.querySelector('.btn-label')!;
    const btn = root.querySelector('button')!;

    expect(isInteractiveTarget(fig, root)).toBe(false);
    expect(isInteractiveTarget(root, root)).toBe(false);
    expect(isInteractiveTarget(linkSpan, root)).toBe(true);
    expect(isInteractiveTarget(btn, root)).toBe(true);
  });

  it('activates a surface via explicit opts.target on a non-interactive div and ignores buttons', () => {
    const uniforms = new Map<string, number>();
    const glStub = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      TRIANGLES: 0x0004,
      createProgram: () => ({}),
      createShader: () => ({}),
      shaderSource: () => undefined,
      compileShader: () => undefined,
      attachShader: () => undefined,
      linkProgram: () => undefined,
      getExtension: () => null,
      getProgramParameter: () => true,
      useProgram: () => undefined,
      createBuffer: () => ({}),
      bindBuffer: () => undefined,
      bufferData: () => undefined,
      getAttribLocation: () => 0,
      enableVertexAttribArray: () => undefined,
      vertexAttribPointer: () => undefined,
      getUniformLocation: (_p: unknown, name: string) => name,
      viewport: () => undefined,
      uniform1f: (loc: string | null, v: number) => {
        if (loc) uniforms.set(loc, v);
      },
      uniform2f: () => undefined,
      uniform3fv: () => undefined,
      drawArrays: () => undefined,
    };
    const ctx2dStub = { drawImage: () => undefined };
    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(((kind: string) => (kind === 'webgl' ? glStub : ctx2dStub)) as never);

    let rafId = 0;
    const rafQueue: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return ++rafId;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const flushRaf = (now: number) => {
      const batch = rafQueue.splice(0);
      for (const cb of batch) cb(now);
    };

    const root = document.createElement('div');
    const stage = document.createElement('div');
    const host = document.createElement('div');
    const contentDiv = document.createElement('div');
    const btn = document.createElement('button');
    stage.append(host);
    root.append(stage, contentDiv, btn);
    document.body.append(root);

    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 390,
      bottom: 844,
      width: 390,
      height: 844,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const handle = mountMesh(host, { scrim: 0, scrimPx: 0, animate: true, target: root });
    expect(handle).not.toBeNull();
    // Finish WebGL init + first render
    flushRaf(16);
    flushRaf(60);
    expect(uniforms.get('uTouch')).toBe(0);

    const dispatchDown = (el: HTMLElement, pointerId: number) => {
      const ev = new Event('pointerdown', { bubbles: true });
      Object.assign(ev, { pointerId, pointerType: 'touch', button: 0, clientX: 180, clientY: 400 });
      el.dispatchEvent(ev);
    };

    // Tapping a <button> inside target must NOT activate swirl
    dispatchDown(btn, 1);
    flushRaf(100);
    expect(uniforms.get('uTouch')).toBe(0);

    // Tapping a <div> inside target (outside host.parentElement) MUST activate swirl
    dispatchDown(contentDiv, 2);
    flushRaf(140);
    expect(uniforms.get('uTouch')).toBeGreaterThan(0.5);

    handle!.destroy();
    root.remove();
    getCtxSpy.mockRestore();
    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  });
});

describe('palette crossfade', () => {
  it('eases out from the old palette to the new one in ~420ms and lands exactly', () => {
    expect(lookFadeProgress(0)).toBe(0);
    expect(lookFadeProgress(105)).toBeGreaterThan(0.5); // most of the change lands early
    expect(lookFadeProgress(420)).toBe(1);
    expect(lookFadeProgress(9999)).toBe(1);
    expect(lookFadeProgress(-5)).toBe(0);
    const from: [number, number, number][] = [[0, 0, 0], [1, 1, 1]];
    const to: [number, number, number][] = [[1, 0.5, 0], [0, 0, 0]];
    expect(mixColors(from, to, 0)).toEqual(from);
    expect(mixColors(from, to, 1)).toEqual(to);
    expect(mixColors(from, to, 0.5)).toEqual([[0.5, 0.25, 0], [0.5, 0.5, 0.5]]);
  });
});
