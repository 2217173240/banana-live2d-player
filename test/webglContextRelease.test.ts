import { describe, expect, it } from 'vitest';
import {
  Live2DWebGLRenderer,
  type Live2DWebGLDisposeOptions,
  type Live2DWebGLRendererOptions,
  type RigManifest,
} from '../src/index.ts';

interface MockCanvasEvent {
  type: string;
  defaultPrevented: boolean;
  preventDefault(): void;
}

interface MockCanvas {
  width: number;
  height: number;
  getContext: (kind: string, attrs?: Record<string, unknown>) => unknown;
  addEventListener: (type: string, fn: (e: MockCanvasEvent) => void) => void;
  removeEventListener: (type: string, fn: (e: MockCanvasEvent) => void) => void;
  dispatchEvent: (type: string) => MockCanvasEvent;
  listenerCount: (type: string) => number;
}

function createEventTargetCanvas(
  getContextImpl: (kind: string, attrs?: Record<string, unknown>) => unknown
): MockCanvas {
  const listeners = new Map<string, Set<(e: MockCanvasEvent) => void>>();
  return {
    width: 512,
    height: 512,
    getContext: getContextImpl,
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type) {
      const event: MockCanvasEvent = {
        type,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(event);
      }
      return event;
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createMockWebGL2Context(options?: {
  emitLostOnLoseContext?: boolean;
  failLinkCount?: number;
  throwOnBindUniform?: boolean;
  initiallyLost?: boolean;
}) {
  let lost = options?.initiallyLost ?? false;
  let remainingLinkFailures = options?.failLinkCount ?? 0;
  let throwOnBindUniform = options?.throwOnBindUniform ?? false;
  let canvasRef: MockCanvas | null = null;
  let nextProgramId = 0;
  let nextShaderId = 0;

  const stats = {
    programsCreated: 0,
    programsDeleted: 0,
    shadersDeleted: 0,
    loseContextCalls: 0,
    listenersAtLoseContext: null as { lost: number; restored: number } | null,
  };

  const loseContextExt = {
    loseContext() {
      stats.loseContextCalls++;
      if (canvasRef) {
        stats.listenersAtLoseContext = {
          lost: canvasRef.listenerCount('webglcontextlost'),
          restored: canvasRef.listenerCount('webglcontextrestored'),
        };
      }
      lost = true;
      if (options?.emitLostOnLoseContext && canvasRef) {
        canvasRef.dispatchEvent('webglcontextlost');
      }
    },
  };

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    TEXTURE_2D: 0x0de1,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    MAX_TEXTURE_SIZE: 0x0d33,

    isContextLost() {
      return lost;
    },
    createShader(type: number) {
      if (lost) return null;
      return { id: ++nextShaderId, type };
    },
    shaderSource() {},
    compileShader() {},
    getShaderParameter() {
      return !lost;
    },
    getShaderInfoLog() {
      return '';
    },
    deleteShader() {
      stats.shadersDeleted++;
    },
    createProgram() {
      if (lost) return null;
      stats.programsCreated++;
      return { id: ++nextProgramId };
    },
    attachShader() {},
    linkProgram() {},
    getProgramParameter() {
      if (lost) return false;
      if (remainingLinkFailures > 0) {
        remainingLinkFailures--;
        return false;
      }
      return true;
    },
    getProgramInfoLog() {
      return 'mock link failure';
    },
    useProgram() {},
    deleteProgram() {
      stats.programsDeleted++;
    },
    getUniformLocation(program: { id: number } | null, name: string) {
      if (throwOnBindUniform) {
        throwOnBindUniform = false;
        throw new Error('mock uniform bind failure');
      }
      if (lost || !program) return null;
      return { programId: program.id, name };
    },
    uniform3f() {},
    getParameter(pname: number) {
      if (pname === 0x0d3a) return new Int32Array([4096, 4096]);
      return 4096;
    },
    bindVertexArray() {},
    bindTexture() {},
    bindBuffer() {},
    deleteFramebuffer() {},
    deleteTexture() {},
    getExtension(name: string) {
      return name === 'WEBGL_lose_context' ? loseContextExt : null;
    },
  };

  return {
    gl,
    stats,
    attachCanvas(c: MockCanvas) {
      canvasRef = c;
    },
    setLost(next: boolean) {
      lost = next;
    },
    setFailLinkCount(count: number) {
      remainingLinkFailures = count;
    },
  };
}

describe('Live2DWebGLRenderer context release and restore hardening', () => {
  it('releases WebGL2 context on init failure only when releaseContextOnInitFailure is true', () => {
    for (const release of [false, true]) {
      const mock = createMockWebGL2Context({ failLinkCount: 1 });
      const canvas = createEventTargetCanvas(() => mock.gl);
      const options: Live2DWebGLRendererOptions | undefined = release
        ? { releaseContextOnInitFailure: true }
        : undefined;

      expect(
        () => new Live2DWebGLRenderer(canvas as unknown as HTMLCanvasElement, options)
      ).toThrow(/mock link failure/);
      expect(mock.stats.loseContextCalls).toBe(release ? 1 : 0);
      expect(mock.gl.isContextLost()).toBe(release);
      expect(canvas.listenerCount('webglcontextlost')).toBe(0);
      expect(canvas.listenerCount('webglcontextrestored')).toBe(0);
    }

    // Also releases when bindUniformLocations fails after program creation.
    const uniformMock = createMockWebGL2Context({ throwOnBindUniform: true });
    const uniformCanvas = createEventTargetCanvas(() => uniformMock.gl);
    expect(
      () =>
        new Live2DWebGLRenderer(uniformCanvas as unknown as HTMLCanvasElement, {
          releaseContextOnInitFailure: true,
        })
    ).toThrow(/mock uniform bind failure/);
    expect(uniformMock.stats.loseContextCalls).toBe(1);
    expect(uniformMock.gl.isContextLost()).toBe(true);
    expect(uniformCanvas.listenerCount('webglcontextlost')).toBe(0);
    expect(uniformCanvas.listenerCount('webglcontextrestored')).toBe(0);

    // Does not call loseContext if GL is already lost when init throws.
    const alreadyLostMock = createMockWebGL2Context({ initiallyLost: true });
    const alreadyLostCanvas = createEventTargetCanvas(() => alreadyLostMock.gl);
    expect(
      () =>
        new Live2DWebGLRenderer(alreadyLostCanvas as unknown as HTMLCanvasElement, {
          releaseContextOnInitFailure: true,
        })
    ).toThrow(/Failed to create shader/);
    expect(alreadyLostMock.stats.loseContextCalls).toBe(0);
  });

  it('preserves default StrictMode-safe dispose, makes dispose idempotent, and supports opt-in releaseContext', () => {
    // 1. Default dispose() and dispose({ releaseContext: false }) do NOT lose shared contexts.
    const sharedMock = createMockWebGL2Context();
    const sharedCanvas = createEventTargetCanvas((kind) => {
      expect(kind).toBe('webgl2');
      return sharedMock.gl;
    });
    sharedMock.attachCanvas(sharedCanvas);

    const sharedRenderer = new Live2DWebGLRenderer(sharedCanvas as unknown as HTMLCanvasElement);
    sharedRenderer.dispose();
    sharedRenderer.dispose(); // idempotent
    expect(sharedMock.stats.programsDeleted).toBe(1);
    expect(sharedMock.stats.loseContextCalls).toBe(0);
    expect(sharedCanvas.listenerCount('webglcontextlost')).toBe(0);
    expect(sharedCanvas.listenerCount('webglcontextrestored')).toBe(0);

    // A second mount on the same canvas still receives restore events.
    let sharedRestores = 0;
    const remounted = new Live2DWebGLRenderer(sharedCanvas as unknown as HTMLCanvasElement, {
      onContextRestored: () => {
        sharedRestores++;
      },
    });
    sharedMock.setLost(true);
    sharedCanvas.dispatchEvent('webglcontextlost');
    sharedMock.setLost(false);
    sharedCanvas.dispatchEvent('webglcontextrestored');
    expect(sharedRestores).toBe(1);
    const keepContext: Live2DWebGLDisposeOptions = { releaseContext: false };
    remounted.dispose(keepContext);
    expect(sharedMock.stats.loseContextCalls).toBe(0);

    // 2. Opt-in dispose({ releaseContext: true }) detaches listeners before calling loseContext and is idempotent.
    const actorMock = createMockWebGL2Context({ emitLostOnLoseContext: true });
    const capturedRestoreListeners: Array<(e: MockCanvasEvent) => void> = [];
    const actorCanvas = createEventTargetCanvas(() => actorMock.gl);
    const origAdd = actorCanvas.addEventListener.bind(actorCanvas);
    actorCanvas.addEventListener = (type, fn) => {
      if (type === 'webglcontextrestored') capturedRestoreListeners.push(fn);
      origAdd(type, fn);
    };
    actorMock.attachCanvas(actorCanvas);

    let restoredCalls = 0;
    const actorRenderer = new Live2DWebGLRenderer(actorCanvas as unknown as HTMLCanvasElement, {
      onContextRestored: () => {
        restoredCalls++;
      },
    });
    expect(capturedRestoreListeners).toHaveLength(1);

    const releaseOpts: Live2DWebGLDisposeOptions = { releaseContext: true };
    actorRenderer.dispose(releaseOpts);
    actorRenderer.dispose(releaseOpts);

    expect(actorMock.stats.listenersAtLoseContext).toEqual({ lost: 0, restored: 0 });
    expect(actorCanvas.listenerCount('webglcontextlost')).toBe(0);
    expect(actorCanvas.listenerCount('webglcontextrestored')).toBe(0);
    expect(actorMock.stats.programsDeleted).toBe(1);
    expect(actorMock.stats.loseContextCalls).toBe(1);
    expect(actorMock.gl.isContextLost()).toBe(true);

    // Callback reference is cleared on dispose and even a late queued restore listener invocation is ignored.
    expect(
      (actorRenderer as unknown as { onContextRestoredCallback: unknown }).onContextRestoredCallback
    ).toBeNull();
    actorMock.setLost(false);
    actorCanvas.dispatchEvent('webglcontextrestored');
    capturedRestoreListeners[0]({
      type: 'webglcontextrestored',
      defaultPrevented: false,
      preventDefault() {},
    });
    expect(restoredCalls).toBe(0);
    expect(actorMock.stats.programsCreated).toBe(1);
  });

  it('skips GL cleanup and loseContext when disposing an already-lost context', () => {
    // Lost via webglcontextlost event
    const eventLostMock = createMockWebGL2Context();
    const eventLostCanvas = createEventTargetCanvas(() => eventLostMock.gl);
    const eventLostRenderer = new Live2DWebGLRenderer(
      eventLostCanvas as unknown as HTMLCanvasElement
    );
    eventLostMock.setLost(true);
    eventLostCanvas.dispatchEvent('webglcontextlost');
    eventLostRenderer.dispose({ releaseContext: true });
    expect(eventLostMock.stats.programsDeleted).toBe(0);
    expect(eventLostMock.stats.loseContextCalls).toBe(0);

    // Lost at GL level even before webglcontextlost fires
    const rawLostMock = createMockWebGL2Context();
    const rawLostCanvas = createEventTargetCanvas(() => rawLostMock.gl);
    const rawLostRenderer = new Live2DWebGLRenderer(rawLostCanvas as unknown as HTMLCanvasElement);
    rawLostMock.setLost(true);
    rawLostRenderer.dispose({ releaseContext: true });
    expect(rawLostMock.stats.programsDeleted).toBe(0);
    expect(rawLostMock.stats.loseContextCalls).toBe(0);
  });

  it('guards spurious, lost-gl, disposed, and failing restores while preserving retry and release semantics', async () => {
    const mock = createMockWebGL2Context();
    const canvas = createEventTargetCanvas(() => mock.gl);
    mock.attachCanvas(canvas);

    let restoredCalls = 0;
    let imageLoads = 0;
    const renderer = new Live2DWebGLRenderer(canvas as unknown as HTMLCanvasElement, {
      onContextRestored: () => {
        restoredCalls++;
      },
      loadImage: async () => {
        imageLoads++;
        throw new Error('loadImage should not be called while context is lost');
      },
    });

    // 1. Spurious restore without prior loss is ignored.
    canvas.dispatchEvent('webglcontextrestored');
    expect(restoredCalls).toBe(0);
    expect(mock.stats.programsCreated).toBe(1);

    // 2. Context loss prevents default and blocks rig loads.
    mock.setLost(true);
    const lostEv = canvas.dispatchEvent('webglcontextlost');
    expect(lostEv.defaultPrevented).toBe(true);

    const dummyManifest = {
      packId: 'test',
      contentHash: '1',
      parts: [{ id: 'p', src: 'never.png' }],
    } as unknown as RigManifest;
    await renderer.loadRig(dummyManifest);
    expect(imageLoads).toBe(0);

    // 3. Restore while gl.isContextLost() is still true is ignored.
    canvas.dispatchEvent('webglcontextrestored');
    expect(restoredCalls).toBe(0);
    expect(mock.stats.programsCreated).toBe(1);

    // 4. Failed initProgramAndUniforms during restore propagates, keeps contextLost === true, and skips callback.
    mock.setLost(false);
    mock.setFailLinkCount(1);
    expect(() => canvas.dispatchEvent('webglcontextrestored')).toThrow(/mock link failure/);
    expect(restoredCalls).toBe(0);
    await renderer.loadRig(dummyManifest);
    expect(imageLoads).toBe(0);

    // 5. Subsequent valid restore retries, rebuilds program, flips contextLost = false, and fires callback.
    canvas.dispatchEvent('webglcontextrestored');
    expect(restoredCalls).toBe(1);
    expect(mock.stats.programsCreated).toBe(3);

    // 6. Duplicate restore immediately after recovery is ignored.
    canvas.dispatchEvent('webglcontextrestored');
    expect(restoredCalls).toBe(1);
    expect(mock.stats.programsCreated).toBe(3);

    renderer.dispose({ releaseContext: true });
    expect(mock.stats.loseContextCalls).toBe(1);
  });

  it('releases a live restored context when disposed immediately after a restore link failure', () => {
    const mock = createMockWebGL2Context();
    const canvas = createEventTargetCanvas(() => mock.gl);
    const renderer = new Live2DWebGLRenderer(canvas as unknown as HTMLCanvasElement);

    mock.setLost(true);
    canvas.dispatchEvent('webglcontextlost');
    mock.setLost(false);
    mock.setFailLinkCount(1);

    expect(() => canvas.dispatchEvent('webglcontextrestored')).toThrow(/mock link failure/);
    expect(mock.gl.isContextLost()).toBe(false);
    // createProgram cleaned up the failed restore program and its two shaders immediately.
    expect(mock.stats.programsDeleted).toBe(1);

    // Old handles are invalid (contextLost stayed true), so deleteProgram must be skipped on dispose,
    // while the live restored GL context itself must still be released when releaseContext: true.
    renderer.dispose({ releaseContext: true });
    renderer.dispose({ releaseContext: true });
    expect(mock.stats.programsDeleted).toBe(1);
    expect(mock.stats.loseContextCalls).toBe(1);
    expect(mock.gl.isContextLost()).toBe(true);
  });
});
