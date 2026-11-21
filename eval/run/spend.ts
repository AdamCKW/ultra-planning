import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { jsonValueSchema } from "../shared/json.js";

export const MAX_BUDGET_USD = 9.5;

const LEDGER_VERSION = 1;
const USD_EPSILON = 1e-12;

const ledgerDocumentSchema = z.object({
  version: z.literal(LEDGER_VERSION),
  limitUsd: z.number().nonnegative(),
  spentUsd: z.number().nonnegative(),
  reservations: z.record(z.string(), z.number().nonnegative()),
  updatedAt: z.iso.datetime(),
});

const lockDocumentSchema = z.object({
  pid: z.number().int().positive(),
  openedAt: z.iso.datetime(),
});

type LedgerDocument = z.infer<typeof ledgerDocumentSchema>;

export interface BudgetSnapshot {
  limitUsd: number;
  spentUsd: number;
  reservedUsd: number;
}

function errorCode(error: Error): string | undefined {
  const parsed = z.object({ code: z.string().optional() }).safeParse(error);
  return parsed.success ? parsed.data.code : undefined;
}

export class BudgetLimitError extends Error {
  constructor(
    limitUsd: number,
    projectedUsd: number,
    reason: "reservation" | "settlement" = "reservation",
  ) {
    super(
      reason === "settlement"
        ? `Observed provider spend exceeded the evaluation budget ($${projectedUsd.toFixed(6)} spent, $${limitUsd.toFixed(2)} limit).`
        : `Request estimate would exceed the evaluation budget ($${projectedUsd.toFixed(6)} projected, $${limitUsd.toFixed(2)} limit).`,
    );
    this.name = "BudgetLimitError";
  }
}

function validateUsd(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite nonnegative amount in USD.`);
  }
}

function validateLimit(limitUsd: number): void {
  validateUsd(limitUsd, "budget limit");
  if (limitUsd > MAX_BUDGET_USD + USD_EPSILON) {
    throw new Error(`Evaluation budget limit cannot exceed $${MAX_BUDGET_USD.toFixed(2)}.`);
  }
}

function reservedTotal(document: LedgerDocument): number {
  return Object.values(document.reservations).reduce((total, amount) => total + amount, 0);
}

function createDocument(limitUsd: number): LedgerDocument {
  return {
    version: LEDGER_VERSION,
    limitUsd,
    spentUsd: 0,
    reservations: {},
    updatedAt: new Date().toISOString(),
  };
}

function parseDocument(serialized: string): LedgerDocument {
  const json = jsonValueSchema.parse(JSON.parse(serialized));
  const result = ledgerDocumentSchema.safeParse(json);
  if (!result.success) throw new Error("Budget ledger has an unsupported or invalid format.");
  return result.data;
}

async function isStaleLock(lockPath: string): Promise<boolean> {
  try {
    const serialized = await readFile(lockPath, "utf8");
    const json = jsonValueSchema.parse(JSON.parse(serialized));
    const result = lockDocumentSchema.safeParse(json);
    if (!result.success) {
      throw new Error(
        "Budget ledger lock is malformed; remove it manually after verifying no evaluation is running.",
      );
    }
    try {
      process.kill(result.data.pid, 0);
      return false;
    } catch (error) {
      if (!(error instanceof Error) || errorCode(error) !== "ESRCH") throw error;
      await rm(lockPath, { force: true });
      return true;
    }
  } catch (error) {
    if (error instanceof Error && errorCode(error) === "ENOENT") return true;
    throw error;
  }
}

export class MemoryBudgetLedger {
  static create(limitUsd: number): MemoryBudgetLedger {
    validateLimit(limitUsd);
    return new MemoryBudgetLedger(createDocument(limitUsd));
  }

  protected constructor(protected readonly document: LedgerDocument) {}

  protected async persist(): Promise<void> {
    await Promise.resolve();
  }

  async reserve(requestId: string, estimateUsd: number): Promise<void> {
    validateUsd(estimateUsd, "request estimate");
    if (Object.hasOwn(this.document.reservations, requestId)) {
      throw new Error(`Duplicate request reservation: ${requestId}`);
    }
    const projectedUsd = this.document.spentUsd + reservedTotal(this.document) + estimateUsd;
    if (projectedUsd > this.document.limitUsd + USD_EPSILON) {
      throw new BudgetLimitError(this.document.limitUsd, projectedUsd);
    }
    this.document.reservations[requestId] = estimateUsd;
    await this.persist();
  }

  async settle(requestId: string, actualUsd: number): Promise<void> {
    validateUsd(actualUsd, "actual request cost");
    if (!Object.hasOwn(this.document.reservations, requestId)) {
      throw new Error(`No reservation for request: ${requestId}`);
    }
    this.document.reservations = Object.fromEntries(
      Object.entries(this.document.reservations).filter(([id]) => id !== requestId),
    );
    this.document.spentUsd += actualUsd;
    await this.persist();
    if (this.document.spentUsd > this.document.limitUsd + USD_EPSILON) {
      throw new BudgetLimitError(this.document.limitUsd, this.document.spentUsd, "settlement");
    }
  }

  async snapshot(): Promise<BudgetSnapshot> {
    await Promise.resolve();
    return {
      limitUsd: this.document.limitUsd,
      spentUsd: this.document.spentUsd,
      reservedUsd: reservedTotal(this.document),
    };
  }
}

export type BudgetLedger = Pick<MemoryBudgetLedger, "reserve" | "settle" | "snapshot">;

export class FileBudgetLedger extends MemoryBudgetLedger {
  static async open(ledgerPath: string, limitUsd: number): Promise<FileBudgetLedger> {
    validateLimit(limitUsd);
    const absolutePath = path.resolve(ledgerPath);
    const lockPath = `${absolutePath}.lock`;
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await this.acquireLock(lockPath);

    try {
      let document: LedgerDocument;
      try {
        document = parseDocument(await readFile(absolutePath, "utf8"));
      } catch (error) {
        if (!(error instanceof Error) || errorCode(error) !== "ENOENT") throw error;
        document = createDocument(limitUsd);
      }

      if (limitUsd > document.limitUsd + USD_EPSILON) {
        throw new Error(
          `Budget ledger limit cannot increase from $${document.limitUsd.toFixed(2)} to $${limitUsd.toFixed(2)}.`,
        );
      }
      document.limitUsd = limitUsd;
      const ledger = new this(absolutePath, lockPath, document);
      await ledger.persist();
      return ledger;
    } catch (error) {
      await rm(lockPath, { force: true });
      throw error;
    }
  }

  private static async acquireLock(lockPath: string): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const lockHandle = await open(lockPath, "wx", 0o600);
        await lockHandle.writeFile(
          JSON.stringify({ pid: process.pid, openedAt: new Date().toISOString() }),
        );
        await lockHandle.close();
        return;
      } catch (error) {
        if (!(error instanceof Error) || errorCode(error) !== "EEXIST") {
          await rm(lockPath, { force: true });
          throw error;
        }
        if (attempt > 0 || !(await isStaleLock(lockPath))) {
          throw new Error(`Budget ledger is locked by another evaluation: ${lockPath}`, {
            cause: error,
          });
        }
      }
    }
  }

  private closed = false;

  private constructor(
    private readonly ledgerFilePath: string,
    private readonly lockPath: string,
    document: LedgerDocument,
  ) {
    super(document);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Budget ledger has been closed.");
  }

  protected override async persist(): Promise<void> {
    this.assertOpen();
    this.document.updatedAt = new Date().toISOString();
    const temporaryPath = `${this.ledgerFilePath}.${String(process.pid)}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(this.document, null, 2)}\n`, { mode: 0o600 });
    await rename(temporaryPath, this.ledgerFilePath);
  }

  override async snapshot(): Promise<BudgetSnapshot> {
    this.assertOpen();
    return await super.snapshot();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await rm(this.lockPath, { force: true });
  }
}
