type Waiter = { priority: number; seq: number; resolve: () => void; reject: (e: Error) => void; deadline: number };

export class LimiterTimeout extends Error {
  constructor() {
    super('rate limit wait exceeded the deadline');
  }
}

/**
 * Sliding-window limiter with priorities. Lower number goes first, so a customer
 * waiting for a booking always overtakes background polling.
 */
export class RateLimiter {
  private sent: number[] = [];
  private queue: Waiter[] = [];
  private seq = 0;
  private pausedUntil = 0;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly max: number,
    private readonly windowMs = 60_000,
  ) {}

  acquire(priority = 5, deadline = Infinity): Promise<void> {
    return new Promise((resolve, reject) => {
      this.queue.push({ priority, seq: this.seq++, resolve, reject, deadline });
      this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      this.pump();
    });
  }

  /** The server told us to wait (429 with Retry-After). */
  pause(ms: number) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
    this.pump();
  }

  private pump() {
    clearTimeout(this.timer);
    const now = Date.now();
    this.sent = this.sent.filter((t) => t > now - this.windowMs);
    this.queue = this.queue.filter((w) => {
      if (w.deadline > now) return true;
      w.reject(new LimiterTimeout());
      return false;
    });
    while (this.queue.length && now >= this.pausedUntil && this.sent.length < this.max) {
      this.sent.push(now);
      this.queue.shift()!.resolve();
    }
    if (!this.queue.length) return;
    const windowFree = this.sent.length >= this.max ? this.sent[0]! + this.windowMs : 0;
    const nextDeadline = Math.min(...this.queue.map((w) => w.deadline));
    const at = Math.min(Math.max(this.pausedUntil, windowFree, now + 5), nextDeadline);
    this.timer = setTimeout(() => this.pump(), Math.max(5, at - now));
    this.timer.unref?.();
  }
}
