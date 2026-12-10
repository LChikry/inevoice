import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from "electron";
import { IPC } from "../shared/bridge";
import type { LibraryStatus, Outcome } from "../shared/library";
import { FromUtilitySchema, type Request, type ToUtility } from "../shared/messages";

/**
 * The utility process that hosts the engine, as main sees it: started,
 * given each window's port, restarted when it dies, stopped on quit. Main
 * brokers ports only — no engine message passes through it: each window
 * gets one end of a `MessageChannelMain`, the utility process the other.
 */
export class EngineHost {
  private child: UtilityProcess | undefined;
  private running: Promise<void> | undefined;
  private stopping = false;
  /** The windows connected: each gets a port to every engine started from now on. */
  private readonly windows = new Set<WebContents>();
  /** When the last starts happened: an engine dying again and again is not restarted forever. */
  private readonly starts: number[] = [];
  private failure: string | undefined;
  /** The utility process's last word on snapshots and the issued-PDF folder. */
  private lastStatus: LibraryStatus | undefined;
  private readonly statusListeners = new Set<(status: LibraryStatus) => void>();
  /** Requests sent and not answered, by id: answered with a failure if the process dies first. */
  private readonly pending = new Map<number, (outcome: Outcome) => void>();
  private requestSeq = 0;

  constructor(
    private readonly options: {
      entry: string;
      library: string;
      /** The snapshots folder. */
      snapshots: string;
      /** The issued-PDF folder chosen, read at every start. */
      pdfFolder: () => string | null;
      appVersion: string;
      languages: () => string[];
      log: (message: string) => void;
    },
  ) {}

  /** The latest status, once the utility process has sent one. */
  get status(): LibraryStatus | undefined {
    return this.lastStatus;
  }

  onStatus(listener: (status: LibraryStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => void this.statusListeners.delete(listener);
  }

  /** Sends `request` to the utility process; resolves with its answer (a failure if it is not running or dies first). */
  request(request: Request): Promise<Outcome> {
    const child = this.child;
    if (!child || this.stopping) return Promise.resolve({ ok: false, message: this.failure ?? "The engine is not running" });
    const id = ++this.requestSeq;
    return new Promise<Outcome>((resolve) => {
      this.pending.set(id, resolve);
      child.postMessage({ type: "request", id, request } satisfies ToUtility);
    });
  }

  /** Starts the utility process (once; again after a crash). */
  start(): void {
    if (this.child || this.stopping) return;
    const now = Date.now();
    this.starts.push(now);
    while (this.starts.length > 0 && now - this.starts[0]! > 60_000) this.starts.shift();
    if (this.starts.length > 3) {
      this.fail("The engine stopped three times in a minute. Quit Inevoice and open it again; your data is as it was at the last change it saved.");
      return;
    }
    const child = utilityProcess.fork(this.options.entry, [], { serviceName: "Inevoice engine", stdio: "pipe" });
    this.child = child;
    const forward = (stream: NodeJS.ReadableStream | null, level: string) =>
      stream?.on("data", (chunk: Buffer) => {
        for (const line of chunk.toString("utf8").split("\n")) if (line.trim()) this.options.log(`[utility${level}] ${line}`);
      });
    forward(child.stdout, "");
    forward(child.stderr, " stderr");
    child.on("message", (raw: unknown) => {
      const parsed = FromUtilitySchema.safeParse(raw);
      if (!parsed.success) {
        this.options.log(`dropped an invalid message from the utility process: ${parsed.error.message}`);
        return;
      }
      const m = parsed.data;
      switch (m.type) {
        case "ready":
          this.options.log(`engine ${m.engine} serving ${this.options.library}`);
          return;
        case "failed":
          this.options.log(`the engine could not open the library: ${m.message}`);
          return;
        case "stopped":
          this.options.log("engine stopped: every write landed, the library is closed");
          return;
        case "status":
          this.lastStatus = m.status;
          for (const l of this.statusListeners) l(m.status);
          return;
        case "answer": {
          const resolve = this.pending.get(m.id);
          this.pending.delete(m.id);
          resolve?.(m.outcome);
          return;
        }
      }
    });
    let exited!: () => void;
    this.running = new Promise<void>((resolve) => (exited = resolve));
    child.on("exit", (code) => {
      this.child = undefined;
      exited();
      for (const resolve of this.pending.values()) resolve({ ok: false, message: "The engine stopped before it answered. Try again." });
      this.pending.clear();
      if (this.stopping) return;
      // Not asked to stop: it crashed or was killed. Start again; every window
      // gets a port to the new engine, and its views resend what was unanswered.
      this.options.log(`the utility process exited (code ${code}); starting it again`);
      this.start();
      for (const wc of this.windows) this.connect(wc);
    });
    this.post({
      type: "start",
      library: this.options.library,
      snapshots: this.options.snapshots,
      pdfFolder: this.options.pdfFolder(),
      appVersion: this.options.appVersion,
      languages: this.options.languages(),
    });
  }

  /** Gives `contents` a port to the engine (and one to every later engine). */
  connect(contents: WebContents): void {
    if (contents.isDestroyed()) return;
    if (this.failure !== undefined) {
      contents.send(IPC.engineFailed, this.failure);
      return;
    }
    if (!this.windows.has(contents)) {
      this.windows.add(contents);
      contents.once("destroyed", () => this.windows.delete(contents));
    }
    this.start();
    if (!this.child) return;
    const { port1, port2 } = new MessageChannelMain();
    this.child.postMessage({ type: "connect" } satisfies ToUtility, [port1]);
    contents.postMessage(IPC.enginePort, null, [port2]);
  }

  /**
   * Stops the engine: it lets every write land and closes the library
   * before it exits. Killed after `timeoutMs` if it does not.
   */
  async stop(timeoutMs = 5000): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    child.postMessage({ type: "stop" } satisfies ToUtility);
    const timer = setTimeout(() => {
      this.options.log("the engine did not stop in time; ending it");
      child.kill();
    }, timeoutMs);
    await this.running;
    clearTimeout(timer);
  }

  /** Lets the engine be started again after `stop` (a library wiped in development). */
  allowRestart(): void {
    this.stopping = false;
    this.starts.length = 0;
  }

  private post(message: ToUtility): void {
    this.child?.postMessage(message);
  }

  private fail(message: string): void {
    this.failure = message;
    this.options.log(message);
    for (const wc of this.windows) if (!wc.isDestroyed()) wc.send(IPC.engineFailed, message);
  }
}
