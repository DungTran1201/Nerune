import type { AsteroidDefinition } from "../domain/celestial-body-model.js";

export interface AsteroidSyncDiff {
  added: AsteroidDefinition[];
  removed: AsteroidDefinition[];
  updated: AsteroidDefinition[];
  unchanged: AsteroidDefinition[];
}

function asteroidChanged(
  a: AsteroidDefinition,
  b: AsteroidDefinition,
): boolean {
  return (
    a.name !== b.name ||
    a.description !== b.description ||
    a.content !== b.content ||
    a.enabled !== b.enabled ||
    a.scope !== b.scope ||
    a.priority !== b.priority ||
    a.colorHex !== b.colorHex ||
    a.size !== b.size ||
    a.orbitalRadius !== b.orbitalRadius ||
    a.orbitalAngle !== b.orbitalAngle
  );
}

/**
 * Computes an incremental diff keyed strictly by `resourceId` (never array index).
 * Unchanged asteroids retain their exact identity, orbit radius, and phase angle.
 */
export function diffAsteroidBeltItems(
  previous: readonly AsteroidDefinition[],
  next: readonly AsteroidDefinition[],
): AsteroidSyncDiff {
  const prevByResource = new Map<string, AsteroidDefinition>();
  for (const item of previous) {
    prevByResource.set(item.resourceId, item);
  }

  const nextByResource = new Map<string, AsteroidDefinition>();
  for (const item of next) {
    nextByResource.set(item.resourceId, item);
  }

  const added: AsteroidDefinition[] = [];
  const updated: AsteroidDefinition[] = [];
  const unchanged: AsteroidDefinition[] = [];
  const removed: AsteroidDefinition[] = [];

  for (const item of next) {
    const prev = prevByResource.get(item.resourceId);
    if (!prev) {
      added.push(item);
    } else if (asteroidChanged(prev, item)) {
      updated.push(item);
    } else {
      unchanged.push(item);
    }
  }

  for (const prev of previous) {
    if (!nextByResource.has(prev.resourceId)) {
      removed.push(prev);
    }
  }

  return { added, removed, updated, unchanged };
}
