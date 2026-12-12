// Per-user limits for test instances, the same ones the shared preview
// service applies per address (cmd/openharness/main.go): at most 2 running
// instances (starting a third closes the oldest), 30 starts and 120 messages
// an hour. Each instance also stops an hour after it started, however busy
// it is (PreviewBox enforces that; here it stops counting). Pure functions over a small state object, so they can be tested
// without Cloudflare; the Limits Durable Object stores the state.

export const LIMITS = {
  instances: 2,
  startsPerHour: 30,
  messagesPerHour: 120,
  // An instance nobody has used for this long is gone (the container stops).
  idleMs: 30 * 60 * 1000,
  // No instance runs longer than this, however busy.
  lifetimeMs: 60 * 60 * 1000,
};

const HOUR = 60 * 60 * 1000;

// `started` is missing in state saved before the lifetime limit existed.
export type Instance = { id: string; lastUsed: number; started?: number };
export type State = { instances: Instance[]; starts: number[]; messages: number[] };

export function emptyState(): State {
  return { instances: [], starts: [], messages: [] };
}

function prune(s: State, now: number): State {
  return {
    instances: s.instances.filter((i) => now - i.lastUsed < LIMITS.idleMs && !expired(i.started ?? i.lastUsed, now)),
    starts: s.starts.filter((t) => now - t < HOUR),
    messages: s.messages.filter((t) => now - t < HOUR),
  };
}

// Whether an instance that started at `started` has reached its lifetime.
export function expired(started: number, now: number): boolean {
  return now - started >= LIMITS.lifetimeMs;
}

// Seconds until the oldest timestamp leaves the hour window.
function retryAfter(times: number[], now: number): number {
  const oldest = Math.min(...times);
  return Math.max(1, Math.ceil((oldest + HOUR - now) / 1000));
}

export type StartResult =
  | { ok: true; state: State; evict: string[] }
  | { ok: false; state: State; retryAfter: number };

export function start(prev: State, id: string, now: number): StartResult {
  const s = prune(prev, now);
  if (s.starts.length >= LIMITS.startsPerHour) {
    return { ok: false, state: s, retryAfter: retryAfter(s.starts, now) };
  }
  const byAge = [...s.instances].sort((a, b) => a.lastUsed - b.lastUsed);
  const evict: string[] = [];
  while (byAge.length >= LIMITS.instances) evict.push(byAge.shift()!.id);
  return {
    ok: true,
    evict,
    state: { instances: [...byAge, { id, lastUsed: now, started: now }], starts: [...s.starts, now], messages: s.messages },
  };
}

// The instance did not start after all: it no longer counts as running.
export function forget(prev: State, id: string): State {
  return { ...prev, instances: prev.instances.filter((i) => i.id !== id) };
}

export type UseResult =
  | { ok: true; state: State }
  | { ok: false; state: State; retryAfter: number }
  | { ok: false; state: State; notFound: true };

// A request to an instance; `message` for POSTs (chat turns). Only the
// caller's own running instances can be used: an ID is not a key, so
// someone else's ID (from a shared screenshot or network log) is "not
// found", exactly like an expired one.
export function use(prev: State, id: string, message: boolean, now: number): UseResult {
  const s = prune(prev, now);
  if (!s.instances.some((i) => i.id === id)) {
    return { ok: false, state: s, notFound: true };
  }
  if (message && s.messages.length >= LIMITS.messagesPerHour) {
    return { ok: false, state: s, retryAfter: retryAfter(s.messages, now) };
  }
  return {
    ok: true,
    state: {
      instances: s.instances.map((i) => (i.id === id ? { ...i, lastUsed: now } : i)),
      starts: s.starts,
      messages: message ? [...s.messages, now] : s.messages,
    },
  };
}
