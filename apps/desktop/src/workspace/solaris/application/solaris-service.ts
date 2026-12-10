import type {
  SolarisCatalogSnapshot,
  SolarisGrantSelectionResult,
  SolarisToolConfiguration,
  SolarisToolDetailSnapshot,
  SolarisToolTestResult,
} from "@vrm/platform-contracts";
import { getPlatformAPI, resolveApiBaseUrl, useAppStore } from "@vrm/app-core";

async function solarisApiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const store = useAppStore();
  const baseUrl = await resolveApiBaseUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };

  if (store.state.csrfToken) {
    headers["X-CSRF-Token"] = store.state.csrfToken;
  }
  if (store.state.sessionToken) {
    headers["Authorization"] = `Bearer ${store.state.sessionToken}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  const csrfHeader = res.headers.get("x-csrf-token");
  if (csrfHeader) {
    store.state.csrfToken = csrfHeader;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.message || `Solaris API request failed (${res.status})`,
    );
  }
  return data as T;
}

export async function fetchSolarisCatalog(): Promise<SolarisCatalogSnapshot> {
  return solarisApiFetch<SolarisCatalogSnapshot>(
    "/api/v1/tool-library/catalog",
  );
}

export async function fetchSolarisToolDetail(
  toolId: string,
): Promise<SolarisToolDetailSnapshot> {
  return solarisApiFetch<SolarisToolDetailSnapshot>(
    `/api/v1/tool-library/tools/${encodeURIComponent(toolId)}`,
  );
}

export async function saveSolarisToolConfig(
  toolId: string,
  values: Record<string, unknown>,
): Promise<{ configuration: SolarisToolConfiguration }> {
  return solarisApiFetch<{ configuration: SolarisToolConfiguration }>(
    `/api/v1/tool-library/configurations/${encodeURIComponent(toolId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ values }),
    },
  );
}

export async function resetSolarisToolConfig(
  toolId: string,
): Promise<{ configuration: SolarisToolConfiguration }> {
  return solarisApiFetch<{ configuration: SolarisToolConfiguration }>(
    `/api/v1/tool-library/configurations/${encodeURIComponent(toolId)}`,
    {
      method: "DELETE",
    },
  );
}

export async function executeSolarisToolTest(
  toolId: string,
  args: Record<string, unknown>,
): Promise<SolarisToolTestResult> {
  return solarisApiFetch<SolarisToolTestResult>(
    `/api/v1/tool-library/tools/${encodeURIComponent(toolId)}/test`,
    {
      method: "POST",
      body: JSON.stringify({ args }),
    },
  );
}

export async function revokeSolarisGrant(
  grantId: string,
): Promise<{ revoked: boolean; grantId: string }> {
  return solarisApiFetch<{ revoked: boolean; grantId: string }>(
    `/api/v1/tool-library/grants/${encodeURIComponent(grantId)}`,
    { method: "DELETE" },
  );
}

export async function pickSolarisDirectoryGrant(): Promise<SolarisGrantSelectionResult> {
  const api = getPlatformAPI();
  if (!api.toolLibrary?.pickDirectory) {
    return {
      canceled: true,
      errorCode: "desktop_required",
      errorMessage:
        "Native directory authorization is only available in Electron Desktop.",
    };
  }
  return api.toolLibrary.pickDirectory();
}

export async function pickSolarisFileGrant(): Promise<SolarisGrantSelectionResult> {
  const api = getPlatformAPI();
  if (!api.toolLibrary?.pickFile) {
    return {
      canceled: true,
      errorCode: "desktop_required",
      errorMessage:
        "Native file authorization is only available in Electron Desktop.",
    };
  }
  return api.toolLibrary.pickFile();
}
