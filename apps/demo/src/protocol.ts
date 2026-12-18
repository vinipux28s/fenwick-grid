export const TOTAL_ROWS = 1_000_000;
export const BASE_TIME_MS = Date.UTC(2026, 11, 18, 12, 0, 0);

export type SortColumn = 'id' | 'timestamp' | 'level' | 'service' | 'status' | 'latency' | 'message';
export type SortDir = 'asc' | 'desc';

export const LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'] as const;
export type LogLevel = (typeof LEVELS)[number];

export const SERVICES = [
  'edge-proxy',
  'auth-svc',
  'billing-api',
  'ingest-core',
  'search-idx',
  'query-gw',
  'notify-bus',
  'cache-shard',
  'ledger-db',
  'telemetry-rx',
] as const;

export const ENDPOINTS = [
  'POST /v2/events/batch',
  'GET /v1/users/session',
  'POST /v1/invoices/settle',
  'GET /v2/search/query',
  'PUT /v1/tokens/rotate',
  'GET /health/ready',
  'POST /v1/webhooks/dispatch',
  'DELETE /v1/cache/prefix',
  'GET /v3/ledger/balance',
  'POST /v1/spans/flush',
] as const;

export const MESSAGES = [
  'request completed within SLO budget',
  'cache hit served from regional shard',
  'token signature verified via JWKS cache',
  'downstream retry succeeded on attempt 2',
  'circuit breaker half-open probe passed',
  'upstream connection pool near saturation',
  'rate limit window approaching threshold',
  'database read replica lag elevated',
  'upstream timeout waiting for response headers',
  'JWT refresh rejected: expired session nonce',
  'payload checksum mismatch during ingest',
  'unhandled panic recovered by worker supervisor',
] as const;

export const STATUS_CODES = [200, 200, 200, 201, 204, 304, 400, 401, 403, 404, 429, 500, 502, 503, 504] as const;
export const REGIONS = ['eu-central-1', 'eu-west-1', 'us-east-1', 'us-west-2', 'ap-southeast-1'] as const;

export interface RowRecord {
  id: number;
  timestampMs: number;
  levelId: number;
  serviceId: number;
  status: number;
  latencyMs: number;
  messageId: number;
  endpointId: number;
  regionId: number;
  traceId: string;
}

/** Fast deterministic 32-bit integer hash (splitmix-style avalanche). */
export function hash32(x: number): number {
  let h = x | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Deterministic level distribution (mostly INFO/DEBUG, realistic tail of WARN/ERROR/FATAL). */
export function computeLevelId(id: number): number {
  const r = hash32(id + 17) % 1000;
  if (r < 60) return 0; // TRACE
  if (r < 230) return 1; // DEBUG
  if (r < 760) return 2; // INFO
  if (r < 900) return 3; // WARN
  if (r < 988) return 4; // ERROR
  return 5; // FATAL
}

/** Deterministic status code correlated with log level. */
export function computeStatus(id: number, levelId: number): number {
  const h = hash32(id + 101);
  if (levelId === 5) return 500 + (h % 2 === 0 ? 0 : 3);
  if (levelId === 4) {
    const errCodes = [400, 401, 403, 404, 429, 500, 502, 503, 504];
    return errCodes[h % errCodes.length] as number;
  }
  if (levelId === 3) {
    const warnCodes = [200, 304, 400, 404, 429];
    return warnCodes[h % warnCodes.length] as number;
  }
  const okCodes = [200, 200, 200, 200, 201, 204, 304];
  return okCodes[h % okCodes.length] as number;
}

/** Deterministic latency correlated with log level (sub-ms to multi-second spikes). */
export function computeLatencyMs(id: number, levelId: number): number {
  const h = hash32(id + 239);
  const norm = (h & 0xffff) / 65536;
  const skewed = norm * norm;
  if (levelId === 5) return Math.round((850 + skewed * 4200) * 10) / 10;
  if (levelId === 4) return Math.round((140 + skewed * 2400) * 10) / 10;
  if (levelId === 3) return Math.round((35 + skewed * 520) * 10) / 10;
  return Math.round((1.2 + skewed * 95) * 10) / 10;
}

export function computeMessageId(id: number, levelId: number): number {
  const h = hash32(id + 353);
  if (levelId <= 2) return h % 5;
  if (levelId === 3) return 5 + (h % 3);
  if (levelId === 4) return 8 + (h % 3);
  return 10 + (h % 2);
}

export function computeTimestampMs(id: number): number {
  // Ordered with slight realistic jitter across ~3.5 hours for 1M rows.
  return BASE_TIME_MS + id * 12 + (hash32(id + 7) % 10);
}

export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  const mil = String(d.getUTCMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${mil}`;
}

export function getRow(id: number): RowRecord {
  const levelId = computeLevelId(id);
  const serviceId = hash32(id + 53) % SERVICES.length;
  const endpointId = hash32(id + 409) % ENDPOINTS.length;
  const regionId = hash32(id + 521) % REGIONS.length;
  const traceHex = hash32(id + 613).toString(16).padStart(8, '0');
  const spanHex = hash32(id + 701).toString(16).padStart(8, '0');
  return {
    id,
    timestampMs: computeTimestampMs(id),
    levelId,
    serviceId,
    status: computeStatus(id, levelId),
    latencyMs: computeLatencyMs(id, levelId),
    messageId: computeMessageId(id, levelId),
    endpointId,
    regionId,
    traceId: `${traceHex}${spanHex}`,
  };
}

/** Expandable variable-height JSON payload / stack trace for a row. */
export function formatRowPayload(row: RowRecord): string {
  const level = LEVELS[row.levelId] as string;
  const service = SERVICES[row.serviceId] as string;
  const endpoint = ENDPOINTS[row.endpointId] as string;
  const region = REGIONS[row.regionId] as string;
  const message = MESSAGES[row.messageId] as string;
  const obj: Record<string, unknown> = {
    row: row.id + 1,
    ts: new Date(row.timestampMs).toISOString(),
    level,
    service,
    region,
    endpoint,
    status: row.status,
    latency_ms: row.latencyMs,
    trace_id: row.traceId,
    message,
  };
  if (row.levelId >= 4) {
    obj.stack = [
      `Error: ${message}`,
      `  at dispatch (${service}/src/handler.ts:${42 + (row.id % 180)}:${8 + (row.id % 40)})`,
      `  at RetryPolicy.execute (core/resilience.ts:118:19)`,
      `  at processTicksAndRejections (node:internal/process/task_queues:95:5)`,
    ];
  } else if (row.id % 3 === 0) {
    obj.tags = {
      retry: row.levelId === 3 ? 1 : 0,
      cache: row.status === 304 ? 'hit' : 'miss',
      pod: `${service}-${(row.id % 9) + 1}`,
    };
  }
  return JSON.stringify(obj, null, 2);
}

// ---------------- Worker protocol ----------------

export interface QueryRequest {
  query: string;
  sortCol: SortColumn;
  sortDir: SortDir;
}

export interface QueryRequestMsg extends QueryRequest {
  seq: number;
}

export interface QueryResponseMsg {
  seq: number;
  indices: Uint32Array;
  matchedCount: number;
  totalCount: number;
  elapsedMs: number;
  regexError: string | null;
  initMs: number;
}

export interface ReadyMsg {
  type: 'ready';
  totalCount: number;
  initMs: number;
  indexBytes: number;
}
