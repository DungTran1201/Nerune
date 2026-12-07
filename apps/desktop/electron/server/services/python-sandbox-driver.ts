import { execFileSync } from "node:child_process";

export interface PythonBinarySpec {
  command: string;
  prefixArgs: string[];
  version: string;
}

export type PythonSandboxIsolationTier =
  "os_sandbox" | "unsandboxed_host_limits";

export interface PythonSandboxCapabilities {
  osIsolated: boolean;
  fsIsolated: boolean;
  netIsolated: boolean;
  memoryLimitEnforced: boolean;
  driverName: string;
}

export interface PythonSandboxDriver {
  readonly isolationTier: PythonSandboxIsolationTier;
  readonly capabilities: PythonSandboxCapabilities;
  buildSpawnSpec(
    pythonSpec: PythonBinarySpec,
    bootstrapArgs: string[],
    tmpDir: string,
  ): { command: string; args: string[] };
}

/**
 * Linux Bubblewrap (`bwrap`) OS-level sandbox driver enforcing read-only rootfs,
 * private tmpdir bind, and `--unshare-net` network namespace isolation.
 */
export class BubblewrapSandboxDriver implements PythonSandboxDriver {
  public readonly isolationTier = "os_sandbox" as const;
  public readonly capabilities: PythonSandboxCapabilities = {
    osIsolated: true,
    fsIsolated: true,
    netIsolated: true,
    memoryLimitEnforced: true,
    driverName: "linux-bubblewrap",
  };

  public buildSpawnSpec(
    pythonSpec: PythonBinarySpec,
    bootstrapArgs: string[],
    tmpDir: string,
  ): { command: string; args: string[] } {
    return {
      command: "bwrap",
      args: [
        "--ro-bind",
        "/",
        "/",
        "--bind",
        tmpDir,
        tmpDir,
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "--unshare-net",
        "--new-session",
        "--die-with-parent",
        "--chdir",
        tmpDir,
        pythonSpec.command,
        ...pythonSpec.prefixArgs,
        ...bootstrapArgs,
      ],
    };
  }
}

/**
 * Fallback driver when no OS-level filesystem/network sandbox is present.
 * Explicitly reports `osIsolated: false` so the Control Plane enforces a
 * fail-closed opt-in gate rather than masquerading as an OS sandbox.
 */
export class UnsandboxedHostPythonDriver implements PythonSandboxDriver {
  public readonly isolationTier = "unsandboxed_host_limits" as const;
  public readonly capabilities: PythonSandboxCapabilities;

  constructor(platform: NodeJS.Platform = process.platform) {
    this.capabilities = {
      osIsolated: false,
      fsIsolated: false,
      netIsolated: false,
      memoryLimitEnforced: platform !== "win32",
      driverName:
        platform === "win32"
          ? "windows-host-python-no-os-sandbox"
          : "posix-rlimit-no-fs-net-sandbox",
    };
  }

  public buildSpawnSpec(
    pythonSpec: PythonBinarySpec,
    bootstrapArgs: string[],
  ): { command: string; args: string[] } {
    return {
      command: pythonSpec.command,
      args: [...pythonSpec.prefixArgs, ...bootstrapArgs],
    };
  }
}

let cachedBwrapAvailable: boolean | null = null;

function isBubblewrapAvailable(): boolean {
  if (cachedBwrapAvailable !== null) return cachedBwrapAvailable;
  if (process.platform !== "linux") {
    cachedBwrapAvailable = false;
    return false;
  }
  try {
    execFileSync("bwrap", ["--version"], {
      timeout: 2000,
      stdio: "ignore",
    });
    cachedBwrapAvailable = true;
  } catch {
    cachedBwrapAvailable = false;
  }
  return cachedBwrapAvailable;
}

export function resolveDefaultPythonSandboxDriver(): PythonSandboxDriver {
  if (
    process.env["YCW_DISABLE_OS_SANDBOX"] !== "1" &&
    isBubblewrapAvailable()
  ) {
    return new BubblewrapSandboxDriver();
  }
  return new UnsandboxedHostPythonDriver(process.platform);
}
