import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { readTaskFile } from "../run/config.js";
import { jsonObjectSchema } from "../shared/json.js";

const installDirectory = process.argv[2];
if (installDirectory === undefined)
  throw new Error("Pass the directory with the case packages installed.");
const resolveCaseModule = createRequire(path.resolve(installDirectory, "package.json")).resolve;

const callable = z.custom<(...args: never[]) => void>((value) => typeof value === "function");
const stringArray = z.array(z.string());

async function limiterObservation(packageName: string): Promise<z.infer<typeof jsonObjectSchema>> {
  const url = pathToFileURL(resolveCaseModule(packageName));
  const createLimit = z.object({ default: callable }).parse(await import(url.href)).default;
  const limit = callable.parse(Reflect.apply(createLimit, undefined, [1]));
  const map = callable.parse(Reflect.get(limit, "map"));
  const args = [["alpha"], (value: string): string => value.toUpperCase()];
  const attached = stringArray.parse(await Reflect.apply(map, limit, args));
  let detached: string[] | string;
  try {
    detached = stringArray.parse(await Reflect.apply(map, undefined, args));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    detached = error.name;
  }
  return { attached, detached };
}

async function pathObservation(packageName: string): Promise<z.infer<typeof jsonObjectSchema>> {
  const url = pathToFileURL(resolveCaseModule(`${packageName}/compat`));
  const { toPath } = z.object({ toPath: callable }).parse(await import(url.href));
  return {
    simple: stringArray.parse(Reflect.apply(toPath, undefined, ["User.Name"])),
    consecutive: stringArray.parse(Reflect.apply(toPath, undefined, ["User..Name"])),
    trailing: stringArray.parse(Reflect.apply(toPath, undefined, ["User."])),
  };
}

const observed = new Map([
  ["detached-limiter-map", await limiterObservation("p-limit")],
  ["empty-path-segments", await pathObservation("es-toolkit")],
]);
const { tasks } = await readTaskFile(path.join(import.meta.dirname, "tasks.jsonl"));
for (const task of tasks) {
  const { observation } = z
    .object({ observation: jsonObjectSchema })
    .parse(JSON.parse(task.expectedAnswer));
  const actual = observed.get(task.id);
  assert.deepEqual(actual, observation);
  process.stdout.write(`${task.id} ${JSON.stringify(actual)}\n`);
}
