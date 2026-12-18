import { describe, expect, it } from 'vitest';
import { LatestQueryChannel, type WorkerLike } from '../src/query-channel.js';

class FakeWorker implements WorkerLike {
  sent: Array<{ msg: { seq: number; q: string }; transfer: Transferable[] }> = [];
  private listeners = new Set<(e: MessageEvent) => void>();
  postMessage(message: unknown, transfer: Transferable[]): void {
    this.sent.push({ msg: message as { seq: number; q: string }, transfer });
  }
  addEventListener(_t: 'message', l: (e: MessageEvent) => void): void {
    this.listeners.add(l);
  }
  removeEventListener(_t: 'message', l: (e: MessageEvent) => void): void {
    this.listeners.delete(l);
  }
  reply(data: unknown): void {
    for (const l of this.listeners) l({ data } as MessageEvent);
  }
}

describe('LatestQueryChannel', () => {
  it('discards stale responses from earlier keystrokes', async () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number; n: number }>(w);
    const a = ch.request({ q: 'e' });
    const b = ch.request({ q: 'er' });
    const c = ch.request({ q: 'err' });
    expect(w.sent.map((s) => s.msg.seq)).toEqual([1, 2, 3]);
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    w.reply({ seq: 1, n: 100 }); // late, stale
    w.reply({ seq: 3, n: 7 });
    expect(await c).toEqual({ seq: 3, n: 7 });
    expect(ch.discarded).toBe(3);
    expect(ch.latestSeq).toBe(3);
    ch.dispose();
  });

  it('passes transfer lists through', async () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number; indices: Uint32Array }>(w);
    const buf = new ArrayBuffer(8);
    const p = ch.request({ q: 'x' }, [buf]);
    expect(w.sent[0]!.transfer[0]).toBe(buf);
    const indices = new Uint32Array([3, 1, 2]);
    w.reply({ seq: 1, indices });
    expect((await p)!.indices).toBe(indices);
  });

  it('ignores foreign messages', () => {
    const w = new FakeWorker();
    const ch = new LatestQueryChannel<{ q: string }, { seq: number }>(w);
    w.reply(null);
    w.reply({ type: 'ready' });
    expect(ch.discarded).toBe(0);
  });
});
