import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { IngestGrantRegistry } from "./ingest-grant-registry.js";
import { getAllowedWindows } from "./main-state.js";
import { validateIpcSender } from "./security.js";
import { registerAuthIpcHandlers } from "./ipc/register-auth-ipc.js";
import { registerStageIpcHandlers } from "./ipc/register-stage-ipc.js";
import { registerWorkspaceIpcHandlers } from "./ipc/register-workspace-ipc.js";

export type AuthorizedIpcRegister = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => TResult,
) => void;

export function registerIpcHandlers(
  ingestGrantRegistry: IngestGrantRegistry,
): void {
  const handleAuthorized: AuthorizedIpcRegister = (channel, handler) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!validateIpcSender(event.sender, getAllowedWindows())) {
        throw new Error("Unauthorized IPC sender");
      }
      return handler(event, ...(args as any));
    });
  };

  registerAuthIpcHandlers(handleAuthorized);
  registerStageIpcHandlers(handleAuthorized);
  registerWorkspaceIpcHandlers(handleAuthorized, ingestGrantRegistry);
}
