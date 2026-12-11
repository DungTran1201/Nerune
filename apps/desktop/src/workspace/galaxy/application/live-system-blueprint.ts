import type { BeltLayoutPattern } from "../domain/celestial-body-model.js";
import type { BeltBlueprint } from "../catalog/galaxy-layouts.js";

export function createBeltBlueprintSafe(
  pattern: BeltLayoutPattern,
  innerRadius: number,
  outerRadius: number,
  inclination: number,
  density: number,
  baseColorHex: string,
  accentColorHex: string,
  bandCount: 1 | 2 | 3,
): BeltBlueprint {
  return {
    pattern,
    innerRadius,
    outerRadius,
    inclination,
    density,
    baseColorHex,
    accentColorHex,
    bandCount,
  };
}
