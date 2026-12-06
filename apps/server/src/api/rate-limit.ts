import type { Request, RequestHandler } from "express";

import { failure } from "./middleware";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 5000;

interface Attempt {
  failures: number;
  windowStart: number;
  blockedUntil: number;
}

const attempts = new Map<string, Attempt>();

function clientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function prune(now: number): void {
  if (attempts.size <= MAX_ENTRIES) {
    return;
  }

  for (const [key, entry] of attempts) {
    if (
      entry.blockedUntil <= now &&
      now - entry.windowStart > WINDOW_MS
    ) {
      attempts.delete(key);
    }
  }
}

/**
 * 登录失败限流：同一 IP 15 分钟内失败 5 次后锁 15 分钟。
 *
 * 仅内存实现，重启后清零；用于挡住公网慢速暴力破解。
 */
export const loginRateLimit: RequestHandler = (req, res, next) => {
  const now = Date.now();
  const entry = attempts.get(clientKey(req));

  if (entry && entry.blockedUntil > now) {
    const minutes = Math.ceil(
      (entry.blockedUntil - now) / 60000
    );

    res
      .status(429)
      .json(failure(`尝试过于频繁，请 ${minutes} 分钟后再试`));
    return;
  }

  next();
};

export function recordLoginFailure(req: Request): void {
  const now = Date.now();
  const key = clientKey(req);
  const entry = attempts.get(key) ?? {
    failures: 0,
    windowStart: now,
    blockedUntil: 0
  };

  if (now - entry.windowStart > WINDOW_MS) {
    entry.failures = 0;
    entry.windowStart = now;
  }

  entry.failures += 1;

  if (entry.failures >= MAX_FAILURES) {
    entry.blockedUntil = now + BLOCK_MS;
    entry.failures = 0;
    entry.windowStart = now;
  }

  attempts.set(key, entry);
  prune(now);
}

export function clearLoginFailures(req: Request): void {
  attempts.delete(clientKey(req));
}
