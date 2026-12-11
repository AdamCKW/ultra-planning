import { describe, expect, it } from "vite-plus/test";

import {
  buildDockerCommand,
  gradeCodeCandidate,
  runCodeInSandbox,
  sandboxCandidateFilename,
} from "../../../eval/grading/code-sandbox.js";

import type {
  CodeSandboxConfig,
  SandboxExecutionResult,
} from "../../../eval/grading/code-sandbox.js";

async function fixtureExecutor(request: {
  code: string;
  input: string;
}): Promise<SandboxExecutionResult> {
  await Promise.resolve();
  return {
    status: "completed",
    exitCode: 0,
    stdout: request.code.includes("print(1)")
      ? "1\n"
      : request.input.trim() === "1"
        ? "2\n"
        : "0\n",
    stderr: "",
    reason: null,
  };
}

const config: CodeSandboxConfig = {
  image: `python:3.12@sha256:${"a".repeat(64)}`,
};

describe("isolated code grader", () => {
  it("uses the same language-specific candidate filename for writing and execution", () => {
    expect(sandboxCandidateFilename("python")).toBe("candidate.py");
    expect(sandboxCandidateFilename("javascript")).toBe("probe.mjs");
  });

  it("builds a pinned Docker command without host, project, home, credential, or network access", () => {
    const command = buildDockerCommand({
      config,
      candidateDirectory: "/tmp/ultrathinking-code-fixture",
      containerIdFile: "/tmp/ultrathinking-docker-config-fixture/container.cid",
      dockerConfigDirectory: "/tmp/ultrathinking-docker-config-fixture",
    });

    expect(command.command).toBe("docker");
    expect(command.args).toContain("--pull=never");
    expect(command.args).toContain("--network=none");
    expect(command.args).toContain("--read-only");
    expect(command.args).toContain("--cap-drop=ALL");
    expect(command.args).toContain("--security-opt=no-new-privileges");
    expect(command.args).toContain("--user=65534:65534");
    expect(command.args).toContain(
      "--mount=type=bind,source=/tmp/ultrathinking-code-fixture,target=/input,readonly",
    );
    expect(command.args).toContain("/input/candidate.py");
    expect(
      command.args.some((argument) => argument.includes("/Users/") || argument.includes("/home/")),
    ).toBe(false);
    expect(command.args.some((argument) => argument.includes("docker.sock"))).toBe(false);
    expect(command.environment).toMatchObject({
      HOME: "/tmp/ultrathinking-docker-config-fixture",
      DOCKER_CONFIG: "/tmp/ultrathinking-docker-config-fixture",
    });
    expect(
      buildDockerCommand({
        config: { ...config, memoryLimit: "512m", cpuLimit: "0.5", processLimit: 8 },
        candidateDirectory: "/tmp/candidate",
        containerIdFile: "/tmp/docker-config/container.cid",
        dockerConfigDirectory: "/tmp/docker-config",
      }).args,
    ).toEqual(expect.arrayContaining(["--memory=512m", "--cpus=0.5", "--pids-limit=8"]));
    expect(() =>
      buildDockerCommand({
        config: { ...config, image: "python:latest" },
        candidateDirectory: "/tmp/candidate",
        containerIdFile: "/tmp/docker-config/container.cid",
        dockerConfigDirectory: "/tmp/docker-config",
      }),
    ).toThrow(/sha256/i);
  });

  it("runs fixed JavaScript Probes with Node in the isolated sandbox", async () => {
    const command = buildDockerCommand({
      config: { ...config, image: `node:24-bookworm-slim@sha256:${"b".repeat(64)}` },
      candidateDirectory: "/tmp/ultrathinking-probe-fixture",
      containerIdFile: "/tmp/ultrathinking-docker-config-fixture/container.cid",
      dockerConfigDirectory: "/tmp/ultrathinking-docker-config-fixture",
      language: "javascript",
    });
    expect(command.args).toContain("node");
    expect(command.args).toContain("/input/probe.mjs");
    expect(command.args).toContain("--network=none");
    expect(command.args).toContain("--read-only");

    let executedLanguage: string | undefined;
    const result = await runCodeInSandbox(
      { code: "console.log('{}')", input: "", language: "javascript" },
      { ...config, image: `node:24-bookworm-slim@sha256:${"b".repeat(64)}` },
      async (request) => {
        executedLanguage = request.language;
        return {
          status: "completed",
          exitCode: 0,
          stdout: "{}\n",
          stderr: "",
          reason: null,
        };
      },
    );

    expect(executedLanguage).toBe("javascript");
    expect(result).toMatchObject({ status: "completed", exitCode: 0, stdout: "{}\n" });
  });

  it("grades passing and failing fixtures through an injected sandbox result", async () => {
    const tests = [
      { input: "1\n", expectedOutput: "2" },
      { input: "9\n", expectedOutput: "0" },
    ];

    await expect(
      gradeCodeCandidate("print(2)", tests, config, fixtureExecutor),
    ).resolves.toMatchObject({ status: "graded", correct: true });
    await expect(
      gradeCodeCandidate(
        "print(1)",
        [{ input: "1", expectedOutput: "2" }],
        config,
        fixtureExecutor,
      ),
    ).resolves.toMatchObject({ status: "graded", correct: false });
  });

  it("reports sandbox unavailability as ungraded without falling back to host execution", async () => {
    let calls = 0;
    const result = await gradeCodeCandidate(
      "dangerous candidate code",
      [
        { input: "1", expectedOutput: "2" },
        { input: "9", expectedOutput: "0" },
      ],
      config,
      async () => {
        calls += 1;
        await Promise.resolve();
        return {
          status: "unavailable",
          exitCode: null,
          stdout: "",
          stderr: "",
          reason: "Docker daemon unavailable.",
        };
      },
    );

    expect(calls).toBe(1);
    expect(result).toMatchObject({
      status: "ungraded",
      correct: null,
      reason: "Docker daemon unavailable.",
    });
  });
});
