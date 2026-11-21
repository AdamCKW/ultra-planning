import path from "node:path";

export const serverCommand = {
  command: process.execPath,
  args: ["--import", "tsx", path.resolve(import.meta.dirname, "../../src/index.ts")],
};
