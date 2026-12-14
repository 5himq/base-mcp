/**
 * 終了時の実行中書き込み完了待ち（判定75）。
 *
 * SIGTERM/SIGINT/stdin終了で即座に process.exit すると、実行中の書き込み
 * （APIへのPOST/PUT/DELETE）が途中で切れて結果不明になる。書き込み呼び出しを
 * 追跡し、終了時はタイムアウト付きで完了を待つ。
 */
export class InFlightWrites {
  private pending = new Set<Promise<unknown>>();
  private waiters: Array<() => void> = [];

  get count(): number {
    return this.pending.size;
  }

  /** 書き込みPromiseを追跡する（元のPromiseをそのまま返す）。 */
  track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    const done = () => {
      this.pending.delete(promise);
      if (this.pending.size === 0) {
        for (const wake of this.waiters.splice(0)) wake();
      }
    };
    promise.then(done, done);
    return promise;
  }

  /**
   * 実行中書き込みが無くなるまで待つ。timeoutMs以内に終われば true、
   * タイムアウトしたら false（呼び出し側はそのまま終了してよい）。
   */
  async wait(timeoutMs: number): Promise<boolean> {
    if (this.pending.size === 0) return true;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    });
    const drained = new Promise<boolean>((resolve) => {
      const check = () => {
        if (this.pending.size === 0) resolve(true);
        else this.waiters.push(check);
      };
      check();
    });
    const result = await Promise.race([drained, timedOut]);
    if (timer) clearTimeout(timer);
    return result;
  }
}

/** クライアントの書き込みメソッド（post/put/delete）を追跡対象に包む。 */
export function trackClientWrites<T extends object>(client: T, tracker: InFlightWrites): T {
  const c = client as Record<string, unknown>;
  for (const method of ["post", "put", "delete"] as const) {
    const original = c[method];
    if (typeof original !== "function") continue;
    c[method] = (...args: unknown[]) => tracker.track((original as (...a: unknown[]) => Promise<unknown>).apply(client, args));
  }
  return client;
}
