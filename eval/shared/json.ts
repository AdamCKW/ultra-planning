import { readFile } from "node:fs/promises";

import { z } from "zod";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export const jsonValueSchema = z.json();
export const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

function formatIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map(
      (issue) => `${issue.path.length === 0 ? "(root)" : issue.path.join(".")}: ${issue.message}`,
    )
    .join("; ");
}

export function parseWith<Schema extends z.ZodType>(
  schema: Schema,
  value: JsonValue,
  label: string,
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`Invalid ${label}: ${formatIssues(result.error.issues)}`);
  return result.data;
}

export function parseJson(text: string, label: string): JsonValue {
  try {
    return jsonValueSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(
      `Invalid ${label} JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

export async function readJsonFile<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  label: string,
): Promise<z.output<Schema>> {
  return parseWith(schema, parseJson(await readFile(path, "utf8"), `${label} ${path}`), label);
}

export function parseJsonLines<Schema extends z.ZodType>(
  content: string,
  schema: Schema,
  label: string,
): z.output<Schema>[] {
  const rows: z.output<Schema>[] = [];
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (line.trim().length === 0 || line.trimStart().startsWith("#")) continue;
    const lineLabel = `${label} on line ${String(index + 1)}`;
    rows.push(parseWith(schema, parseJson(line, lineLabel), lineLabel));
  }
  return rows;
}
