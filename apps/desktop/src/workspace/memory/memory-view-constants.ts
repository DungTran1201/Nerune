import type { MemoryGraphPartitionMode } from "@vrm/platform-contracts";

export type FlyoutMode = "claim" | "settings" | "ingest" | null;
export type SettingsTab =
  "layout" | "policy" | "sources" | "activity" | "trash";

export const PARTITION_OPTIONS: Array<{
  mode: MemoryGraphPartitionMode;
  label: string;
  desc: string;
  icon: string;
}> = [
  {
    mode: "topic",
    label: "Topic (Default)",
    desc: "Group by inferred memory topics",
    icon: "tag",
  },
  {
    mode: "content",
    label: "Content Similarity",
    desc: "Cluster semantically related statements",
    icon: "brain",
  },
  {
    mode: "type",
    label: "Knowledge Type",
    desc: "Fact, Preference, Constraint, Goal, Habit",
    icon: "layers",
  },
  {
    mode: "trust",
    label: "Trust State",
    desc: "Corroborated, Unverified, Contested",
    icon: "shield",
  },
  {
    mode: "visibility",
    label: "Visibility Scope",
    desc: "Global Recall, Agent Scoped, Hidden",
    icon: "eye",
  },
  {
    mode: "agent",
    label: "Learned Agent",
    desc: "Group by companion persona",
    icon: "agents",
  },
];

/** Formats an ISO timestamp string for Memory Observatory display. */
export function formatMemoryDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
