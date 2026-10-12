/**
 * Wrap an async task so that it runs **one call at a time, and only for the
 * newest input**.
 *
 * While a call is running, later calls wait — and each new one replaces the one
 * waiting, which resolves to `undefined` without ever having run. So however
 * fast the inputs arrive, at most one task is in flight and at most one is
 * queued, and the last input always gets its answer.
 *
 * `undefined` therefore means "superseded: a newer call will answer", which is
 * different from the task failing — that still rejects, for its own caller only.
 */
export function latestOnly<I, O>(
  task: (input: I) => Promise<O>,
): (input: I) => Promise<O | undefined> {
  let running = false;
  let waiting:
    | { input: I; resolve: (output: O | undefined) => void; reject: (err: unknown) => void }
    | undefined;

  function pump(): void {
    const next = waiting;
    if (!next) {
      running = false;
      return;
    }
    waiting = undefined;
    running = true;
    // A task that throws instead of returning a rejected promise must fail its
    // own call and nothing else — left uncaught here it would leave `running`
    // set for good, and every later call waiting on a run that never ends.
    let result: Promise<O>;
    try {
      result = task(next.input);
    } catch (err) {
      result = Promise.reject(err);
    }
    result.then(next.resolve, next.reject).finally(pump);
  }

  return (input) =>
    new Promise<O | undefined>((resolve, reject) => {
      waiting?.resolve(undefined);
      waiting = { input, resolve, reject };
      if (!running) pump();
    });
}
