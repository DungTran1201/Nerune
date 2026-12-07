export interface HealthCheckPayload {
  status?: string;
  version?: string;
  instanceId?: string;
}

/**
 * Verifies that an HTTP server on localhost implements the YourCustomWaifu
 * Control Plane health contract and, when specified, matches the expected instance nonce.
 */
export async function verifyRunningAuthServer(
  port: number,
  expectedInstanceId?: string,
  timeoutMs = 2000,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as HealthCheckPayload;
    if (
      !data ||
      data.status !== "healthy" ||
      typeof data.version !== "string" ||
      data.version.length === 0
    ) {
      return false;
    }
    if (expectedInstanceId && data.instanceId !== expectedInstanceId) {
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
