import type { EvalTask } from "../shared/schema.js";

export const CONSTRAINT_SEED = 0x39de85f1;

function integers(seed: number) {
  let state = seed;
  return (minimum: number, maximum: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return minimum + Math.floor((state / 2 ** 32) * (maximum - minimum + 1));
  };
}

type RandomInt = ReturnType<typeof integers>;
type Instance = { prompt: string; answer: number };

function purchasing(random: RandomInt): Instance {
  const offers = Array.from({ length: 10 }, () => ({
    units: random(2, 12),
    cost: random(3, 24),
    fragile: random(0, 1),
  }));
  const demand = Math.ceil(offers.reduce((sum, offer) => sum + offer.units, 0) / 2);
  let answer = Infinity;
  for (let mask = 0; mask < 2 ** offers.length; mask += 1) {
    let units = 0;
    let cost = 0;
    let fragile = 0;
    let batches = 0;
    for (const [index, offer] of offers.entries()) {
      if ((mask & (1 << index)) === 0) continue;
      units += offer.units;
      cost += offer.cost;
      fragile += offer.fragile;
      batches += 1;
    }
    if (units >= demand && batches <= 6 && fragile <= 3) {
      answer = Math.min(answer, cost + (fragile >= 2 ? 9 : 0));
    }
  }
  return {
    prompt: `Buy at most six distinct batches from the list below. Each batch can be bought once and only in full. Get at least ${demand} units and buy at most three fragile batches. Add a single handling fee of 9 if you buy two or more fragile batches. What is the minimum total cost?\nEach row is (units, price, fragile), where 1 means fragile.\n${offers.map(({ units, cost, fragile }) => `${units}, ${cost}, ${fragile}`).join("\n")}`,
    answer,
  };
}

function routing(random: RandomInt): Instance {
  const vertices = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const edges = vertices.flatMap((from, index) =>
    vertices.slice(index + 1).flatMap((to, offset) => {
      if (offset !== 0 && random(1, 100) > 55) return [];
      return [{ from, to, time: random(2, 15), toll: offset === 0 ? 1 : random(0, 5) }];
    }),
  );
  let answer = Infinity;
  const visit = (vertex: string, seen: Set<string>, time: number, toll: number): void => {
    if (vertex === "H") {
      if (seen.has("D")) answer = Math.min(answer, time);
      return;
    }
    for (const edge of edges) {
      const next = edge.from === vertex ? edge.to : edge.to === vertex ? edge.from : null;
      if (next === null || seen.has(next) || toll + edge.toll > 7) continue;
      seen.add(next);
      visit(next, seen, time + edge.time, toll + edge.toll);
      seen.delete(next);
    }
  };
  visit("A", new Set(["A"]), 0, 0);
  return {
    prompt: `Travel from A to H through D without visiting any vertex twice. Total toll must be at most 7. What is the minimum total travel time? All roads are bidirectional. Each row is (endpoint, endpoint, time, toll).\n${edges.map(({ from, to, time, toll }) => `${from}, ${to}, ${time}, ${toll}`).join("\n")}`,
    answer,
  };
}

function scheduling(random: RandomInt): Instance {
  const jobs = Array.from({ length: 7 }, (_, index) => ({
    name: String.fromCharCode(65 + index),
    release: random(0, 11),
    duration: random(1, 5),
    due: random(8, 23),
    weight: random(1, 7),
    family: random(0, 1),
  }));
  let answer = Infinity;
  const visit = (
    remaining: typeof jobs,
    finish: number,
    previousFamily: number,
    penalty: number,
  ): void => {
    if (remaining.length === 0) {
      answer = Math.min(answer, penalty);
      return;
    }
    for (const job of remaining) {
      const setup = previousFamily === -1 || previousFamily === job.family ? 0 : 2;
      const completion = Math.max(finish + setup, job.release) + job.duration;
      visit(
        remaining.filter((other) => other !== job),
        completion,
        job.family,
        penalty + job.weight * Math.max(0, completion - job.due),
      );
    }
  };
  visit(jobs, 0, -1, 0);
  return {
    prompt: `One machine is available from time 0 and must run all seven jobs, one at a time. Once started, a job runs to completion without interruption. A job may start at or after its release time. A family change between consecutive jobs requires two units of setup on the machine, which may occur before the next job is released. There is no setup for the first job or between jobs of the same family. Each job incurs its weight times the number of time units by which it finishes after its due time, or zero if it finishes on time. What is the minimum sum of penalties?\nEach row is (job, release, duration, due, weight, family).\n${jobs.map(({ name, release, duration, due, weight, family }) => `${name}, ${release}, ${duration}, ${due}, ${weight}, ${family}`).join("\n")}`,
    answer,
  };
}

function loading(random: RandomInt): Instance {
  const weights = Array.from({ length: 9 }, () => random(3, 19));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let answer = Infinity;
  for (let assignment = 0; assignment < 3 ** weights.length; assignment += 1) {
    let code = assignment;
    let loadA = 0;
    let loadB = 0;
    let countA = 0;
    let countB = 0;
    for (const weight of weights) {
      const truck = code % 3;
      code = Math.floor(code / 3);
      if (truck === 0) {
        loadA += weight;
        countA += 1;
      } else if (truck === 1) {
        loadB += weight;
        countB += 1;
      }
    }
    if (countA !== 2 || countB !== 3) continue;
    const loadC = total - loadA - loadB;
    answer = Math.min(answer, Math.max(loadA, loadB + 3, loadC - 4));
  }
  return {
    prompt: `Assign nine crates to trucks A, B and C. Load exactly two crates on A, three on B and four on C. Use each crate once, including repeated weights. The truck scores are the sum of crate weights for A, the sum plus 3 for B, and the sum minus 4 for C. What is the smallest possible value of the largest truck score?\nCrate weights: ${weights.join(", ")}`,
    answer,
  };
}

export function buildConstraintTasks(): EvalTask[] {
  return Object.entries({ purchasing, routing, scheduling, loading }).flatMap(
    ([family, build], index) =>
      Array.from({ length: 10 }, (_, variant) => {
        const id = `luna-constraints-${family}-${String(variant + 1).padStart(2, "0")}`;
        const { prompt, answer } = build(integers(CONSTRAINT_SEED + 1000 * index + variant));
        if (!Number.isSafeInteger(answer)) throw new Error(`No integer solution for ${id}`);
        return {
          id,
          category: "constraints",
          prompt: `${prompt}\nRespond with a single integer.`,
          expectedAnswer: String(answer),
          graderId: "numeric-exact-v1",
        };
      }),
  );
}
