import { describe, expect, it } from 'vitest';
import { LatestQueryChannel, type WorkerLike } from '../src/query-channel.js';

class FakeWorker implements WorkerLike {
  sent: Array<{ msg: { seq: number; q: string }; transfer: Transferable[] }> = [];
  onerror = null;
  onmessageerror = null;
  started = false;
  throwOnPost = false;
  private listeners = new Map<string, Set<(e: MessageEvent) => void>>();

  postMessage(message: unknown, transfer: Transferable[]): void {
    if (this.throwOnPost) throw new Error('DataCloneError: detached ArrayBuffer');
    this.sent.push({ msg: message as { seq: number; q: string }, transfer });
  }
  addEventListener(type: string, l: (e: MessageEvent) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(l);
  }
  removeEventListener(type: string, l: (e: MessageEvent) => void): void {
    this.listeners.get(type)?.delete(l);
  }
  start(): void {
    this.started = true;
  }
  reply(data: unknown): void {
    for (const l of this.listeners.get('message') ?? []) l({ type: 'message', data } as MessageEvent);
  }
  emitFault(type: 'error' | 'messageerror'): void {
    for (const l of this.listeners.get(type) ?? []) l({ type } as MessageEvent);
  }
}

describe('LatestQueryChannel', () => {
  it('calls MessagePort.start() when present and discards stale responses without double-counting', async () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number; n: number }>(w);
    expect(w.started).toBe(true);
    const a = ch.request({ q: 'e' });
    const b = ch.request({ q: 'er' });
    const c = ch.request({ q: 'err' });
    expect(w.sent.map((s) => s.msg.seq)).toEqual([1, 2, 3]);
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    w.reply({ seq: 1, n: 100 }); // late stale echo of already-superseded request #1
    w.reply({ seq: 3, n: 7 });
    expect(await c).toEqual({ seq: 3, n: 7 });
    // Exactly 2 requests (a and b) were superseded.
    expect(ch.discarded).toBe(2);
    expect(ch.latestSeq).toBe(3);
    ch.dispose();
    expect(ch.isDisposed).toBe(true);
  });

  it('passes transfer lists through and does not hang or post after dispose()', async () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number; indices: Uint32Array }>(w);
    const buf = new ArrayBuffer(8);
    const p = ch.request({ q: 'x' }, [buf]);
    expect(w.sent[0]!.transfer[0]).toBe(buf);
    const indices = new Uint32Array([3, 1, 2]);
    w.reply({ seq: 1, indices });
    expect((await p)!.indices).toBe(indices);

    ch.dispose();
    const postDisposeBuf = new ArrayBuffer(16);
    expect(await ch.request({ q: 'after-dispose' }, [postDisposeBuf])).toBeNull();
    expect(w.sent.length).toBe(1);
  });

  it('cleans up pending state on synchronous postMessage throws and settles on worker error', async () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number }>(w);
    w.throwOnPost = true;
    await expect(ch.request({ q: 'boom' })).rejects.toThrow('DataCloneError');
    expect(ch.discarded).toBe(0);

    w.throwOnPost = false;
    const inflight = ch.request({ q: 'crash-in-worker' });
    expect(ch.discarded).toBe(0);
    w.emitFault('error');
    expect(await inflight).toBeNull();
    const unreadable = ch.request({ q: 'bad-response' });
    w.emitFault('messageerror');
    expect(await unreadable).toBeNull();
    expect(ch.discarded).toBe(0);
  });

  it('ignores foreign messages', () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number }>(w);
    w.reply(null);
    w.reply({ type: 'ready' });
    expect(ch.discarded).toBe(0);
  });
});
