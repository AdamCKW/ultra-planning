import type { JsonValue } from "../shared/json.js";
import type { EvalTask } from "../shared/schema.js";

type Observation = Record<string, JsonValue>;

function debuggingTask(
  id: string,
  symptom: string,
  causes: [correct: string, firstAlternative: string, secondAlternative: string],
  source: string,
  probe: string,
  observation: Observation,
): EvalTask {
  const [correct] = causes;
  const choices = [...causes].sort().join(", ");
  return {
    id: `debug-${id}`,
    category: "debugging",
    graderId: "debugging-diagnosis-v1",
    prompt: [
      symptom,
      "This is the complete JavaScript implementation for the probe. Each probe starts with fresh state.",
      `\`\`\`js\n${source}\n\`\`\``,
      "Evaluate the following expression against that implementation.",
      `\`\`\`js\n${probe}\n\`\`\``,
      `Return JSON with exactly two fields. Set cause to one of ${choices}. Set observation to the object returned by the probe, using its exact keys and values.`,
    ].join("\n\n"),
    expectedAnswer: JSON.stringify({ cause: correct, observation }),
  };
}

export function buildDebuggingTasks(): EvalTask[] {
  return [
    debuggingTask(
      "cursor-lookahead",
      "A listing endpoint uses an inclusive cursor and should return every item exactly once across pages. An item disappears at a page boundary.",
      ["cursor-past-lookahead", "lookahead-emitted", "cursor-treated-exclusive"],
      `function page(rows, cursor, size) {
  const window = rows.slice(cursor, cursor + size + 1);
  return { rows: window.slice(0, size), next: window.length > size ? cursor + window.length : null };
}`,
      `(() => {
  const rows = ["a", "b", "c", "d", "e"];
  const first = page(rows, 0, 2);
  return { first, second: page(rows, first.next, 2) };
})()`,
      { first: { rows: ["a", "b"], next: 3 }, second: { rows: ["d", "e"], next: null } },
    ),
    debuggingTask(
      "discount-order",
      "Invoices must apply a fixed coupon before the percentage discount. A report says the total is wrong only when the coupons are combined.",
      ["percentage-before-fixed", "fixed-coupon-ignored", "percentage-applied-twice"],
      `function total(cents, fixed, percent) {
  const discounted = cents * (100 - percent) / 100;
  return Math.round(Math.max(0, discounted - fixed));
}`,
      `({ combined: total(101, 11, 25), fixedOnly: total(101, 11, 0), percentOnly: total(101, 0, 25), smallBalance: total(14, 11, 25) })`,
      { combined: 65, fixedOnly: 90, percentOnly: 76, smallBalance: 0 },
    ),
    debuggingTask(
      "hold-release",
      "A seat allocator should let each booking hold expire on its own deadline. Renewing a hold sometimes makes the seat available too early.",
      ["old-expiry-clears-renewal", "renewal-ignored", "expiry-clears-all-seats"],
      `const holds = new Map();
const events = [];
function hold(seat, until) {
  holds.set(seat, until);
  events.push({ seat, until });
}
function expire(now) {
  for (const event of events.filter(event => event.until <= now)) holds.delete(event.seat);
}
function available(seat) { return !holds.has(seat); }`,
      `(() => {
  hold("A", 4); hold("A", 9); hold("B", 9);
  const renewedUntil = holds.get("A");
  expire(4);
  return { renewedUntil, availableA: available("A"), availableB: available("B") };
})()`,
      { renewedUntil: 9, availableA: true, availableB: false },
    ),
    debuggingTask(
      "inventory-transfer",
      "A rejected transfer must leave both bins unchanged. A transfer into a full bin reports failure but the stock count drops.",
      [
        "source-debited-before-capacity-check",
        "destination-overfilled",
        "transfer-direction-reversed",
      ],
      `function move(bins, from, to, amount, capacity) {
  if (bins[from] < amount) return false;
  bins[from] -= amount;
  if (bins[to] + amount > capacity) return false;
  bins[to] += amount;
  return true;
}`,
      `(() => {
  const bins = { a: 7, b: 9 };
  const rejected = move(bins, "a", "b", 3, 10);
  const afterRejection = { ...bins };
  const accepted = move(bins, "b", "a", 2, 10);
  return { rejected, afterRejection, accepted, final: bins };
})()`,
      { rejected: false, afterRejection: { a: 4, b: 9 }, accepted: true, final: { a: 6, b: 7 } },
    ),
    debuggingTask(
      "timezone-buckets",
      "A store assigns UTC timestamps to local business days at UTC+02:00. Activity just after local midnight is filed under the wrong date.",
      ["bucketed-before-offset", "offset-inverted", "day-index-one-based"],
      `function bucket(utcMinutes, offset) {
  return Math.floor(utcMinutes / 1440) + Math.trunc(offset / 1440);
}`,
      `({ beforeMidnight: bucket(1319, 120), afterMidnight: bucket(1320, 120), afterUtcMidnight: bucket(1440, 120), behindUtc: bucket(60, -120) })`,
      { beforeMidnight: 0, afterMidnight: 0, afterUtcMidnight: 1, behindUtc: 0 },
    ),
    debuggingTask(
      "zero-preference",
      "A layer may set brightness to zero. Only an absent brightness should fall back to the previous layer.",
      ["truthy-fallback", "base-always-wins", "zero-clamped-to-one"],
      `function brightness(base, override) {
  return override.brightness || base.brightness;
}`,
      `({ absent: brightness({brightness: 24}, {}), zero: brightness({brightness: 24}, {brightness: 0}), positive: brightness({brightness: 24}, {brightness: 7}) })`,
      { absent: 24, zero: 24, positive: 7 },
    ),
    debuggingTask(
      "route-cache",
      "A delivery route lookup should cache by both warehouse and zone. Two destinations served by the same warehouse sometimes receive the same route.",
      ["zone-omitted-from-cache-key", "zone-only-cache-key", "resolver-ignores-zone"],
      `const cache = new Map();
function route(warehouse, zone) {
  if (!cache.has(warehouse)) cache.set(warehouse, warehouse + "/" + zone);
  return cache.get(warehouse);
}`,
      `({ first: route("w1", "east"), second: route("w1", "west"), third: route("w2", "west"), fourth: route("w3", "west") })`,
      { first: "w1/east", second: "w1/east", third: "w2/west", fourth: "w3/west" },
    ),
    debuggingTask(
      "opening-balances",
      "Amounts should roll up into independent per-department records initialized from opening balances.",
      ["shared-accumulator-reference", "last-entry-wins", "opening-balance-applied-per-entry"],
      `function balances(entries) {
  const template = { cents: 10 };
  const result = {};
  for (const [dept, amount] of entries) {
    result[dept] ??= template;
    result[dept].cents += amount;
  }
  return result;
}`,
      `(() => {
  const { art, music } = balances([["art", 2], ["music", 4], ["art", -1]]);
  return { art: art.cents, music: music.cents, sameRecord: art === music };
})()`,
      { art: 15, music: 15, sameRecord: true },
    ),
    debuggingTask(
      "rescheduled-timer",
      "A timer queue should fire all due jobs in enqueue order even when a future job was submitted first.",
      ["future-head-blocks-due-jobs", "strict-deadline-test", "jobs-fired-in-deadline-order"],
      `const queue = [["A", 9], ["B", 3], ["C", 2]];
function tick(now) {
  const fired = [];
  while (queue.length && queue[0][1] <= now) fired.push(queue.shift()[0]);
  return fired;
}`,
      `({ atThree: tick(3), atNine: tick(9), later: tick(10) })`,
      { atThree: [], atNine: ["A", "B", "C"], later: [] },
    ),
    debuggingTask(
      "quoted-row",
      "A pipe-delimited exporter allows a quoted field to contain a literal pipe. Unquoted empty fields are legal.",
      ["separator-ignores-quote-state", "empty-fields-discarded", "quoted-field-discarded"],
      `function fields(row) {
  return row.split("|").map(part => part.replace(/^"|"$/g, ""));
}`,
      `({ quoted: fields('a|"b|c"|d'), empty: fields("a||d"), plainQuote: fields('a|"bc"|d') })`,
      { quoted: ["a", "b", "c", "d"], empty: ["a", "", "d"], plainQuote: ["a", "bc", "d"] },
    ),
    debuggingTask(
      "grid-stride",
      "A flat row-major grid reader works on square grids. On rectangular grids it can read a cell from a different row.",
      ["height-used-as-row-stride", "row-column-transposed", "one-based-row-offset"],
      `function cell(grid, row, col) {
  return grid.data[row * grid.height + col] ?? null;
}
const grid = { width: 3, height: 2, data: ["a", "b", "c", "d", "e", "f"] };`,
      `({ topRight: cell(grid, 0, 2), bottomLeft: cell(grid, 1, 0), bottomRight: cell(grid, 1, 2) })`,
      { topRight: "c", bottomLeft: "c", bottomRight: "e" },
    ),
    debuggingTask(
      "weighted-average",
      "The dashboard should display each rating averaged over its number of votes. A zero-vote rating should have no effect.",
      ["count-of-rows-as-denominator", "weights-ignored", "zero-vote-row-given-unit-weight"],
      `function average(rows) {
  return rows.reduce((sum, [rating, votes]) => sum + rating * votes, 0) / rows.length;
}`,
      `({ weighted: average([[2, 3], [4, 1]]), withZero: average([[2, 3], [4, 1], [5, 0]]), single: average([[4, 2]]) })`,
      { weighted: 5, withZero: 10 / 3, single: 8 },
    ),
    debuggingTask(
      "precedence-stack",
      "The most recently added active theme should win. Closing a background tab sometimes clears the visible tab's theme.",
      ["close-removes-top-layer", "close-removes-all-layers", "oldest-layer-wins"],
      `const themes = [];
function open(tab, theme) { themes.push({ tab, theme }); }
function close(tab) {
  if (themes.some(layer => layer.tab === tab)) themes.pop();
}
function current() { return themes.at(-1)?.theme ?? "default"; }`,
      `(() => {
  open("a", "light"); open("b", "dark");
  const before = current(); close("a");
  return { before, after: current(), tabs: themes.map(layer => layer.tab) };
})()`,
      { before: "dark", after: "light", tabs: ["a"] },
    ),
    debuggingTask(
      "import-duplicate",
      "An import retry should skip previously applied event IDs. Two separate sources can issue the same ID and their events should both apply.",
      ["source-omitted-from-dedup-key", "dedup-disabled", "amount-used-as-dedup-key"],
      `const seen = new Set();
let sum = 0;
function apply(source, id, amount) {
  if (seen.has(id)) return false;
  seen.add(id);
  sum += amount;
  return true;
}`,
      `({ first: apply("A", 1, 2), retry: apply("A", 1, 2), otherSource: apply("B", 1, 5), sameAmount: apply("B", 2, 2), sum })`,
      { first: true, retry: false, otherSource: false, sameAmount: true, sum: 4 },
    ),
    debuggingTask(
      "version-migration",
      "Loading a revision-1 catalog should run both upgrades before returning a revision-3 catalog.",
      ["migration-stops-after-first-step", "first-upgrade-skipped", "upgrades-run-in-reverse"],
      `function load(doc) {
  if (doc.version === 1) return { version: 2, cents: doc.dollars * 100 };
  if (doc.version === 2) return { version: 3, price: { cents: doc.cents } };
  return doc;
}`,
      `({ oldest: load({version: 1, dollars: 7}), intermediate: load({version: 2, cents: 80}), current: load({version: 3, price: {cents: 30}}) })`,
      {
        oldest: { version: 2, cents: 700 },
        intermediate: { version: 3, price: { cents: 80 } },
        current: { version: 3, price: { cents: 30 } },
      },
    ),
    debuggingTask(
      "leaf-paths",
      "A tree flattener should record a separate root-to-leaf path for each leaf. The returned arrays change after traversal proceeds.",
      ["retains-mutable-traversal-path", "leaves-visited-in-reverse", "parent-node-omitted"],
      `function paths(root) {
  const result = [], path = [];
  function visit([name, children]) {
    path.push(name);
    if (children.length === 0) result.push(path);
    for (const child of children) visit(child);
    path.pop();
  }
  visit(root);
  return result;
}`,
      `(() => {
  const result = paths(["r", [["x", []], ["y", [["z", []]]]]]);
  return { result, samePath: result[0] === result[1] };
})()`,
      { result: [[], []], samePath: true },
    ),
    debuggingTask(
      "receipt-cent-rounding",
      "Tax is defined as a single rounding operation on the invoice subtotal. Splitting one item into several lines changes the tax.",
      ["rounds-each-line", "truncates-invoice-tax", "only-taxes-first-line"],
      `function tax(lines) { return lines.reduce((sum, cents) => sum + Math.round(cents / 10), 0); }`,
      `({ split: tax([6, 6]), combined: tax([12]), small: tax([4, 4]), exact: tax([10, 10]) })`,
      { split: 2, combined: 1, small: 0, exact: 2 },
    ),
    debuggingTask(
      "cancelled-reservation",
      "Only active reservations should count toward a room's capacity. Cancelling a reservation doesn't free its seats.",
      ["filters-after-summing", "cancelled-record-removed", "cancelled-seat-count-negated"],
      `function room(records) {
  const seats = records.reduce((sum, record) => sum + record.seats, 0);
  return { seats, active: records.filter(record => !record.cancelled).map(record => record.id),
    recorded: records.length };
}`,
      `({ mixed: room([{id:"a", seats:2}, {id:"b", seats:3, cancelled:true}]),
  activeOnly: room([{id:"a", seats:2}]), empty: room([]) })`,
      {
        mixed: { seats: 5, active: ["a"], recorded: 2 },
        activeOnly: { seats: 2, active: ["a"], recorded: 1 },
        empty: { seats: 0, active: [], recorded: 0 },
      },
    ),
    debuggingTask(
      "intersection-chain",
      "Connected time ranges should merge, including a short range nested within a longer one. Input is already sorted by starting time, and touching ranges merge.",
      [
        "nested-range-shrinks-end",
        "touching-ranges-kept-separate",
        "all-ranges-unconditionally-merged",
      ],
      `function merge(ranges) {
  const result = [];
  for (const [start, end] of ranges) {
    const last = result.at(-1);
    if (last && start <= last[1]) last[1] = end;
    else result.push([start, end]);
  }
  return result;
}`,
      `({ nested: merge([[1,10],[2,3],[9,12]]), touching: merge([[1,2],[2,3]]), separate: merge([[1,2],[4,7]]) })`,
      {
        nested: [
          [1, 3],
          [9, 12],
        ],
        touching: [[1, 3]],
        separate: [
          [1, 2],
          [4, 7],
        ],
      },
    ),
    debuggingTask(
      "rank-ties",
      "A leaderboard should break score ties by earlier submission. Scores are sorted high to low, and timestamps are increasing integers.",
      ["tie-time-reversed", "primary-score-reversed", "ties-keep-input-order"],
      `function rank(rows) {
  return [...rows].sort((a, b) => b[1] - a[1] || b[2] - a[2]).map(row => row[0]);
}`,
      `({ ranks: rank([["mid",9,2],["late",9,3],["early",9,1],["best",11,4],["low",8,0]]) })`,
      { ranks: ["best", "late", "mid", "early", "low"] },
    ),
    debuggingTask(
      "range-lookup",
      "The lookup should return the inclusive first and last indices of a target in a sorted multiset, or null when absent.",
      ["starts-at-last-duplicate", "end-index-exclusive", "missing-value-matches-insertion-point"],
      `function locate(values, target) {
  const start = values.lastIndexOf(target);
  if (start < 0) return null;
  let end = start;
  while (values[end + 1] === target) end++;
  return [start, end];
}`,
      `({ repeated: locate([1,4,4,4,8],4), singleton: locate([1,4,8],8), absent: locate([1,4,8],7) })`,
      { repeated: [3, 3], singleton: [2, 2], absent: null },
    ),
    debuggingTask(
      "retry-delay",
      "Retry delays should start at the base, double on each failure, and cap each computed delay at the ceiling. Retry numbering starts at zero.",
      ["cap-applied-to-base", "attempt-number-starts-at-one", "delay-growth-is-linear"],
      `function retry(base, ceiling, attempt) {
  return Math.min(base, ceiling) * 2 ** attempt;
}`,
      `({ series: [0,1,2,3].map(attempt => retry(3,10,attempt)), oversizedBase: retry(12,10,0) })`,
      { series: [3, 6, 12, 24], oversizedBase: 10 },
    ),
    debuggingTask(
      "queue-compaction",
      "A cleanup should discard every expired item and retain the order of the remaining items. Adjacent expired items sometimes survive.",
      [
        "forward-splice-skips-shifted-entry",
        "expiry-boundary-exclusive",
        "removes-items-from-tail",
      ],
      `function cleanup(rows, now) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][1] <= now) rows.splice(i, 1);
  }
  return rows.map(row => row[0]);
}`,
      `({ adjacent: cleanup([["a",2],["b",2],["c",9],["d",1]],2),
  separated: cleanup([["a",2],["c",9],["d",1]],2) })`,
      { adjacent: ["b", "c"], separated: ["c"] },
    ),
    debuggingTask(
      "daily-meter",
      "A daily meter should add increments from one device since midnight. Its samples include the previous day's final cumulative counter as the baseline.",
      ["negative-reset-delta-counted", "baseline-counted-as-increment", "first-delta-skipped"],
      `function increments(samples) {
  let total = 0;
  for (let i = 1; i < samples.length; i++) total += samples[i] - samples[i - 1];
  return total;
}`,
      `({ continuous: increments([20,25,29]), reset: increments([20,25,2,6]), baselineOnly: increments([20]) })`,
      { continuous: 9, reset: -14, baselineOnly: 0 },
    ),
    debuggingTask(
      "nearest-checkpoint",
      "A snapping control should choose the closest checkpoint by absolute distance, preferring the lower value on ties.",
      ["signed-distance-compared", "tie-prefers-upper", "first-checkpoint-always-selected"],
      `function snap(position, checkpoints) {
  return [...checkpoints].sort((a, b) => (a - position) - (b - position) || a - b)[0];
}`,
      `({ nearHigh: snap(11,[12,0,6]), middleTie: snap(9,[12,0,6]), nearMiddle: snap(5,[12,0,6]) })`,
      { nearHigh: 0, middleTie: 0, nearMiddle: 0 },
    ),
    debuggingTask(
      "history-redo",
      "After an undo, a new edit starts a fresh branch of history and should discard the abandoned redo steps.",
      ["redo-stack-survives-new-edit", "undo-fails-to-restore", "redo-replays-new-branch"],
      `let value = "a";
const past = [], future = [];
function edit(next) { past.push(value); value = next; return value; }
function undo() { future.push(value); value = past.pop(); return value; }
function redo() { if (future.length) { past.push(value); value = future.pop(); } return value; }`,
      `({ first: edit("b"), undone: undo(), branch: edit("c"), redone: redo(), nextUndo: undo() })`,
      { first: "b", undone: "a", branch: "c", redone: "b", nextUndo: "c" },
    ),
    debuggingTask(
      "async-print-order",
      "After staging all labels, the caller should be able to print the full list immediately after awaiting stage.",
      ["async-callbacks-not-awaited", "first-label-overwrites-rest", "labels-processed-in-reverse"],
      `async function stage(labels, ready, printed) {
  labels.forEach(async label => {
    await ready;
    printed.push(label);
  });
}`,
      `(async () => {
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  const printed = [];
  await stage(["a","b"], ready, printed);
  const whenStageReturns = [...printed];
  release();
  await ready;
  return { whenStageReturns, afterRelease: printed };
})()`,
      { whenStageReturns: [], afterRelease: ["a", "b"] },
    ),
    debuggingTask(
      "sparse-chart",
      "A chart with missing sample slots should align the present samples to their original positions.",
      ["filter-compacts-sample-indices", "zero-treated-as-missing", "samples-ordered-by-value"],
      `function points(samples) {
  return samples.filter(value => value !== null).map((value, index) => [index, value]);
}`,
      `({ sparse: points([8,null,0,null,2]), dense: points([8,0,2]), leading: points([null,4]) })`,
      {
        sparse: [
          [0, 8],
          [1, 0],
          [2, 2],
        ],
        dense: [
          [0, 8],
          [1, 0],
          [2, 2],
        ],
        leading: [[0, 4]],
      },
    ),
    debuggingTask(
      "signed-block-address",
      "Motion samples live in blocks of four starting at positions that are multiples of four. Return the block index and nonnegative offset, including for positions before zero.",
      [
        "negative-remainder-used-directly",
        "block-index-truncated",
        "all-negative-positions-clamped",
      ],
      `function address(position) {
  return [Math.floor(position / 4), position % 4];
}`,
      `({ positive: address(5), beforeZero: address(-1), boundary: address(-4), earlier: address(-5) })`,
      { positive: [1, 1], beforeZero: [-1, -1], boundary: [-1, 0], earlier: [-2, -1] },
    ),
    debuggingTask(
      "stale-search-results",
      "Only the most recent search request should be allowed to update the view. Completions may arrive in any order.",
      [
        "completion-ignores-request-identity",
        "new-query-not-submitted",
        "stale-completion-clears-results",
      ],
      `let serial = 0, results = [];
function begin() { return ++serial; }
function finish(request, rows) { results = rows; }
function view() { return results; }`,
      `(() => {
  const older = begin(), newer = begin();
  finish(newer, ["new"]);
  const afterNewer = view();
  finish(older, ["old"]);
  return { ids: [older,newer], afterNewer, afterOlder: view() };
})()`,
      { ids: [1, 2], afterNewer: ["new"], afterOlder: ["old"] },
    ),
    debuggingTask(
      "panel-hit-test",
      "Two adjacent panels must share no pixels. Their bounds are half-open, and a hit test returns every panel covering the position.",
      ["inclusive-right-edge", "exclusive-left-edge", "first-panel-forced"],
      `const panels = [["left",0,4],["right",4,9]];
function hit(x) { return panels.filter(([,start,end]) => start <= x && x <= end).map(([id]) => id); }`,
      `({ outside: hit(-1), start: hit(0), seam: hit(4), finalEdge: hit(9) })`,
      { outside: [], start: ["left"], seam: ["left", "right"], finalEdge: ["right"] },
    ),
    debuggingTask(
      "depth-first-revisit",
      "A directed graph traversal should report cycles while permitting two branches to converge on a shared node.",
      ["finished-nodes-counted-as-active", "back-edge-ignored", "convergence-edge-not-traversed"],
      `function cyclic(graph) {
  const seen = new Set();
  function visit(node) {
    if (seen.has(node)) return true;
    seen.add(node);
    return graph[node].some(visit);
  }
  return visit("a");
}`,
      `({ diamond: cyclic({a:["b","c"],b:["d"],c:["d"],d:[]}),
  genuine: cyclic({a:["b"],b:["c"],c:["b"]}), chain: cyclic({a:["b"],b:["c"],c:[]}) })`,
      { diamond: true, genuine: true, chain: false },
    ),
    debuggingTask(
      "newline-chunks",
      "A streamed reader should output each newline-terminated record as soon as complete and retain any incomplete record for the next chunk.",
      ["partial-record-cleared-per-chunk", "blank-records-discarded", "unterminated-tail-emitted"],
      `function records(chunks) {
  const output = [];
  let tail = "";
  for (const chunk of chunks) {
    const lines = (tail + chunk).split("\\n");
    tail = lines.pop();
    output.push(...lines);
    tail = "";
  }
  return output;
}`,
      `({ split: records(["al","pha\\n","be","ta\\n"]), whole: records(["alpha\\nbeta\\n"]),
  blank: records(["a\\n\\nb\\n"]), tail: records(["x\\ny"]) })`,
      { split: ["pha", "ta"], whole: ["alpha", "beta"], blank: ["a", "", "b"], tail: ["x"] },
    ),
    debuggingTask(
      "clipped-scroll",
      "Scrolling down toward the bottom should clamp the visible starting row to the latest row at which the viewport still fits.",
      ["clamps-to-last-item", "delta-replaces-current-position", "viewport-subtracted-twice"],
      `function scroll(current, delta, count, visible) {
  return Math.min(count - 1, Math.max(0, current + delta));
}`,
      `({ small: scroll(3,2,11,4), bottom: scroll(6,9,11,4), top: scroll(3,-6,11,4), fits: scroll(0,2,4,4) })`,
      { small: 5, bottom: 10, top: 0, fits: 2 },
    ),
    debuggingTask(
      "substring-marker",
      "A scan should count every occurrence of a nonempty marker, including occurrences that overlap.",
      ["advances-by-full-marker-length", "adjacent-matches-skipped", "only-first-match-counted"],
      `function count(text, marker) {
  let hits = 0, start = 0;
  for (let index = text.indexOf(marker, start); index >= 0; index = text.indexOf(marker, start)) {
    hits++;
    start = index + marker.length;
  }
  return hits;
}`,
      `({ overlap: count("ababa","aba"), adjacent: count("abab","ab"), separated: count("ab-ab","ab") })`,
      { overlap: 1, adjacent: 2, separated: 2 },
    ),
    debuggingTask(
      "book-return",
      "A member can have multiple loans for separate copies of a title. Returning a copy should close its single loan.",
      ["return-matches-title-instead-of-copy", "return-removes-all-member-loans", "return-no-op"],
      `const loans = [
  { member:"A", title:"Atlas", copy:1 }, { member:"A", title:"Atlas", copy:2 },
  { member:"A", title:"Field Notes", copy:3 }, { member:"B", title:"Atlas", copy:4 },
];
function returned(member, title, copy) {
  return loans.filter(loan => loan.member !== member || loan.title !== title).map(loan => loan.copy);
}`,
      `({ actualReturn: returned("A","Atlas",1), unknownCopy: returned("A","Atlas",99), otherMember: returned("B","Atlas",4) })`,
      { actualReturn: [3, 4], unknownCopy: [3, 4], otherMember: [1, 2, 3] },
    ),
    debuggingTask(
      "quota-reset",
      "The first request in a new period should consume quota from that period and be recorded as used.",
      [
        "limit-checked-before-period-reset",
        "period-reset-ignores-denied-requests",
        "new-period-request-not-counted",
      ],
      `const state = { period: 1, used: 0 };
function request(period) {
  const allowed = state.used < 2;
  if (period !== state.period) { state.period = period; state.used = 0; }
  if (allowed) state.used++;
  return [allowed, state.period, state.used];
}`,
      `({ first: request(1), second: request(1), rollover: request(2), next: request(2), third: request(2) })`,
      {
        first: [true, 1, 1],
        second: [true, 1, 2],
        rollover: [false, 2, 0],
        next: [true, 2, 1],
        third: [true, 2, 2],
      },
    ),
    debuggingTask(
      "comma-number",
      "A count parser accepts optional grouping commas and rejects trailing nonnumeric text. All input examples use either correctly grouped digits or trailing junk.",
      [
        "prefix-parser-accepts-trailing-junk",
        "grouping-commas-left-intact",
        "invalid-input-converted-to-zero",
      ],
      `function count(input) {
  const value = parseInt(input.replaceAll(",", ""), 10);
  return Number.isNaN(value) ? null : value;
}`,
      `({ grouped: count("1,024"), trailing: count("1,024kg"), invalid: count("kg"), zero: count("0") })`,
      { grouped: 1024, trailing: 1024, invalid: null, zero: 0 },
    ),
    debuggingTask(
      "undo-selection",
      "The editor should restore both text and the caret when undoing an edit. Moving the caret later should leave saved history intact.",
      ["undo-uses-current-caret", "undo-restores-new-text", "undo-always-zeroes-caret"],
      `let state = { text:"cat", caret:2 };
const history = [];
function edit(text) {
  history.push(state.text);
  state = { text, caret:text.length };
}
function move(caret) { state.caret = caret; }
function undo() { state = { ...state, text:history.pop() }; return state; }`,
      `(() => {
  edit("kitten"); move(1);
  const first = undo();
  edit("ox"); move(0);
  return { first, second: undo() };
})()`,
      { first: { text: "cat", caret: 1 }, second: { text: "cat", caret: 0 } },
    ),
    debuggingTask(
      "scheduler-lane",
      "A scheduler should allocate a job to the earliest available lane, breaking ties by lower lane index.",
      ["min-value-used-as-index", "latest-lane-selected", "ties-choose-last-lane"],
      `function allocate(freeAt, duration) {
  const lane = Math.min(...freeAt);
  if (lane >= freeAt.length) return { lane:null, freeAt };
  freeAt[lane] += duration;
  return { lane, freeAt };
}`,
      `({ ordinary: allocate([4,2,1],2), tie: allocate([1,2,1],2), busy: allocate([6,7,8],2) })`,
      {
        ordinary: { lane: 1, freeAt: [4, 4, 1] },
        tie: { lane: 1, freeAt: [1, 4, 1] },
        busy: { lane: null, freeAt: [6, 7, 8] },
      },
    ),
  ];
}
