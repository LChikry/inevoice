import { formatDate, formatMoney, type CurrencyCode } from "@inevoice/core";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useCommand, useQuery } from "../engine";
import { ExportCsv } from "../sheet/ExportCsv";
import { LibraryFiles } from "./LibraryFiles";
import {
  filterRows,
  groupRows,
  registerRows,
  sortRows,
  STATUS_LABEL,
  totalsOf,
  yearsOf,
  type RegisterFilter,
  type RegisterRow,
  type RegisterSort,
  type SortKey,
} from "./register";

/**
 * **Home** is the **register**: every document as a row — number, client,
 * what it is for, dates, state, total, paid, balance — sorted by any
 * column, filtered by state, year and client, searched, optionally grouped
 * by client, with what the rows shown add up to, per currency. Built for
 * 10,000 documents (SV3): the engine sends summaries with their totals
 * computed; filtering and sorting are plain array work (`register.ts`);
 * only the rows on screen are in the DOM. "N" makes a new draft — for the
 * client filtered on, if one is.
 */

const VIEW_KEY = "inevoice.register";
const DEFAULT_FILTER: RegisterFilter = { search: "", status: "all", year: "all", client: "all" };
const DEFAULT_SORT: RegisterSort = { key: "issueDate", dir: "desc" };

interface SavedView {
  filter: RegisterFilter;
  sort: RegisterSort;
  grouped: boolean;
  scrollY: number;
}

/** The register as the user left it in this tab: filters, sort, grouping, scroll (kept across opening a document). */
function loadView(): SavedView {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<SavedView>;
      return {
        filter: { ...DEFAULT_FILTER, ...v.filter },
        sort: v.sort ?? DEFAULT_SORT,
        grouped: v.grouped === true,
        scrollY: typeof v.scrollY === "number" ? v.scrollY : 0,
      };
    }
  } catch {
    // Not kept (private mode, or a value from an older build): start plain.
  }
  return { filter: DEFAULT_FILTER, sort: DEFAULT_SORT, grouped: false, scrollY: 0 };
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type Item = { kind: "group"; name: string; count: number } | { kind: "row"; row: RegisterRow };

const COLUMNS: Array<{ key: SortKey; label: string; num?: true; className?: string }> = [
  { key: "number", label: "Number" },
  { key: "client", label: "Client" },
  { key: "issueDate", label: "Issued" },
  { key: "dueDate", label: "Due", className: "reg-wide" },
  { key: "status", label: "State" },
  { key: "total", label: "Total", num: true },
  { key: "paid", label: "Paid", num: true, className: "reg-wide" },
  { key: "balance", label: "Balance", num: true },
];

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const directory = useQuery({ type: "directory" });
  const register = useQuery({ type: "register" });
  const run = useCommand();
  const saved = useMemo(loadView, []);
  const [filter, setFilter] = useState<RegisterFilter>(saved.filter);
  const [sort, setSort] = useState<RegisterSort>(saved.sort);
  const [grouped, setGrouped] = useState(saved.grouped);
  const [today] = useState(localToday);
  // The search follows typing at once; the rows follow a moment later if
  // the filter falls behind, so the field never waits on the table.
  const search = useDeferredValue(filter.search);
  const business = directory?.businesses[0];
  const clientNames = useMemo(() => new Map(directory?.clients.map((c) => [c.id, c.name]) ?? []), [directory]);

  const rows = useMemo(() => registerRows(register?.documents ?? [], clientNames, today), [register, clientNames, today]);
  const years = useMemo(() => yearsOf(rows), [rows]);
  const shown = useMemo(
    () => sortRows(filterRows(rows, { ...filter, search }), sort),
    [rows, filter.status, filter.year, filter.client, search, sort], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const totals = useMemo(() => totalsOf(shown), [shown]);
  const items: Item[] = useMemo(
    () =>
      grouped
        ? groupRows(shown).flatMap((g): Item[] => [{ kind: "group", name: g.name, count: g.rows.length }, ...g.rows.map((row): Item => ({ kind: "row", row }))])
        : shown.map((row): Item => ({ kind: "row", row })),
    [shown, grouped],
  );

  // Kept for this tab, so coming back from a document finds the register as it was.
  const viewRef = useRef({ filter, sort, grouped });
  viewRef.current = { filter, sort, grouped };
  useEffect(() => {
    const save = () => {
      try {
        sessionStorage.setItem(VIEW_KEY, JSON.stringify({ ...viewRef.current, scrollY: window.scrollY }));
      } catch {
        // Not kept: the register opens plain next time.
      }
    };
    save();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 200);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      clearTimeout(timer);
      save();
    };
  }, [filter, sort, grouped]);

  const create = async () => {
    if (!business) return;
    const id = crypto.randomUUID();
    const client = filter.client !== "all" && filter.client !== "none" ? filter.client : undefined;
    const r = await run({ type: "createDraft", businessId: business.id, id, ...(client ? { clientId: client } : {}) });
    if (r.ok) onOpen(id);
  };
  const createRef = useRef(create);
  createRef.current = create;
  // "N", anywhere on Home but in a field: a new draft.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      void createRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!directory || !register || !business) return null;

  const set = (patch: Partial<RegisterFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const filtered = filter.search.trim() !== "" || filter.status !== "all" || filter.year !== "all" || filter.client !== "all";
  const clients = [...directory.clients].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="home">
      <header className="home-head">
        <h1>Documents</h1>
        <LibraryFiles />
        {register.documents.length > 0 ? (
          <ExportCsv
            fileName={`Inevoice documents ${today}.csv`}
            label="Export CSV"
            disabled={shown.length === 0}
            table={async () => (await import("../sheet/exportTable")).registerTable(shown)}
          />
        ) : null}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void create()}
          aria-keyshortcuts="N"
          title="New invoice (N)"
        >
          New invoice
        </button>
      </header>

      {register.documents.length === 0 ? (
        <div className="screen-empty">
          <h2>No invoices yet</h2>
          <p>
            Start one: it opens as a page you edit in place. It gets its number only when you issue it, so a draft
            can be thrown away without leaving a gap.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void create()}>
            New invoice
          </button>
        </div>
      ) : (
        <>
          <div className="reg-filters" role="search" aria-label="Find documents">
            <input
              type="search"
              className="home-search"
              placeholder="Number, client, item"
              aria-label="Search documents"
              value={filter.search}
              onChange={(e) => set({ search: e.target.value })}
            />
            <select aria-label="State" value={filter.status} onChange={(e) => set({ status: e.target.value as RegisterFilter["status"] })}>
              <option value="all">All states</option>
              <option value="drafts">Drafts</option>
              <option value="open">Unpaid</option>
              <option value="overdue">Overdue</option>
              <option value="paid">Paid</option>
              <option value="creditNotes">Credit notes</option>
            </select>
            <select aria-label="Year" value={String(filter.year)} onChange={(e) => set({ year: e.target.value === "all" ? "all" : Number(e.target.value) })}>
              <option value="all">All years</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <select aria-label="Client" value={filter.client} onChange={(e) => set({ client: e.target.value })}>
              <option value="all">All clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || "Unnamed client"}
                </option>
              ))}
              <option value="none">No saved client</option>
            </select>
            <label className="check">
              <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
              <span>Group by client</span>
            </label>
            {filtered ? (
              <button type="button" className="btn btn-quiet" onClick={() => setFilter(DEFAULT_FILTER)}>
                Clear
              </button>
            ) : null}
          </div>

          <Totals totals={totals} count={shown.length} all={rows.length} />

          {shown.length === 0 ? (
            <div className="reg-none">
              <p>No document matches{filter.search.trim() ? ` “${filter.search.trim()}”` : " these filters"}.</p>
              <button type="button" className="btn" onClick={() => setFilter(DEFAULT_FILTER)}>
                Show every document
              </button>
            </div>
          ) : (
            <RegisterTable items={items} sort={sort} onSort={setSort} scrollY={saved.scrollY} onOpen={onOpen} />
          )}
        </>
      )}
    </div>
  );
}

function Totals({ totals, count, all }: { totals: ReturnType<typeof totalsOf>; count: number; all: number }) {
  return (
    <section className="reg-totals" aria-label="What the documents shown add up to">
      {/* `elementtiming`: the browser records when the register first paints (SV3's open budget, A1's harness). */}
      <p className="reg-count" {...{ elementtiming: "register" }}>
        {count === all ? `${all.toLocaleString("en")} documents` : `${count.toLocaleString("en")} of ${all.toLocaleString("en")} documents`}
        {totals.drafts > 0 ? ` · ${totals.drafts.toLocaleString("en")} draft${totals.drafts === 1 ? "" : "s"}` : ""}
      </p>
      {totals.byCurrency.map((t) => {
        const m = (n: number) => formatMoney(n, t.currency as CurrencyCode);
        return (
          <dl key={t.currency} className="reg-sums">
            <div>
              <dt>Invoiced</dt>
              <dd>{m(t.invoiced)}</dd>
            </div>
            {t.credited ? (
              <div>
                <dt>Credited</dt>
                <dd>{m(-t.credited)}</dd>
              </div>
            ) : null}
            <div>
              <dt>Paid</dt>
              <dd>{m(t.paid)}</dd>
            </div>
            <div>
              <dt>Outstanding</dt>
              <dd>{m(t.outstanding)}</dd>
            </div>
            {t.overdue ? (
              <div className="overdue">
                <dt>Overdue</dt>
                <dd>{m(t.overdue)}</dd>
              </div>
            ) : null}
          </dl>
        );
      })}
    </section>
  );
}

const ROW = 41;
const GROUP = 44;

function RegisterTable({
  items,
  sort,
  onSort,
  scrollY,
  onOpen,
}: {
  items: Item[];
  sort: RegisterSort;
  onSort: (s: RegisterSort) => void;
  scrollY: number;
  onOpen: (id: string) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (el) setMargin(el.getBoundingClientRect().top + window.scrollY);
  }, []);
  const virtual = useWindowVirtualizer({
    count: items.length,
    estimateSize: (i) => (items[i]?.kind === "group" ? GROUP : ROW),
    overscan: 12,
    scrollMargin: margin,
  });
  // Back where the reader was, once the table knows where it starts.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || margin === 0) return;
    restored.current = true;
    if (scrollY > 0) window.scrollTo(0, scrollY);
  }, [margin, scrollY]);

  const virtualItems = virtual.getVirtualItems();
  const top = virtualItems.length ? virtualItems[0]!.start - margin : 0;
  const bottom = virtualItems.length ? virtual.getTotalSize() - (virtualItems[virtualItems.length - 1]!.end - margin) : 0;

  /** ↑ ↓ Home End between rows: the register is one tab stop's worth of rows, not 10,000. */
  const moveFocus = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"];
    if (!keys.includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return;
    const link = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
    if (!link) return;
    e.preventDefault();
    const from = Number(link.dataset["index"]);
    const page = Math.max(1, Math.floor(window.innerHeight / ROW) - 2);
    let to =
      e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : from + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? page : -page);
    to = Math.max(0, Math.min(items.length - 1, to));
    // Group headings are not stops.
    const step = to >= from ? 1 : -1;
    while (items[to]?.kind === "group" && to + step >= 0 && to + step < items.length) to += step;
    if (items[to]?.kind !== "row") return;
    virtual.scrollToIndex(to, { align: "auto" });
    const focus = (tries: number) => {
      const el = tableRef.current?.querySelector<HTMLElement>(`a[data-index="${to}"]`);
      if (el) el.focus({ preventScroll: true });
      else if (tries > 0) requestAnimationFrame(() => focus(tries - 1));
    };
    requestAnimationFrame(() => focus(5));
  };

  return (
    <table className="doc-table reg-table" ref={tableRef} aria-rowcount={items.length + 1}>
      <thead>
        <tr>
          {COLUMNS.map((c) => {
            const active = sort.key === c.key;
            return (
              <th
                key={c.key}
                scope="col"
                className={[c.num ? "num" : "", c.className ?? ""].join(" ").trim() || undefined}
                aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
              >
                <button
                  type="button"
                  className="reg-sort"
                  onClick={() => onSort({ key: c.key, dir: active && sort.dir === "desc" ? "asc" : active ? "desc" : c.num || c.key.endsWith("Date") ? "desc" : "asc" })}
                >
                  {c.label}
                  <span aria-hidden="true" className="reg-arrow">
                    {active ? (sort.dir === "asc" ? "↑" : "↓") : ""}
                  </span>
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody onKeyDown={moveFocus}>
        {top > 0 ? <tr aria-hidden="true" style={{ height: top }} /> : null}
        {virtualItems.map((v) => {
          const item = items[v.index]!;
          if (item.kind === "group") {
            return (
              <tr key={`g-${item.name}-${v.index}`} className="reg-group" aria-rowindex={v.index + 2} style={{ height: GROUP }}>
                <th colSpan={COLUMNS.length} scope="rowgroup">
                  {item.name} <span className="muted">· {item.count.toLocaleString("en")}</span>
                </th>
              </tr>
            );
          }
          const { doc: d, status, client, balance } = item.row;
          const currency = d.currency as CurrencyCode;
          const money = (n: number) => formatMoney(n, currency);
          return (
            <tr key={d.id} aria-rowindex={v.index + 2} style={{ height: ROW }}>
              <td>
                <a
                  href={`#/doc/${d.id}`}
                  data-index={v.index}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpen(d.id);
                  }}
                >
                  {d.number ?? (d.kind === "creditNote" ? "Credit note draft" : "Draft")}
                </a>
                {d.kind === "creditNote" && d.credits ? <span className="reg-sub">for {d.credits}</span> : null}
              </td>
              <td className="reg-client">
                {client || <span className="muted">No client</span>}
                {d.firstLine ? <span className="reg-sub">{d.firstLine}</span> : null}
              </td>
              <td>{formatDate(d.issueDate, "en", { short: true })}</td>
              <td className={`reg-wide${status === "overdue" ? " overdue" : ""}`}>{d.dueDate ? formatDate(d.dueDate, "en", { short: true }) : ""}</td>
              <td>
                <span className={`state state-${status}`}>{STATUS_LABEL[status]}</span>
              </td>
              <td className="num">{money(d.kind === "creditNote" ? -d.total : d.total)}</td>
              <td className="num reg-wide">{status === "draft" || status === "creditNote" ? "" : money(d.paid)}</td>
              <td className={`num${status === "overdue" ? " overdue" : ""}`}>{status === "creditNote" ? "" : money(balance)}</td>
            </tr>
          );
        })}
        {bottom > 0 ? <tr aria-hidden="true" style={{ height: bottom }} /> : null}
      </tbody>
    </table>
  );
}

