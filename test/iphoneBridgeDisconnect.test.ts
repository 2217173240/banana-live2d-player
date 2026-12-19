import assert from 'node:assert/strict';
import { test } from 'vitest';
import { IPhoneVtsTracker, createDefaultTrackingConfig } from '../src/tracking.ts';

class MockEventSource {
  static instances: MockEventSource[] = [];
  public readyState = 1;
  private listeners = new Map<string, Array<(ev: unknown) => void>>();

  constructor(public readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  emit(type: string, data?: unknown): void {
    const ev =
      data === undefined ? {} : { data: typeof data === 'string' ? data : JSON.stringify(data) };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(ev);
    }
  }

  close(): void {
    this.readyState = 2;
  }
}

function makeStatus(connected: boolean, receiving = connected) {
  return {
    connected,
    receiving,
    iphoneIp: '192.168.1.50',
    iphonePort: 21412,
    listenPort: 11125,
    pps: receiving ? 60 : 0,
    pcIps: ['192.168.1.10'],
    lastError: null,
  };
}

function makePacket(hotkey = -1) {
  return {
    timestamp: Date.now(),
    hotkey,
    faceFound: true,
    rotation: { x: 10, y: 5, z: 0 },
    position: { x: 0, y: 0, z: -2 },
    eyeLeft: { x: 0, y: 0, z: 0 },
    eyeRight: { x: 0, y: 0, z: 0 },
    blendShapes: { jawOpen: 0.4 },
  };
}

async function withMockBrowser(
  fetchImpl: typeof fetch,
  fn: () => Promise<void> | void
): Promise<void> {
  const prevWindow = globalThis.window;
  const prevEventSource = globalThis.EventSource;
  const prevFetch = globalThis.fetch;
  MockEventSource.instances = [];
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'EventSource', {
    value: MockEventSource,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'fetch', {
    value: fetchImpl,
    configurable: true,
    writable: true,
  });
  try {
    await fn();
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    if (prevEventSource === undefined) delete (globalThis as Record<string, unknown>).EventSource;
    else
      Object.defineProperty(globalThis, 'EventSource', {
        value: prevEventSource,
        configurable: true,
        writable: true,
      });
    if (prevFetch === undefined) delete (globalThis as Record<string, unknown>).fetch;
    else
      Object.defineProperty(globalThis, 'fetch', {
        value: prevFetch,
        configurable: true,
        writable: true,
      });
  }
}

test('IPhoneVtsTracker ignores stray tracking packets and hotkeys while disconnected', async () => {
  await withMockBrowser(
    () =>
      Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      ),
    () => {
      const tracker = new IPhoneVtsTracker();
      const hotkeys: number[] = [];
      tracker.subscribe({ onHotkey: (h) => hotkeys.push(h) });
      const es = MockEventSource.instances[0];
      es.emit('tracking', makePacket(2));
      assert.deepEqual(hotkeys, []);
      assert.equal(tracker.getStatus().connected, false);
      assert.equal(tracker.step(createDefaultTrackingConfig()).params, null);
    }
  );
});

test('IPhoneVtsTracker transitions to disconnected on EventSource error without spamming callbacks', async () => {
  await withMockBrowser(
    () =>
      Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      ),
    () => {
      const tracker = new IPhoneVtsTracker();
      const statuses: boolean[] = [];
      tracker.subscribe({ onStatus: (st) => statuses.push(st.connected) });
      const es = MockEventSource.instances[0];
      es.emit('status', makeStatus(true, true));
      es.emit('error');
      es.emit('error');
      assert.deepEqual(statuses, [true, false]);
      assert.equal(tracker.getStatus().connected, false);
    }
  );
});

test('IPhoneVtsTracker disconnectPhone resets state offline, ignores stale status, and reconnects cleanly', async () => {
  let resolveDisconnect: ((res: Response) => void) | null = null;
  await withMockBrowser(
    (url) => {
      if (String(url).includes('/disconnect')) {
        return new Promise<Response>((resolve) => {
          resolveDisconnect = resolve;
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, status: makeStatus(true, false) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    },
    async () => {
      const tracker = new IPhoneVtsTracker();
      tracker.subscribe({});
      const es1 = MockEventSource.instances[0];
      es1.emit('status', makeStatus(true, true));

      const disconnectPromise = tracker.disconnectPhone();
      // Stale connected SSE status during in-flight disconnect must be ignored
      es1.emit('status', makeStatus(true, true));
      assert.equal(tracker.getStatus().connected, false);

      // Simulate closed EventSource before fast reconnect
      es1.readyState = 2;
      const connectedStatus = await tracker.connectPhone('192.168.1.50', 21412);
      assert.equal(connectedStatus.connected, true);
      assert.equal(MockEventSource.instances.length, 2);

      // Late disconnect response must not overwrite newer connectPhone() status
      resolveDisconnect?.(
        new Response(JSON.stringify({ ok: true, status: makeStatus(false, false) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
      await disconnectPromise;
      assert.equal(tracker.getStatus().connected, true);
    }
  );
});
