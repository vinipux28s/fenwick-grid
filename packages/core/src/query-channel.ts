/** Minimal structural type of a `Worker` (or `MessagePort`). */
export interface WorkerLike {
  /** Post a message and optional transferable objects to the worker. */
  postMessage(message: unknown, transfer: Transferable[]): void;
  /** Subscribe to incoming `message` events from the worker. */
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  /** Unsubscribe a previously registered `message` event listener. */
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  /** Optional `MessagePort.start()` hook invoked automatically so browser ports do not deadlock. */
  start?(): void;
}

interface FaultEventTarget {
  addEventListener(type: string, listener: (event: { type?: string }) => void): void;
  removeEventListener(type: string, listener: (event: { type?: string }) => void): void;
}

/** Every request/response carries a monotonically increasing sequence id. */
export interface Sequenced {
  /** Monotonic sequence identifier used to discard stale responses. */
  seq: number;
}

/**
 * Latest-wins request channel over a Worker or MessagePort.
 *
 * Each `request` gets a new sequence id. Issuing a newer request immediately
 * resolves all older pending requests with `null` (superseded), and any late
 * response whose `seq` is not the latest is dropped — so results from earlier
 * keystrokes can never overwrite newer ones.
 *
 * Responses typically carry a Transferable `Uint32Array`; the worker should
 * post it with `postMessage(msg, [indices.buffer])` for a zero-copy handoff.
 */
export class LatestQueryChannel<Req extends object, Res extends Sequenced> {
  private seq = 0;
  private readonly pending = new Map<number, (value: Res | null) => void>();
  private _discarded = 0;
  private disposed = false;
  private readonly worker: WorkerLike;

  /**
   * Create a latest-wins channel wrapping `worker`.
   *
   * @param worker - Worker or `MessagePort`-compatible transport.
   */
  constructor(worker: WorkerLike) {
    this.worker = worker;
    this.worker.addEventListener('message', this.onMessage);
    const target = this.worker as WorkerLike & FaultEventTarget;
    if ('onerror' in target) target.addEventListener('error', this.onError);
    if ('onmessageerror' in target) target.addEventListener('messageerror', this.onError);
    if (typeof this.worker.start === 'function') {
      this.worker.start();
    }
  }

  /** Sequence id of the most recent request. */
  get latestSeq(): number {
    return this.seq;
  }

  /** Number of superseded requests dropped so far. */
  get discarded(): number {
    return this._discarded;
  }

  /** Whether `dispose()` has been called on this channel. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Send a request; resolves with the response, or `null` if superseded, disposed, or faulted.
   *
   * @param payload - Message payload to send (a `seq` field is attached automatically).
   * @param transfer - Optional transferable objects (e.g. `ArrayBuffer`) for zero-copy handoff.
   * @returns The matching worker response, or `null` if a newer request superseded it or the channel disposed.
   */
  request(payload: Req, transfer: Transferable[] = []): Promise<Res | null> {
    if (this.disposed) return Promise.resolve(null);
    const seq = ++this.seq;
    for (const [oldSeq, resolve] of this.pending) {
      this.pending.delete(oldSeq);
      this._discarded++;
      resolve(null);
    }
    return new Promise<Res | null>((resolve, reject) => {
      this.pending.set(seq, resolve);
      try {
        this.worker.postMessage({ ...payload, seq }, transfer);
      } catch (err) {
        this.pending.delete(seq);
        reject(err);
      }
    });
  }

  /** Detach listeners and resolve all pending promises with `null`. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener('message', this.onMessage);
    const target = this.worker as WorkerLike & FaultEventTarget;
    if ('onerror' in target) target.removeEventListener('error', this.onError);
    if ('onmessageerror' in target) target.removeEventListener('messageerror', this.onError);
    for (const resolve of this.pending.values()) resolve(null);
    this.pending.clear();
  }

  private readonly onMessage = (event: MessageEvent): void => {
    if (this.disposed) return;
    const data = event.data as Partial<Sequenced> | null;
    if (!data || typeof data.seq !== 'number') return;
    const resolve = this.pending.get(data.seq);
    if (!resolve) return;
    this.pending.delete(data.seq);
    if (data.seq !== this.seq) {
      this._discarded++;
      resolve(null);
      return;
    }
    resolve(data as Res);
  };

  private readonly onError = (event: { type?: string }): void => {
    if (this.disposed || !event) return;
    if (event.type !== 'error' && event.type !== 'messageerror') return;
    for (const [oldSeq, resolve] of this.pending) {
      this.pending.delete(oldSeq);
      resolve(null);
    }
  };
}
