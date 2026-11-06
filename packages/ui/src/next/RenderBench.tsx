import { computeTotals, type DraftDocument } from "@inevoice/core/v3";
import { CLASSIC, ls001, LS001_PAYMENTS, recordView } from "@inevoice/document";
import { applySvg, type Rect, type Rendered } from "@inevoice/render";
import "@inevoice/render/base.css";
import { useEffect, useRef, useState } from "react";
import { useRenderClient } from "../render";

/**
 * The render module's benchmark (task P2), at `#/next/bench` in development:
 * the spike's, ported. LS-001 at 26, 100 or 300 lines; 40 edits to a title
 * near the top, each measured from the edit to the frame that shows it
 * (latest-only rendering, waiting included); and a soak of 1,000 edits that
 * watches the worker's WASM memory. Only the region on screen is drawn.
 */
const SCALE = 96 / 72;

interface Sample {
  editToPaint: number;
  worker: number;
  compile: number;
  load: number;
  svg: number;
  query: number;
  apply: number;
  wasmMB: number;
  pages: number;
}

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return { median: q(0.5), p95: q(0.95), max: s[s.length - 1] ?? 0 };
}

export function RenderBench() {
  const client = useRenderClient();
  const pagesRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const doc = useRef<DraftDocument>(ls001());
  const [lines, setLines] = useState(26);
  const [status, setStatus] = useState("Starting the renderer…");
  const [results, setResults] = useState<string[]>([]);
  /** The edit being measured: resolved by the first render that includes it. */
  const pending = useRef<{ at: number; resolve: (s: Sample) => void } | undefined>(undefined);
  const last = useRef<Sample | undefined>(undefined);
  const unpainted = useRef(false);

  const windowRect = (): Rect | null => {
    const el = scrollRef.current;
    if (!el) return null;
    // A screen above and below what is visible, so a scroll lands on drawn pages.
    const top = Math.max(0, el.scrollTop / SCALE - el.clientHeight / SCALE);
    return { lo: { x: 0, y: top }, hi: { x: 1e4, y: top + (3 * el.clientHeight) / SCALE } };
  };

  const request = (editedAt = performance.now(), full = false) => {
    const totals = computeTotals(doc.current, LS001_PAYMENTS);
    const { data } = recordView(doc.current, totals, { mode: "edit" });
    client.render({ docKey: `bench-${lines}`, design: CLASSIC, data, window: windowRect(), full }, editedAt);
  };

  useEffect(() => {
    let alive = true;
    const off = client.onRendered((r: Rendered) => {
      const t = performance.now();
      const container = pagesRef.current!;
      const svg = applySvg(container, r.svg, r.diff);
      if (svg) {
        svg.style.width = `${(r.pages[0]?.width ?? 595.28) * SCALE}px`;
        svg.style.height = "auto";
      }
      const apply = performance.now() - t;
      // Measured after the frame that shows it: rAF runs before paint, a
      // task queued from it runs after (a MessageChannel, not a timer, which
      // background pages clamp).
      // A page that is not on screen runs no animation frames (and may not
      // say it is hidden): when none comes within 100 ms the time is taken
      // after the DOM apply, and the result says paint was not measured.
      const afterFrame = (f: () => void) => {
        let done = false;
        const go = () => {
          if (done) return;
          done = true;
          f();
        };
        requestAnimationFrame(go);
        setTimeout(() => {
          if (!done) {
            unpainted.current = true;
            go();
          }
        }, 100);
      };
      afterFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          const s: Sample = {
            editToPaint: performance.now() - r.editedAt,
            worker: r.timings.compile + r.timings.load + r.timings.svg + r.timings.query,
            compile: r.timings.compile,
            load: r.timings.load,
            svg: r.timings.svg,
            query: r.timings.query,
            apply,
            wasmMB: r.timings.wasmMB,
            pages: r.pages.length,
          };
          last.current = s;
          const p = pending.current;
          if (p && r.editedAt >= p.at) {
            pending.current = undefined;
            p.resolve(s);
          }
        };
        ch.port2.postMessage(0);
      });
    });
    const offErr = client.onError((m) => setStatus(`Error: ${m}`));
    void client.ready.then((t) => {
      if (!alive) return;
      setStatus(`Ready: ${Object.entries(t).map(([k, v]) => `${k} ${v.toFixed(0)} ms`).join(" · ")}`);
      request(performance.now(), true);
    });
    return () => {
      alive = false;
      off();
      offErr();
    };
  }, [client]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    doc.current = ls001({ lineCount: lines });
    void client.ready.then(() => request(performance.now(), true));
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One edit, resolved once the frame showing it has painted. */
  const edit = (k: number): Promise<Sample> =>
    new Promise((resolve) => {
      const line = doc.current.lines[5]!;
      doc.current = {
        ...doc.current,
        lines: doc.current.lines.map((l) => (l === line ? { ...l, title: `Instrumentation run 06 · edit ${k}` } : l)),
      };
      const at = performance.now();
      pending.current = { at, resolve };
      request(at);
    });

  const run = async (count: number, label: string) => {
    setStatus(`${label}: running…`);
    unpainted.current = false;
    const samples: Sample[] = [];
    let longTasks = 0;
    const observer = new PerformanceObserver((list) => (longTasks += list.getEntries().length));
    try {
      observer.observe({ type: "longtask" });
    } catch {
      /* not every engine reports long tasks */
    }
    for (let k = 0; k < count; k++) samples.push(await edit(k));
    observer.disconnect();
    const e = stats(samples.map((s) => s.editToPaint));
    const w = stats(samples.map((s) => s.worker));
    const a = stats(samples.map((s) => s.apply));
    const line =
      `${unpainted.current ? "[page not on screen: paint not measured, edit→pixels includes a 100 ms wait] " : ""}${label} · ${lines} lines, ${samples[0]!.pages} pages: edit→pixels median ${e.median.toFixed(1)} ms, ` +
      `p95 ${e.p95.toFixed(1)} ms, max ${e.max.toFixed(1)} ms · worker median ${w.median.toFixed(1)} ms · ` +
      `(compile ${stats(samples.map((s) => s.compile)).median.toFixed(1)}, load ${stats(samples.map((s) => s.load)).median.toFixed(1)}, ` +
      `svg ${stats(samples.map((s) => s.svg)).median.toFixed(1)}, query ${stats(samples.map((s) => s.query)).median.toFixed(1)}) · ` +
      `DOM apply median ${a.median.toFixed(1)} ms · long tasks ${longTasks} · WASM ` +
      `${samples[0]!.wasmMB.toFixed(0)}→${samples[samples.length - 1]!.wasmMB.toFixed(0)} MB`;
    setResults((r) => [...r, line]);
    setStatus(`${label}: done`);
    (window as unknown as { __benchResults?: string[] }).__benchResults = [
      ...((window as unknown as { __benchResults?: string[] }).__benchResults ?? []),
      line,
    ];
  };

  // Driven from the console too (and by the verification walkthrough):
  // `await __bench(300, 40)` sets the line count, then runs that many edits.
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    (window as unknown as { __bench?: (n: number, count: number) => Promise<void> }).__bench = async (n, count) => {
      setLines(n);
      await new Promise((r) => setTimeout(r, 1500));
      await runRef.current(count, `${count} edits`);
    };
  }, []);

  return (
    <div className="bench">
      <div className="bench-controls">
        <strong>Render benchmark</strong>
        {[26, 100, 300].map((n) => (
          <button key={n} type="button" className="nx-btn" aria-pressed={lines === n} onClick={() => setLines(n)}>
            {n} lines
          </button>
        ))}
        <button type="button" className="nx-btn" onClick={() => void run(40, "40 edits")}>
          Run 40 edits
        </button>
        <button type="button" className="nx-btn" onClick={() => void run(1000, "Soak, 1,000 edits")}>
          Soak 1,000
        </button>
        <span role="status">{status}</span>
      </div>
      <ol className="bench-results">
        {results.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ol>
      <div className="bench-scroll" ref={scrollRef} onScroll={() => request()}>
        <div className="bench-pages" ref={pagesRef} />
      </div>
    </div>
  );
}
