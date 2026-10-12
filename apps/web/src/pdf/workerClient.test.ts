import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorkerClient,
  type JobReply,
  type JobRequest,
  type SpawnWorker,
  type WorkerPort,
} from "./workerClient";

type TestJobs = {
  double: { input: number; output: number };
  shout: { input: string; output: string };
};

/** A worker that records what it was sent and replies only when the test says so. */
function fakeWorkers() {
  const workers: Array<{
    received: Array<JobRequest<TestJobs>>;
    closed: boolean;
    reply: (reply: JobReply) => void;
    crash: (message: string) => void;
  }> = [];

  const spawn: SpawnWorker = (onMessage, onError) => {
    const worker = {
      received: [] as Array<JobRequest<TestJobs>>,
      closed: false,
      reply: (reply: JobReply) => onMessage(reply),
      crash: (message: string) => onError(message),
    };
    workers.push(worker);
    const port: WorkerPort = {
      post: (message) => worker.received.push(message as JobRequest<TestJobs>),
      close: () => {
        worker.closed = true;
      },
    };
    return port;
  };
  return { workers, spawn };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createWorkerClient", () => {
  it("starts no worker until the first call, and then only one", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    expect(workers).toHaveLength(0);

    const a = client.call("double", 2);
    const b = client.call("shout", "hi");
    expect(workers).toHaveLength(1);
    expect(workers[0]!.received.map((r) => [r.kind, r.input])).toEqual([
      ["double", 2],
      ["shout", "hi"],
    ]);

    workers[0]!.reply({ id: workers[0]!.received[0]!.id, ok: true, output: 4 });
    workers[0]!.reply({ id: workers[0]!.received[1]!.id, ok: true, output: "HI" });
    expect(await a).toBe(4);
    expect(await b).toBe("HI");
  });

  it("routes each reply to its own call, whatever order they come back in", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    const first = client.call("double", 1);
    const second = client.call("double", 2);
    const [r1, r2] = workers[0]!.received;

    workers[0]!.reply({ id: r2!.id, ok: true, output: 4 });
    workers[0]!.reply({ id: r1!.id, ok: true, output: 2 });
    expect(await first).toBe(2);
    expect(await second).toBe(4);
  });

  it("rejects a call with the worker's own error message", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    const call = client.call("double", 1);
    workers[0]!.reply({ id: workers[0]!.received[0]!.id, ok: false, error: "No PDF was supplied" });
    await expect(call).rejects.toThrow("No PDF was supplied");
  });

  it("rejects everything in flight when the worker dies, and starts a new one next time", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    const a = client.call("double", 1);
    const b = client.call("double", 2);

    workers[0]!.crash("Failed to load the worker script");
    await expect(a).rejects.toThrow("Failed to load the worker script");
    await expect(b).rejects.toThrow("Failed to load the worker script");
    expect(workers[0]!.closed).toBe(true);

    const c = client.call("double", 3);
    expect(workers).toHaveLength(2);
    workers[1]!.reply({ id: workers[1]!.received[0]!.id, ok: true, output: 6 });
    expect(await c).toBe(6);
  });

  it("shuts the worker down once it has been idle, and not before", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });

    const a = client.call("double", 1);
    vi.advanceTimersByTime(5000);
    expect(workers[0]!.closed, "busy workers are not idle").toBe(false);

    workers[0]!.reply({ id: workers[0]!.received[0]!.id, ok: true, output: 2 });
    await a;
    vi.advanceTimersByTime(999);
    expect(workers[0]!.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(workers[0]!.closed).toBe(true);
  });

  it("keeps the worker when another call arrives inside the idle window", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });

    const a = client.call("double", 1);
    workers[0]!.reply({ id: workers[0]!.received[0]!.id, ok: true, output: 2 });
    await a;
    vi.advanceTimersByTime(900);

    const b = client.call("double", 2);
    vi.advanceTimersByTime(900);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.closed).toBe(false);

    workers[0]!.reply({ id: workers[0]!.received[1]!.id, ok: true, output: 4 });
    expect(await b).toBe(4);
  });

  it("starts a new worker for a call made after an idle shutdown", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    const a = client.call("double", 1);
    workers[0]!.reply({ id: workers[0]!.received[0]!.id, ok: true, output: 2 });
    await a;
    vi.advanceTimersByTime(1000);

    const b = client.call("double", 2);
    expect(workers).toHaveLength(2);
    workers[1]!.reply({ id: workers[1]!.received[0]!.id, ok: true, output: 4 });
    expect(await b).toBe(4);
  });

  it("ignores a late reply for a call it has already given up on", async () => {
    const { workers, spawn } = fakeWorkers();
    const client = createWorkerClient<TestJobs>(spawn, { idleMs: 1000 });
    const a = client.call("double", 1);
    const id = workers[0]!.received[0]!.id;
    client.dispose();
    await expect(a).rejects.toThrow(/shut down/);
    expect(() => workers[0]!.reply({ id, ok: true, output: 2 })).not.toThrow();
  });
});
