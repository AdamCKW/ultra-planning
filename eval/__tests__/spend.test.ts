import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { FileBudgetLedger } from "../spend.js";

describe("durable evaluation budget ledger", () => {
  it("reserves before dispatch and carries observed spend into later runs", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "ultrathinking-budget-"));
    const ledgerPath = path.join(directory, "budget.json");
    try {
      const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
      await firstRun.reserve("pilot:request-1", 0.00001);
      expect(await firstRun.snapshot()).toMatchObject({ spentUsd: 0, reservedUsd: 0.00001 });
      await firstRun.settle("pilot:request-1", 0.000006);
      await firstRun.reserve("tuning:unreported-request", 0.25);
      await firstRun.close();

      const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
      expect(await nextRun.snapshot()).toMatchObject({ spentUsd: 0.000006, reservedUsd: 0.25 });
      await expect(nextRun.reserve("hint:too-large", 9.25)).rejects.toThrow(/exceed/i);
      await nextRun.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("serializes access to the shared budget file", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "ultrathinking-budget-lock-"));
    const ledgerPath = path.join(directory, "budget.json");
    try {
      const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
      await expect(FileBudgetLedger.open(ledgerPath, 9.5)).rejects.toThrow(/locked/i);
      await firstRun.close();
      const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
      await nextRun.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
