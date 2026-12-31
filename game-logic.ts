/**
 * One Last Job - pure rules. No engine imports, so this file compiles and can be
 * unit-tested on its own before any scene wiring exists.
 *
 * Everything the game decides about greed, noise, exposure, time and score lives here.
 * src/game.ts should only call these functions and move nodes around.
 */

export type LootKind = 'coin' | 'gem' | 'idol';

export interface LootSpec {
  kind: LootKind;
  value: number;
  /** How much carrying this item slows the player, in load units. */
  load: number;
}

export const LOOT: Record<LootKind, LootSpec> = {
  coin: { kind: 'coin', value: 100, load: 1 },
  gem: { kind: 'gem', value: 250, load: 1.5 },
  idol: { kind: 'idol', value: 500, load: 2.5 },
};

/** A full run's budget. */
export const RUN_SECONDS = 60;

/** Exposure (0..100) that ends the run. */
export const EXPOSURE_LIMIT = 100;

/** Speed multiplier for a given carried load. 1 is empty-handed. */
export function speedForLoad(load: number): number {
  if (load <= 0) return 1;
  return 1 / (1 + 0.18 * load);
}

/** How loud the player is, 1 is empty-handed. Guards notice a louder player sooner. */
export function noiseForLoad(load: number): number {
  if (load <= 0) return 1;
  return 1 + 0.25 * load;
}

/** Exposure gained per second while a guard can see the player. */
export function exposurePerSecond(load: number, guardCount: number): number {
  const base = 18 + 6 * Math.max(0, guardCount - 1);
  return base * noiseForLoad(load);
}

/** Exposure lost per second while unseen, so hiding is a real option. */
export function exposureDecayPerSecond(): number {
  return 12;
}

export function addExposure(current: number, deltaSeconds: number, rate: number): number {
  const next = current + deltaSeconds * rate;
  if (next < 0) return 0;
  if (next > EXPOSURE_LIMIT) return EXPOSURE_LIMIT;
  return next;
}

export function isCaught(exposure: number): boolean {
  return exposure >= EXPOSURE_LIMIT;
}

/** Total value of the items carried. */
export function haulValue(kinds: LootKind[]): number {
  let total = 0;
  for (const kind of kinds) total += LOOT[kind].value;
  return total;
}

/** Total load of the items carried. */
export function haulLoad(kinds: LootKind[]): number {
  let total = 0;
  for (const kind of kinds) total += LOOT[kind].load;
  return total;
}

/**
 * Final score. Greed pays only if you also got out fast:
 * haul value, multiplied by up to 2x for finishing with time left.
 */
export function scoreForRun(kinds: LootKind[], secondsLeft: number): number {
  if (secondsLeft <= 0) return 0;
  const timeFactor = 1 + Math.max(0, Math.min(1, secondsLeft / RUN_SECONDS));
  return Math.round(haulValue(kinds) * timeFactor);
}

/** Rank label for the results screen. */
export function rankForRun(kinds: LootKind[], escaped: boolean): string {
  if (!escaped) return 'BUSTED';
  const value = haulValue(kinds);
  if (value >= 1000) return 'LEGEND';
  if (value >= 500) return 'CLEAN';
  if (value > 0) return 'SMALL TIME';
  return 'EMPTY HANDED';
}

/** m:ss for the HUD timer. */
export function formatClock(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(clamped / 60);
  const rest = clamped % 60;
  const padded = rest < 10 ? `0${rest}` : `${rest}`;
  return `${minutes}:${padded}`;
}
