import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { z } from "zod";

import type { TaskGrade } from "./graders.js";

type SandboxStatus = "completed" | "unavailable" | "timeout" | "output-limit";

export interface SandboxExecutionResult {
  status: SandboxStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  reason: string | null;
}

export const codeSandboxConfigSchema = z
  .object({
    image: z
      .string()
      .regex(
        /^[A-Za-z0-9./:_-]+@sha256:[a-f0-9]{64}$/,
        "Code sandbox images must be pinned by sha256 digest; mutable tags are not accepted.",
      ),
    command: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(100).max(60_000).optional(),
    maximumOutputBytes: z.number().int().min(1).max(1_048_576).optional(),
    memoryLimit: z
      .string()
      .regex(/^[1-9][0-9]*(?:m|g)$/)
      .optional(),
    cpuLimit: z
      .string()
      .regex(/^[0-9]+(?:\.[0-9]+)?$/)
      .refine((value) => Number(value) > 0, "cpuLimit must be a positive decimal number.")
      .optional(),
    processLimit: z.number().int().min(1).max(256).optional(),
  })
  .strict();
export type CodeSandboxConfig = z.infer<typeof codeSandboxConfigSchema>;

export type CodeExecutionLanguage = "python" | "javascript";

export function sandboxCandidateFilename(language: CodeExecutionLanguage): string {
  return language === "javascript" ? "probe.mjs" : "candidate.py";
}

export interface CodeExecutionRequest {
  code: string;
  input: string;
  language: CodeExecutionLanguage;
}

export type CodeExecutor = (
  request: CodeExecutionRequest,
  config: CodeSandboxConfig,
) => Promise<SandboxExecutionResult>;

interface DockerCommand {
  command: string;
  args: string[];
  environment: NodeJS.ProcessEnv;
  containerIdFile: string;
  timeoutMs: number;
  maximumOutputBytes: number;
}

export function buildDockerCommand(options: {
  config: CodeSandboxConfig;
  candidateDirectory: string;
  containerIdFile: string;
  dockerConfigDirectory: string;
  language?: CodeExecutionLanguage;
}): DockerCommand {
  const config = codeSandboxConfigSchema.parse(options.config);
  const language = options.language ?? "python";
  if (!path.isAbsolute(options.containerIdFile))
    throw new Error("Docker cidfile path must be absolute.");
  if (options.candidateDirectory.includes(","))
    throw new Error("Candidate directory cannot contain commas for a Docker mount.");
  const candidateFile = sandboxCandidateFilename(language);
  const runtime = language === "javascript" ? "node" : "python3";
  const mount = `type=bind,source=${options.candidateDirectory},target=/input,readonly`;
  return {
    command: config.command ?? "docker",
    args: [
      "run",
      "--rm",
      "--pull=never",
      "--interactive",
      "--network=none",
      "--read-only",
      `--memory=${config.memoryLimit ?? "256m"}`,
      `--cpus=${config.cpuLimit ?? "1"}`,
      `--pids-limit=${String(config.processLimit ?? 32)}`,
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--user=65534:65534",
      "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m",
      "--ulimit=cpu=10",
      "--ulimit=nofile=64",
      "--shm-size=16m",
      `--cidfile=${options.containerIdFile}`,
      `--mount=${mount}`,
      "--workdir=/tmp",
      "--env=HOME=/tmp",
      "--env=PATH=/usr/local/bin:/usr/bin:/bin",
      "--entrypoint",
      runtime,
      config.image,
      `/input/${candidateFile}`,
    ],
    environment: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      HOME: options.dockerConfigDirectory,
      DOCKER_CONFIG: options.dockerConfigDirectory,
    },
    containerIdFile: options.containerIdFile,
    timeoutMs: config.timeoutMs ?? 3000,
    maximumOutputBytes: config.maximumOutputBytes ?? 64 * 1024,
  };
}

function terminateProcessGroup(child: ReturnType<typeof spawn>): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

async function runDockerControlCommand(
  command: DockerCommand,
  arguments_: string[],
): Promise<void> {
  await new Promise<void>((resolve) => {
    let isSettled = false;
    let child: ReturnType<typeof spawn> | undefined;
    const finish = (): void => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (child !== undefined) terminateProcessGroup(child);
      finish();
    }, 2000);
    try {
      child = spawn(command.command, arguments_, {
        env: command.environment,
        detached: true,
        stdio: "ignore",
      });
      child.on("error", finish);
      child.on("close", finish);
    } catch {
      finish();
    }
  });
}

async function cleanupContainer(command: DockerCommand): Promise<void> {
  let contents: string;
  try {
    contents = await readFile(command.containerIdFile, "utf8");
  } catch {
    return;
  }
  const containerId = contents.trim();
  if (!/^[a-f0-9]{12,64}$/i.test(containerId)) return;
  await runDockerControlCommand(command, ["kill", containerId]);
  await runDockerControlCommand(command, ["rm", "--force", containerId]);
}

async function execute(command: DockerCommand, input: string): Promise<SandboxExecutionResult> {
  return await new Promise((resolve) => {
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let isStopping = false;
    let isSettled = false;
    const output = (): { stdout: string; stderr: string } => ({
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: Buffer.concat(stderr).toString("utf8"),
    });
    const finish = (result: SandboxExecutionResult): void => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(command.command, command.args, {
      env: command.environment,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const forceStop = (status: "timeout" | "output-limit", reason: string): void => {
      if (isStopping) return;
      isStopping = true;
      terminateProcessGroup(child);
      const result: SandboxExecutionResult = { status, exitCode: null, ...output(), reason };
      void cleanupContainer(command).finally(() => {
        finish(result);
      });
    };
    const timer = setTimeout(() => {
      forceStop("timeout", `Code sandbox exceeded ${String(command.timeoutMs)} ms.`);
    }, command.timeoutMs);
    const capture = (target: Buffer[]) => (chunk: Buffer) => {
      outputBytes += chunk.byteLength;
      if (outputBytes > command.maximumOutputBytes) {
        forceStop(
          "output-limit",
          `Code sandbox output exceeded ${String(command.maximumOutputBytes)} bytes.`,
        );
        return;
      }
      target.push(chunk);
    };

    child.stdout.on("data", capture(stdout));
    child.stderr.on("data", capture(stderr));
    child.on("error", (error: Error) => {
      finish({
        status: "unavailable",
        exitCode: null,
        ...output(),
        reason: `Isolated Docker runtime unavailable: ${error.message}`,
      });
    });
    child.on("close", (exitCode: number | null) => {
      if (isStopping) return;
      const captured = output();
      const isRuntimeMissing =
        exitCode === null ||
        /cannot connect to the docker daemon|error during connect|permission denied.*docker|docker\.sock|unable to find image|pull access denied|executable file not found|no such file or directory/i.test(
          captured.stderr,
        );
      finish({
        status: isRuntimeMissing ? "unavailable" : "completed",
        exitCode,
        ...captured,
        reason: isRuntimeMissing
          ? "Pinned sandbox image or Docker runtime is unavailable; candidate code was not run on the host."
          : null,
      });
    });
    child.stdin.end(input);
  });
}

async function runDocker(
  request: CodeExecutionRequest,
  config: CodeSandboxConfig,
): Promise<SandboxExecutionResult> {
  const candidateDirectory = await mkdtemp(path.join(tmpdir(), "ultrathinking-code-"));
  const dockerConfigDirectory = await mkdtemp(path.join(tmpdir(), "ultrathinking-docker-config-"));
  try {
    const candidateFile = sandboxCandidateFilename(request.language);
    await writeFile(path.join(candidateDirectory, candidateFile), request.code, { mode: 0o444 });
    await chmod(candidateDirectory, 0o755);
    const command = buildDockerCommand({
      config,
      candidateDirectory,
      containerIdFile: path.join(dockerConfigDirectory, "container.cid"),
      dockerConfigDirectory,
      language: request.language,
    });
    return await execute(command, request.input);
  } catch (error) {
    return {
      status: "unavailable",
      exitCode: null,
      stdout: "",
      stderr: "",
      reason: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await Promise.all([
      rm(candidateDirectory, { recursive: true, force: true }),
      rm(dockerConfigDirectory, { recursive: true, force: true }),
    ]);
  }
}

export async function runCodeInSandbox(
  request: CodeExecutionRequest,
  config: CodeSandboxConfig,
  executeCode: CodeExecutor = runDocker,
): Promise<SandboxExecutionResult> {
  return await executeCode(request, codeSandboxConfigSchema.parse(config));
}

interface CodeTestCase {
  input: string;
  expectedOutput: string;
}

export async function gradeCodeCandidate(
  code: string,
  tests: readonly CodeTestCase[],
  config: CodeSandboxConfig,
  executeCode: CodeExecutor = runDocker,
): Promise<TaskGrade> {
  if (tests.length === 0) {
    return {
      status: "ungraded",
      correct: null,
      reason: "Code grader requires at least one frozen test case.",
    };
  }
  let passedTests = 0;
  for (const testCase of tests) {
    const result = await executeCode({ code, input: testCase.input, language: "python" }, config);
    if (result.status !== "completed") {
      return {
        status: "ungraded",
        correct: null,
        reason: result.reason ?? `Sandbox status was ${result.status}.`,
      };
    }
    if (result.exitCode === 0 && result.stdout.trim() === testCase.expectedOutput.trim()) {
      passedTests += 1;
    }
  }
  return {
    status: "graded",
    correct: passedTests === tests.length,
    reason: null,
  };
}
