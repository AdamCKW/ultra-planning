import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { buildEvidenceCohort } from "../../../eval/evidence/prepare.js";

import type { HoverSourceRow, MusiqueSourceRow } from "../../../eval/evidence/prepare.js";

function musiqueRow(index: number, answerable: boolean): MusiqueSourceRow {
  return {
    id: `2hop__musique-${String(index)}`,
    question: `Question ${String(index)}?`,
    answer: `Answer ${String(index)}`,
    answer_aliases: [`Alias ${String(index)}`],
    answerable,
    paragraphs: [
      {
        idx: 0,
        title: `Support ${String(index)}`,
        paragraph_text: `Supporting text for ${String(index)}.`,
        is_supporting: true,
      },
      {
        idx: 1,
        title: `Distractor ${String(index)}`,
        paragraph_text: `Distracting text for ${String(index)}.`,
        is_supporting: false,
      },
    ],
  };
}

function hoverRow(
  index: number,
  numHops: 3 | 4,
  label: "SUPPORTED" | "NOT_SUPPORTED",
): HoverSourceRow {
  const uid = `hover-${String(numHops)}-${label.toLocaleLowerCase("en-US")}-${String(index)}`;
  const supportingFacts = Array.from({ length: numHops }, (_, factIndex) => {
    const fact: [string, number] = [`Page ${uid} ${String(factIndex)}`, factIndex];
    return fact;
  });
  return {
    uid,
    claim: `Claim ${uid}.`,
    label,
    num_hops: numHops,
    supporting_facts: supportingFacts,
  };
}

describe("evidence cohort preparation", () => {
  it("selects 10 answerable and 10 unanswerable MuSiQue tasks plus balanced 3/4-hop HoVer claims", () => {
    const musiqueRows = [
      ...Array.from({ length: 12 }, (_, index) => musiqueRow(index, true)),
      ...Array.from({ length: 12 }, (_, index) => musiqueRow(index + 12, false)),
    ];
    const hoverRows = [
      ...Array.from({ length: 5 }, (_, index) => hoverRow(index, 3, "SUPPORTED")),
      ...Array.from({ length: 5 }, (_, index) => hoverRow(index + 5, 3, "NOT_SUPPORTED")),
      ...Array.from({ length: 5 }, (_, index) => hoverRow(index + 10, 4, "SUPPORTED")),
      ...Array.from({ length: 5 }, (_, index) => hoverRow(index + 15, 4, "NOT_SUPPORTED")),
    ];
    const cohort = buildEvidenceCohort({
      musiqueRows,
      hoverRows,
      lookupWikiDocument: (title) => `Wikipedia text for ${title}.`,
    });

    expect(cohort.counts).toEqual({
      musiqueAnswerable: 10,
      musiqueUnanswerable: 10,
      hover3HopSupported: 5,
      hover3HopNotSupported: 5,
      hover4HopSupported: 5,
      hover4HopNotSupported: 5,
      total: 40,
    });
    expect(cohort.tasks).toHaveLength(40);
    for (const task of cohort.tasks) {
      const graderData = z
        .object({
          candidateParagraphIds: z.array(z.string()),
          goldParagraphIds: z.array(z.string()),
        })
        .parse(task.graderData);
      const promptParagraphIds = [...task.prompt.matchAll(/^Paragraph ID: (.+)$/gm)].map(
        (match) => match[1],
      );
      expect(promptParagraphIds).toEqual(graderData.candidateParagraphIds);
      expect(graderData.goldParagraphIds.every((id) => promptParagraphIds.includes(id))).toBe(true);
    }

    const supportedHover = cohort.tasks.find(
      (task) => task.id.includes("hover") && task.expectedAnswer === "SUPPORTED",
    );
    const unsupportedHover = cohort.tasks.find(
      (task) => task.id.includes("hover") && task.expectedAnswer === "NOT_SUPPORTED",
    );
    expect(supportedHover?.prompt).toContain("For SUPPORTED, cite every paragraph that supports");
    expect(unsupportedHover?.prompt).toContain(
      "For NOT_SUPPORTED, cite paragraphs that contradict the claim or show the supplied evidence does not establish it",
    );
    expect(unsupportedHover?.prompt).toContain('"support":["paragraph ID", ...]');
  });
});
