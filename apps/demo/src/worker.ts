import {
  ENDPOINTS,
  LEVELS,
  MESSAGES,
  SERVICES,
  TOTAL_ROWS,
  computeLatencyMs,
  computeLevelId,
  computeMessageId,
  computeStatus,
  computeTimestampMs,
  hash32,
  type QueryRequestMsg,
  type QueryResponseMsg,
  type ReadyMsg,
  type SortColumn,
  type SortDir,
} from './protocol.js';

// Columnar TypedArray storage (~21 MB total for 1,000,000 rows).
const tInit0 = performance.now();
const timestamps = new Float64Array(TOTAL_ROWS);
const latencies = new Float32Array(TOTAL_ROWS);
const levelIds = new Uint8Array(TOTAL_ROWS);
const serviceIds = new Uint8Array(TOTAL_ROWS);
const statusCodes = new Uint16Array(TOTAL_ROWS);
const messageIds = new Uint8Array(TOTAL_ROWS);
const endpointIds = new Uint8Array(TOTAL_ROWS);

for (let i = 0; i < TOTAL_ROWS; i++) {
  const lvl = computeLevelId(i);
  levelIds[i] = lvl;
  serviceIds[i] = hash32(i + 53) % SERVICES.length;
  endpointIds[i] = hash32(i + 409) % ENDPOINTS.length;
  statusCodes[i] = computeStatus(i, lvl);
  latencies[i] = computeLatencyMs(i, lvl);
  messageIds[i] = computeMessageId(i, lvl);
  timestamps[i] = computeTimestampMs(i);
}

const initMs = Math.round((performance.now() - tInit0) * 10) / 10;
const indexBytes =
  timestamps.byteLength +
  latencies.byteLength +
  levelIds.byteLength +
  serviceIds.byteLength +
  statusCodes.byteLength +
  messageIds.byteLength +
  endpointIds.byteLength;

// Precomputed lowercase lookup tables for fast match tests without per-row allocations.
const LEVELS_LC = LEVELS.map((s) => s.toLowerCase());
const SERVICES_LC = SERVICES.map((s) => s.toLowerCase());
const MESSAGES_LC = MESSAGES.map((s) => s.toLowerCase());
const ENDPOINTS_LC = ENDPOINTS.map((s) => s.toLowerCase());

// Reusable scratch buffer so repeated queries avoid re-allocating 4MB unnecessarily.
const scratch = new Uint32Array(TOTAL_ROWS);

let latestSeq = 0;

const ready: ReadyMsg = {
  type: 'ready',
  totalCount: TOTAL_ROWS,
  initMs,
  indexBytes,
};
self.postMessage(ready);

function parseQuery(raw: string): { matcher: (i: number) => boolean; error: string | null } {
  const q = raw.trim();
  if (q.length === 0) {
    return { matcher: () => true, error: null };
  }

  // `/pattern/flags` syntax for regex search.
  if (q.length >= 2 && q.startsWith('/')) {
    const lastSlash = q.lastIndexOf('/');
    if (lastSlash > 0) {
      const pattern = q.slice(1, lastSlash);
      const flags = q.slice(lastSlash + 1).replace(/[gy]/g, '');
      try {
        const re = new RegExp(pattern, flags || 'i');
        // Precompute boolean lookup tables over the small string enums!
        const lvlHit = Uint8Array.from(LEVELS, (s) => (re.test(s) ? 1 : 0));
        const svcHit = Uint8Array.from(SERVICES, (s) => (re.test(s) ? 1 : 0));
        const msgHit = Uint8Array.from(MESSAGES, (s) => (re.test(s) ? 1 : 0));
        const epHit = Uint8Array.from(ENDPOINTS, (s) => (re.test(s) ? 1 : 0));
        const statusHit = new Uint8Array(600);
        for (const c of [200, 201, 204, 304, 400, 401, 403, 404, 429, 500, 502, 503, 504]) {
          statusHit[c] = re.test(String(c)) ? 1 : 0;
        }
        return {
          matcher: (i) =>
            lvlHit[levelIds[i]!] === 1 ||
            svcHit[serviceIds[i]!] === 1 ||
            msgHit[messageIds[i]!] === 1 ||
            epHit[endpointIds[i]!] === 1 ||
            statusHit[statusCodes[i]!] === 1,
          error: null,
        };
      } catch (err) {
        return {
          matcher: () => false,
          error: err instanceof Error ? err.message : 'Invalid regular expression',
        };
      }
    }
  }

  // Multi-token AND substring search over precomputed enum bitmasks + row id/status.
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const perToken = tokens.map((tok) => {
    const lvlHit = Uint8Array.from(LEVELS_LC, (s) => (s.includes(tok) ? 1 : 0));
    const svcHit = Uint8Array.from(SERVICES_LC, (s) => (s.includes(tok) ? 1 : 0));
    const msgHit = Uint8Array.from(MESSAGES_LC, (s) => (s.includes(tok) ? 1 : 0));
    const epHit = Uint8Array.from(ENDPOINTS_LC, (s) => (s.includes(tok) ? 1 : 0));
    const isNum = /^\d+$/.test(tok);
    const statusHit = new Uint8Array(600);
    if (isNum) {
      for (const c of [200, 201, 204, 304, 400, 401, 403, 404, 429, 500, 502, 503, 504]) {
        statusHit[c] = String(c).includes(tok) ? 1 : 0;
      }
    }
    const idTarget = isNum ? Number(tok) : -1;
    return { lvlHit, svcHit, msgHit, epHit, statusHit, isNum, idTarget };
  });

  return {
    matcher: (i) => {
      for (let t = 0; t < perToken.length; t++) {
        const tk = perToken[t]!;
        if (
          tk.lvlHit[levelIds[i]!] === 1 ||
          tk.svcHit[serviceIds[i]!] === 1 ||
          tk.msgHit[messageIds[i]!] === 1 ||
          tk.epHit[endpointIds[i]!] === 1 ||
          (tk.isNum && (tk.statusHit[statusCodes[i]!] === 1 || i + 1 === tk.idTarget))
        ) {
          continue;
        }
        return false;
      }
      return true;
    },
    error: null,
  };
}

/**
 * Counting-sort fast paths for categorical/integer columns (O(N), ~15ms on 1M rows!),
 * falling back to native TypedArray.sort for float latency.
 */
function sortIndices(view: Uint32Array, sortCol: SortColumn, sortDir: SortDir): void {
  const n = view.length;
  if (n <= 1) return;
  const asc = sortDir === 'asc';

  if (sortCol === 'id' || sortCol === 'timestamp') {
    if (!asc) view.reverse();
    return;
  }

  if (sortCol === 'level' || sortCol === 'service' || sortCol === 'message' || sortCol === 'status') {
    let keys: Uint8Array | Uint16Array;
    let buckets: number;
    if (sortCol === 'level') {
      keys = levelIds;
      buckets = LEVELS.length;
    } else if (sortCol === 'service') {
      keys = serviceIds;
      buckets = SERVICES.length;
    } else if (sortCol === 'message') {
      keys = messageIds;
      buckets = MESSAGES.length;
    } else {
      keys = statusCodes;
      buckets = 600;
    }
    const counts = new Uint32Array(buckets);
    for (let i = 0; i < n; i++) counts[keys[view[i]!]!] = (counts[keys[view[i]!]!] ?? 0) + 1;
    const offsets = new Uint32Array(buckets);
    let acc = 0;
    if (asc) {
      for (let b = 0; b < buckets; b++) {
        offsets[b] = acc;
        acc += counts[b] ?? 0;
      }
    } else {
      for (let b = buckets - 1; b >= 0; b--) {
        offsets[b] = acc;
        acc += counts[b] ?? 0;
      }
    }
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const id = view[i]!;
      const k = keys[id]!;
      const pos = offsets[k]!;
      out[pos] = id;
      offsets[k] = pos + 1;
    }
    view.set(out);
    return;
  }

  // Float latency sort on 1M rows.
  const mul = asc ? 1 : -1;
  view.sort((a, b) => {
    const diff = (latencies[a]! - latencies[b]!) * mul;
    return diff !== 0 ? diff : a - b;
  });
}

self.addEventListener('message', (event: MessageEvent<QueryRequestMsg>) => {
  const msg = event.data;
  if (!msg || typeof msg.seq !== 'number') return;
  latestSeq = msg.seq;

  const t0 = performance.now();
  const { matcher, error } = parseQuery(msg.query);

  let matched = 0;
  if (error) {
    matched = 0;
  } else if (msg.query.trim().length === 0) {
    for (let i = 0; i < TOTAL_ROWS; i++) scratch[i] = i;
    matched = TOTAL_ROWS;
  } else {
    for (let i = 0; i < TOTAL_ROWS; i++) {
      if (matcher(i)) {
        scratch[matched++] = i;
      }
    }
  }

  if (msg.seq !== latestSeq) return;

  // Copy matched slice into an exact-sized transferable Uint32Array.
  const result = new Uint32Array(matched);
  if (matched > 0) {
    result.set(scratch.subarray(0, matched));
    sortIndices(result, msg.sortCol, msg.sortDir);
  }

  if (msg.seq !== latestSeq) return;

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
  const response: QueryResponseMsg = {
    seq: msg.seq,
    indices: result,
    matchedCount: matched,
    totalCount: TOTAL_ROWS,
    elapsedMs,
    regexError: error,
    initMs,
  };
  (self as unknown as Worker).postMessage(response, [result.buffer]);
});
