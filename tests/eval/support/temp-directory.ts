import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { DisposableTempDir } from "node:fs/promises";

export async function createTempDirectory(): Promise<DisposableTempDir> {
  return await mkdtempDisposable(path.join(tmpdir(), "ultra-planning-eval-"));
}
