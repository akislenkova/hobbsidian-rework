/**
 * Minimal in-memory sliding-window rate limiter for routes outside Better
 * Auth's own (its rate limiter only covers its own endpoints). Same
 * single-instance tradeoff as the agent challenge store — fine for a
 * self-hosted single container.
 */
const buckets = new Map<string, number[]>();

let callsSinceSweep = 0;
const SWEEP_EVERY_N_CALLS = 200;

/**
 * Opportunistically drops buckets with no timestamps left in any
 * reasonable window, so a flood of distinct keys (e.g. spoofed
 * `x-forwarded-for` values — see clientIdentifier's caveat below) can't
 * grow this map unboundedly. Cheap and approximate on purpose: this is a
 * memory bound, not a correctness requirement, so running it every N calls
 * rather than on every call is fine.
 */
function sweepStaleBuckets(now: number): void {
  const staleBefore = now - 10 * 60_000; // nothing rate-limited here has a window anywhere near 10 minutes
  for (const [key, timestamps] of buckets) {
    if (timestamps.every((t) => t <= staleBefore)) buckets.delete(key);
  }
}

export function isRateLimited(key: string, opts: { windowMs: number; max: number }): boolean {
  const now = Date.now();
  callsSinceSweep += 1;
  if (callsSinceSweep >= SWEEP_EVERY_N_CALLS) {
    callsSinceSweep = 0;
    sweepStaleBuckets(now);
  }

  const windowStart = now - opts.windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > windowStart);
  if (timestamps.length >= opts.max) {
    buckets.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  buckets.set(key, timestamps);
  return false;
}

/**
 * Best-effort client identifier for rate-limiting unauthenticated routes.
 *
 * Trusts `x-forwarded-for` as-is, which has a real caveat: unless this app
 * sits behind a reverse proxy that overwrites (not just appends to) that
 * header, a caller can set it to an arbitrary value themselves and get a
 * fresh rate-limit bucket on every request, defeating the limit entirely.
 * This is a known, accepted gap for a self-hosted single-operator
 * deployment — closing it properly needs a trusted-proxy allowlist (only
 * trust the header when the request actually came from a known proxy
 * address), which isn't implemented here. If this app is ever deployed
 * publicly behind untrusted networks, that's the thing to add before
 * relying on these limits for anything beyond casual abuse.
 */
export function clientIdentifier(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip = forwardedFor?.split(",")[0]?.trim();
  return ip || "unknown";
}
