/**
 * Best-effort limits that protect the free AI quota: per visitor (6 questions a minute) and
 * per server instance (300 a day). In memory, so they reset when an instance is recycled; a
 * hard cap would need shared storage, which this demo deliberately doesn't use.
 */
const perIp = new Map<string, number[]>();
let day = "";
let today = 0;

export function allow(ip: string, now = Date.now()): { ok: true } | { ok: false; message: string; retryAfter: number } {
  const d = new Date(now).toISOString().slice(0, 10);
  if (d !== day) {
    day = d;
    today = 0;
  }
  if (today >= 300) return { ok: false, message: "This demo has answered its share of questions today. Try the samples, or come back tomorrow.", retryAfter: 3600 };
  const recent = (perIp.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 6) return { ok: false, message: "That's a lot of questions in a minute. Give it a few seconds.", retryAfter: Math.ceil((60_000 - (now - recent[0]!)) / 1000) };
  recent.push(now);
  perIp.set(ip, recent);
  today++;
  if (perIp.size > 5000) perIp.clear();
  return { ok: true };
}
