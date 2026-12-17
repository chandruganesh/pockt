import { useEffect, useState } from "react";
import { PostRow } from "../components/Library";
import { api } from "../lib/api";
import { topicHref } from "../lib/router";
import { useSorting } from "../lib/sorting";
import { type AiPlan, type AiSpend, KIND_LABEL, type Post, type SortingOverview, type Topic } from "../lib/types";

/** Roughly what the free Gemini plan sorts in a day (Flash-Lite, 10 posts per request). */
export const FREE_POSTS_PER_DAY = 5000;

/** How long the rest takes, by plan. Paid keys sort big backlogs in half-price batches. */
export function etaText(waiting: number, plan: AiPlan | null | undefined): string {
  if (!waiting) return "Everything is sorted.";
  if (plan === "paid") return "On your paid plan the rest is sorted in half-price batches, usually within a day.";
  const days = waiting / FREE_POSTS_PER_DAY;
  return days < 1 ? "The rest should be done within a day on the free plan." : `About ${Math.ceil(days)} days to go on the free plan.`;
}

const money = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);

const fmt = (n: number) => n.toLocaleString();
const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  new Date(d + "T12:00:00").toLocaleDateString(undefined, opts);
const monthLabel = (m: string, year = false) =>
  new Date(m + "-15T12:00:00").toLocaleDateString(undefined, year ? { month: "short", year: "numeric" } : { month: "short" });

/** Sorting progress: how far along, sorted per day, by type, by save month, biggest topics, and the latest sorted posts. */
export function SortingPage() {
  const [o, setO] = useState<SortingOverview | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [recent, setRecent] = useState<Post[] | null>(null);
  const [error, setError] = useState(false);
  const [spend, setSpend] = useState<AiSpend | null>(null);
  const sorting = useSorting();

  useEffect(() => {
    api.sortingOverview().then(setO).catch(() => setError(true));
    api.aiSpend().then(setSpend).catch(() => {});
    api.topics().then(setTopics).catch(() => {});
    api.posts({ status: "sorted", sort: "sorted_desc", limit: 8 }).then(setRecent).catch(() => setRecent([]));
  }, [sorting.sorted, sorting.queued]);

  const crumbs = <nav aria-label="Breadcrumb" className="crumbs"><ol><li><a href="#/">Home</a></li><li><span aria-current="page">Sorting</span></li></ol></nav>;
  if (error && !o) return <>{crumbs}<p className="notice" role="alert">Couldn't load sorting progress. Check your connection and try again.</p></>;
  if (!o) return <>{crumbs}<p className="muted" role="status">Loading…</p></>;

  const waiting = o.pending;
  const pct = o.total ? (o.sorted / o.total) * 100 : 0;
  const pctText = !o.sorted ? "0%" : pct < 1 ? "<1%" : `${Math.floor(pct)}%`;
  const plan = sorting.plan !== "unknown" ? sorting.plan : spend?.plan;
  const eta = etaText(waiting, plan);
  const roots = topics.filter((t) => t.depth === 1 && t.count > 0).sort((a, b) => b.count - a.count);

  return (
    <>
      {crumbs}
      <header className="page-head">
        <h1>Sorting</h1>
        <p className="muted">Pockt's AI looks at each post and files it under topics. Newest saves go first.</p>
      </header>

      <section className="card dash-hero" aria-labelledby="progress-h">
        <h2 id="progress-h" className="sr-only">Progress</h2>
        <p className="dash-big"><span>{pctText}</span> sorted</p>
        <p className="dash-sub">{fmt(o.sorted)} of {fmt(o.total)} posts · {fmt(waiting)} waiting</p>
        <div className="meter" role="img" aria-label={`${fmt(o.sorted)} sorted, ${fmt(waiting)} waiting${o.failed ? `, ${fmt(o.failed)} couldn't be sorted` : ""}`}>
          {o.sorted > 0 && <span className="seg sorted" style={{ flexGrow: o.sorted }} />}
          {waiting > 0 && <span className="seg waiting" style={{ flexGrow: waiting }} />}
          {o.failed > 0 && <span className="seg failed" style={{ flexGrow: o.failed }} />}
        </div>
        <Legend items={[["sorted", "Sorted"], ["waiting", "Waiting"], ...(o.failed ? [["failed", "Couldn't sort"] as [string, string]] : [])]} />
        <p className="dash-note">
          {sorting.running
            ? (sorting.waiting ? (plan === "paid" ? "Google is busy; continuing shortly. " : "Pausing for the AI's free limit, then continuing. ") : "Sorting right now. ")
            : waiting ? "Sorting runs by itself every few minutes, even with the app closed. " : ""}
          {eta}
          {o.failed > 0 && ` ${fmt(o.failed)} post${o.failed === 1 ? "" : "s"} couldn't be sorted after 3 tries, usually because the picture had expired. They stay in your library.`}
        </p>
      </section>

      {spend && <AiCost s={spend} waiting={waiting} plan={plan ?? "unknown"} />}
      <PerDay o={o} />
      <Stacked
        id="type-h" title="By type" sub="How much of each type is sorted."
        rows={o.by_type.map((t) => ({ key: t.kind, label: KIND_LABEL[t.kind] ?? t.kind, sorted: t.sorted, waiting: t.waiting }))}
      />
      {o.by_month.length > 0 && <ByMonth o={o} />}
      {roots.length > 0 && <TopTopics roots={roots.slice(0, 8)} />}

      <section aria-labelledby="recent-h">
        <h2 id="recent-h" className="section-title">Recently sorted</h2>
        {!recent ? <p className="muted" role="status">Loading…</p>
          : recent.length === 0 ? <p className="empty">Nothing sorted yet.</p>
          : <ul className="post-rows">{recent.map((p) => (
              <li key={p.id}>
                <PostRow post={p} />
                {p.sortedAt && <p className="sorted-when">Sorted {new Date(p.sortedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>}
              </li>
            ))}</ul>}
      </section>
    </>
  );
}

/** What the AI costs: the plan, money spent, the estimate for the rest, and batches waiting at Google. */
function AiCost({ s, waiting, plan }: { s: AiSpend; waiting: number; plan: AiPlan }) {
  const rest = s.batch_per_post != null ? s.batch_per_post * Math.max(0, waiting) : null;
  const per1000 = s.batch_per_post != null ? s.batch_per_post * 1000 : null;
  const sentAgo = s.oldest_batch ? Math.max(1, Math.round((Date.now() - Date.parse(s.oldest_batch)) / 60_000)) : 0;
  const ago = sentAgo < 60 ? `${sentAgo} min` : `${Math.round(sentAgo / 60)} h`;
  return (
    <section className="card ai-cost" aria-labelledby="cost-h">
      <h2 id="cost-h" className="chart-title">AI cost</h2>
      {plan === "paid" ? (
        <>
          <p className="dash-big"><span>{money(s.spent)}</span> spent</p>
          <p className="dash-sub">on {fmt(s.posts)} posts · {money(s.spent_today)} today</p>
        </>
      ) : (
        <>
          <p className="dash-big"><span>$0</span> {plan === "free" ? "free plan" : ""}</p>
          <p className="dash-sub">{plan === "free" ? "Your Gemini key is on the free plan, so sorting costs nothing." : "Checking your Gemini plan…"}</p>
        </>
      )}
      <dl className="cost-list">
        {plan === "paid" && <div><dt>Mode</dt><dd>Paid plan · big backlogs go in batches at half price</dd></div>}
        {per1000 != null && <div><dt>Per 1,000 posts</dt><dd>about {money(per1000)} in batches, {money(per1000 * 2)} one by one</dd></div>}
        {rest != null && waiting > 0 && (
          <div><dt>{plan === "paid" ? "Rest of the backlog" : "If you add credit"}</dt>
            <dd>{fmt(waiting)} posts would cost about {money(rest)} in batches</dd></div>
        )}
        {s.queued > 0 && (
          <div><dt>At Google now</dt>
            <dd>{fmt(s.queued)} posts in {s.batches} batch{s.batches === 1 ? "" : "es"}, sent {ago} ago. Results usually arrive within a few hours.</dd></div>
        )}
      </dl>
      {s.problem && (
        <p className="notice" role="status">
          Gemini said: {s.problem}
          {s.problem_at && <span className="muted"> ({new Date(s.problem_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })})</span>}
        </p>
      )}
      {plan === "free" && s.plan_note && (
        <details className="chart-table"><summary>Why the free plan?</summary><p className="muted">Google refused a batch job, which only paid keys can make: {s.plan_note} Pockt checks again every 30 minutes.</p></details>
      )}
      {per1000 == null && <p className="chart-note">The estimate appears after the next few posts are sorted.</p>}
    </section>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <ul className="legend" aria-hidden="true">
      {items.map(([cls, label]) => <li key={cls}><span className={`key ${cls}`} />{label}</li>)}
    </ul>
  );
}

/** A caption that shows the bar being touched or hovered, or a default line. */
function useActive<T>() {
  const [active, setActive] = useState<T | null>(null);
  const bind = (v: T) => ({
    onPointerEnter: () => setActive(v), onFocus: () => setActive(v), onClick: () => setActive(v),
  });
  return { active, bind, clear: () => setActive(null) };
}

function PerDay({ o }: { o: SortingOverview }) {
  const { active, bind, clear } = useActive<number>();
  const days = o.by_day;
  const max = Math.max(1, ...days.map((d) => d.n));
  const total = days.reduce((s, d) => s + d.n, 0);
  const peak = days.reduce((best, d, i) => (d.n > days[best].n ? i : best), 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const caption = active !== null
    ? `${dayLabel(days[active].day, { weekday: "short", day: "numeric", month: "short" })}: ${fmt(days[active].n)} sorted`
    : `${fmt(total)} sorted in the last ${days.length} days${total ? `, most on ${dayLabel(days[peak].day)} (${fmt(days[peak].n)})` : ""}`;
  return (
    <section className="card chart-card" aria-labelledby="day-h">
      <h2 id="day-h" className="chart-title">Sorted per day</h2>
      <p className="chart-caption" aria-live="polite">{caption}</p>
      <div className="cols" onPointerLeave={clear}>
        <div className="cols-axis" aria-hidden="true">{[...ticks].reverse().map((t) => <span key={t}>{axisFmt(top)(t)}</span>)}</div>
        <div className="cols-plot">
          {ticks.slice(1).map((t) => <span key={t} className="grid-line" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden="true" />)}
          {days.map((d, i) => (
            <button key={d.day} type="button" className={`col${active === i ? " on" : ""}`} {...bind(i)}
              aria-label={`${dayLabel(d.day, { weekday: "long", day: "numeric", month: "long" })}: ${fmt(d.n)} sorted`}>
              <span className="bar" style={{ height: d.n ? `max(3px, ${(d.n / top) * 100}%)` : 0 }} />
              {i === peak && d.n > 0 && <span className="bar-value" style={{ bottom: `${(d.n / top) * 100}%` }}>{fmt(d.n)}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="cols-x" aria-hidden="true"><span>{dayLabel(days[0].day)}</span><span>Today</span></div>
      {o.untracked > 0 && <p className="chart-note">{fmt(o.untracked)} posts were sorted before Pockt started recording the day, so they aren't in this chart.</p>}
      <Table caption="Sorted per day" head={["Day", "Sorted"]} rows={days.map((d) => [dayLabel(d.day, { day: "numeric", month: "short", year: "numeric" }), fmt(d.n)])} />
    </section>
  );
}

function Stacked({ id, title, sub, rows }: { id: string; title: string; sub: string; rows: { key: string; label: string; sorted: number; waiting: number }[] }) {
  const { active, bind, clear } = useActive<string>();
  const max = Math.max(1, ...rows.map((r) => r.sorted + r.waiting));
  const a = rows.find((r) => r.key === active);
  return (
    <section className="card chart-card" aria-labelledby={id}>
      <h2 id={id} className="chart-title">{title}</h2>
      <p className="chart-caption" aria-live="polite">{a ? `${a.label}: ${fmt(a.sorted)} sorted, ${fmt(a.waiting)} waiting` : sub}</p>
      <Legend items={[["sorted", "Sorted"], ["waiting", "Waiting"]]} />
      <ul className="hbars" onPointerLeave={clear}>
        {rows.map((r) => {
          const all = r.sorted + r.waiting;
          const share = all ? Math.round((r.sorted / all) * 100) : 0;
          return (
            <li key={r.key}>
              <button type="button" className={`hbar-row${active === r.key ? " on" : ""}`} {...bind(r.key)}
                aria-label={`${r.label}: ${fmt(r.sorted)} of ${fmt(all)} sorted`}>
                <span className="hbar-label">{r.label}</span>
                <span className="hbar-track" style={{ width: `${(all / max) * 100}%` }}>
                  {r.sorted > 0 && <span className="seg sorted" style={{ flexGrow: r.sorted }} />}
                  {r.waiting > 0 && <span className="seg waiting" style={{ flexGrow: r.waiting }} />}
                </span>
                <span className="hbar-value">{share}%</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Table caption={title} head={["Type", "Sorted", "Waiting"]} rows={rows.map((r) => [r.label, fmt(r.sorted), fmt(r.waiting)])} />
    </section>
  );
}

function ByMonth({ o }: { o: SortingOverview }) {
  const { active, bind, clear } = useActive<number>();
  const months = o.by_month;
  const max = Math.max(1, ...months.map((m) => m.sorted + m.waiting));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const a = active !== null ? months[active] : null;
  return (
    <section className="card chart-card" aria-labelledby="month-h">
      <h2 id="month-h" className="chart-title">By when you saved them</h2>
      <p className="chart-caption" aria-live="polite">
        {a ? `Saved in ${monthLabel(a.month, true)}: ${fmt(a.sorted)} sorted, ${fmt(a.waiting)} waiting` : "Newest saves are sorted first, so recent months fill up first."}
      </p>
      <Legend items={[["sorted", "Sorted"], ["waiting", "Waiting"]]} />
      <div className="cols wide" onPointerLeave={clear}>
        <div className="cols-axis" aria-hidden="true">{[...ticks].reverse().map((t) => <span key={t}>{axisFmt(top)(t)}</span>)}</div>
        <div className="cols-plot">
          {ticks.slice(1).map((t) => <span key={t} className="grid-line" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden="true" />)}
          {months.map((m, i) => (
            <button key={m.month} type="button" className={`col stack${active === i ? " on" : ""}`} {...bind(i)}
              aria-label={`Saved in ${monthLabel(m.month, true)}: ${fmt(m.sorted)} sorted, ${fmt(m.waiting)} waiting`}>
              <span className="stack-bars" style={{ height: `${((m.sorted + m.waiting) / top) * 100}%` }}>
                {m.waiting > 0 && <span className="seg waiting" style={{ flexGrow: m.waiting }} />}
                {m.sorted > 0 && <span className="seg sorted" style={{ flexGrow: m.sorted }} />}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="cols-x months" aria-hidden="true">{months.map((m, i) => <span key={m.month}>{months.length <= 6 || (months.length - 1 - i) % 2 === 0 ? monthLabel(m.month) : ""}</span>)}</div>
      <p className="chart-note">Save dates for your first sync are estimated, so a few posts may sit a month early.</p>
      <Table caption="By when you saved them" head={["Month saved", "Sorted", "Waiting"]} rows={months.map((m) => [monthLabel(m.month, true), fmt(m.sorted), fmt(m.waiting)])} />
    </section>
  );
}

function TopTopics({ roots }: { roots: Topic[] }) {
  const max = Math.max(1, ...roots.map((t) => t.count));
  return (
    <section className="card chart-card" aria-labelledby="top-h">
      <h2 id="top-h" className="chart-title">Biggest topics</h2>
      <p className="chart-caption">Posts in each main topic so far. Tap one to open it.</p>
      <ul className="hbars">
        {roots.map((t) => (
          <li key={t.path}>
            <a className="hbar-row" href={topicHref(t.path)} aria-label={`${t.name}: ${fmt(t.count)} posts`}>
              <span className="hbar-label">{t.name}</span>
              <span className="hbar-track" style={{ width: `${(t.count / max) * 100}%` }}><span className="seg sorted" style={{ flexGrow: 1 }} /></span>
              <span className="hbar-value">{fmt(t.count)}</span>
            </a>
          </li>
        ))}
      </ul>
      <a className="link-btn inline" href="#/topics">See all topics as a tree</a>
    </section>
  );
}

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <details className="chart-table">
      <summary>Show as table</summary>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

/** 3–4 round tick values from 0 up to at least max. */
function niceTicks(max: number): number[] {
  const rough = max / 3;
  const pow = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? pow * 10;
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}
/** Axis numbers: in full below 10,000, as "10K" when the axis reaches it (one style per axis). */
const axisFmt = (top: number) => (n: number) => (top >= 10_000 ? `${+(n / 1000).toFixed(1)}K` : fmt(n));
