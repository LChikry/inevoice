/**
 * Request/response over a Web Worker, with the worker's lifetime managed.
 *
 * A worker speaks in messages; callers want `await client.call(...)`. This is
 * the piece in between, and it owns three things no caller should have to:
 *
 * - **Correlation.** Calls can overlap, so each carries an id and its reply is
 *   routed back by it.
 * - **Lifetime.** The worker is started on the first call and shut down after
 *   it has been idle for a while. The PDF worker holds a renderer and four
 *   parsed fonts; an editor nobody is typing in should not keep that alive.
 * - **Failure.** If the worker dies, everything in flight is rejected and the
 *   next call gets a new one.
 *
 * It knows nothing about PDFs. The worker is reached through a `WorkerPort`,
 * which has two adapters: a real `Worker` in the app, a fake in the tests.
 */

/** A job the worker can do: what it is given and what it gives back. */
export type Jobs = Record<string, { input: unknown; output: unknown }>;

/** What crosses to the worker — a union over the job kinds, so `kind` narrows `input`… */
export type JobRequest<J extends Jobs> = {
  [K in keyof J]: { id: number; kind: K; input: J[K]["input"] };
}[keyof J];

/** …and what comes back. */
export type JobReply =
  | { id: number; ok: true; output: unknown }
  | { id: number; ok: false; error: string };

/** The worker, as this module needs it. */
export interface WorkerPort {
  post(message: unknown): void;
  close(): void;
}

/** Start a worker, wiring its messages and its death to the two callbacks. */
export type SpawnWorker = (
  onMessage: (data: unknown) => void,
  onError: (message: string) => void,
) => WorkerPort;

export interface WorkerClient<J extends Jobs> {
  /** Run one job. Rejects with the worker's error message if the job fails. */
  call<K extends keyof J>(kind: K, input: J[K]["input"]): Promise<J[K]["output"]>;
  /** Stop the worker now, rejecting anything still in flight. */
  dispose(): void;
}

export function createWorkerClient<J extends Jobs>(
  spawn: SpawnWorker,
  options: { idleMs: number },
): WorkerClient<J> {
  let port: WorkerPort | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (output: unknown) => void; reject: (err: Error) => void }
  >();

  function stop(reason: string): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
    port?.close();
    port = undefined;
    const failed = [...pending.values()];
    pending.clear();
    for (const call of failed) call.reject(new Error(reason));
  }

  /** Nothing in flight: start the countdown to shutting the worker down. */
  function restIfIdle(): void {
    if (pending.size > 0 || !port) return;
    idleTimer = setTimeout(() => stop("The PDF worker was shut down."), options.idleMs);
  }

  function onMessage(data: unknown): void {
    const reply = data as JobReply;
    const call = pending.get(reply.id);
    if (!call) return; // a reply to something already rejected by `stop`
    pending.delete(reply.id);
    if (reply.ok) call.resolve(reply.output);
    else call.reject(new Error(reply.error));
    restIfIdle();
  }

  return {
    call(kind, input) {
      return new Promise((resolve, reject) => {
        if (idleTimer !== undefined) clearTimeout(idleTimer);
        idleTimer = undefined;
        port ??= spawn(onMessage, (message) => stop(message || "The PDF worker failed."));

        const id = nextId++;
        pending.set(id, { resolve: resolve as (output: unknown) => void, reject });
        // `kind` and `input` are correlated by this method's signature; the
        // compiler cannot see that through the generic, hence the assertion.
        port.post({ id, kind, input } as JobRequest<J>);
      });
    },
    dispose() {
      stop("The PDF worker was shut down.");
    },
  };
}
