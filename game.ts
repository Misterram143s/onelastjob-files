import './game-data.js';
/**
 * Third person game template - third-person character controller setup.
 *
 * One Last Job: the game mode spawns the RunDirector itself, so the level builds at play start
 * and nothing has to be placed in the editor.
 *
 * This build (v4) writes every step to an on-screen overlay in the top-left corner, so the run can
 * be diagnosed without the browser DevTools, and drops a large bright magenta box a few metres in
 * front of the player so a successful spawn is unmistakable.
 */

import * as THREE from 'three';

import * as ENGINE from '@gnsx/genesys.js';

import { RunDirector } from './nodes/RunDirector.js';
import { ThirdPersonPlayer } from './player.js';

/** Lines written to the overlay, kept so the log survives before the page body exists. */
const OVERLAY_LINES: string[] = [];
let overlay: HTMLDivElement | null = null;

function oljLog(message: string): void {
  const line = `[OLJ] ${message}`;
  OVERLAY_LINES.push(line);
  try {
    console.log(line);
  } catch {
    // console is not always available; the overlay is the channel that matters.
  }
  flushOverlay();
}

function flushOverlay(): void {
  if (overlay) overlay.textContent = OVERLAY_LINES.join('\n');
}

/** Creates the fixed-position overlay the first time it is needed. No stylesheet required. */
function ensureOverlay(): void {
  if (overlay || typeof document === 'undefined' || !document.body) return;
  const el = document.createElement('div');
  el.id = 'olj-log';
  el.style.position = 'fixed';
  el.style.left = '10px';
  el.style.top = '10px';
  el.style.zIndex = '2147483647';
  el.style.maxWidth = '78vw';
  el.style.maxHeight = '60vh';
  el.style.overflow = 'hidden';
  el.style.padding = '10px 12px';
  el.style.background = 'rgba(0, 0, 0, 0.8)';
  el.style.color = '#7CFC9B';
  el.style.font = '13px/1.45 monospace';
  el.style.whiteSpace = 'pre-wrap';
  el.style.pointerEvents = 'none';
  el.style.borderRadius = '6px';
  el.textContent = OVERLAY_LINES.join('\n') || '[OLJ] overlay ready';
  document.body.appendChild(el);
  overlay = el;
  flushOverlay();
}

oljLog('game.ts v4 loaded');

@ENGINE.GameClass()
class ThirdPersonGameMode extends ENGINE.GameMode {
  private director: RunDirector | null = null;
  private attempts = 0;
  private marker: ENGINE.MeshNode | null = null;

  constructor() {
    super();
  }

  public override initialize(options?: ENGINE.GameModeOptions): void {
    super.initialize({
      ...options,
      pawnFactory: async () => ThirdPersonPlayer.create(),
    });
    ensureOverlay();
    oljLog('game mode initialize ran');
  }

  public override beginPlay(): boolean {
    if (!super.beginPlay()) {
      oljLog('GameMode.beginPlay returned false');
      return false;
    }
    ensureOverlay();
    oljLog('GameMode.beginPlay ran');
    this.ensureDirector();
    return true;
  }

  /** Retries the spawn for a few frames if the world or the director was not ready yet. */
  public override tickPrePhysics(deltaTime: number): void {
    super.tickPrePhysics(deltaTime);
    if (!this.director || !this.director.isPlaying()) {
      this.ensureDirector();
    }
    this.placeMarker();
  }

  private ensureDirector(): void {
    if (this.attempts > 3) return;
    this.attempts += 1;
    try {
      const world = this.getWorld();
      if (!world) {
        oljLog(`attempt ${this.attempts}: getWorld() returned null`);
        return;
      }
      oljLog(`attempt ${this.attempts}: world found`);

      if (!this.director) {
        const existing = world.getNodeByName<RunDirector>('RunDirector');
        if (existing) {
          this.director = existing;
          oljLog('found an existing RunDirector');
        } else {
          const created = new RunDirector();
          created.name = 'RunDirector';
          world.add(created);
          this.director = created;
          oljLog('RunDirector created and added to the world');
        }
      }

      if (!this.director.isPlaying()) {
        const began = this.director.beginPlay();
        oljLog(`director.beginPlay() returned ${String(began)}`);
      } else {
        oljLog('director is already playing');
      }

      const world2 = this.getWorld();
      if (world2) {
        const names = ['LootA', 'LootB', 'LootC', 'Exit', 'Guard'];
        const found = names.filter((n) => world2.getNodeByName<ENGINE.SceneNode>(n) !== null);
        oljLog(`level nodes present: ${found.length > 0 ? found.join(', ') : 'none'}`);
      }
    } catch (error) {
      this.attempts = 99;
      const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      oljLog(`SPAWN THREW: ${text}`);
    }
  }

  /** A large bright box in front of the player, so a working spawn is impossible to miss. */
  private placeMarker(): void {
    if (this.marker) return;
    try {
      const world = this.getWorld();
      if (!world) return;
      const pawn = world.getFirstPlayerPawn();
      if (!pawn) return;

      const forward = pawn.forwardDirection();
      const spot = pawn.position.clone().add(forward.multiplyScalar(4));
      spot.y = pawn.position.y + 1.2;

      const box = new ENGINE.MeshNode();
      box.name = 'OLJMarker';
      box.initialize({
        geometry: new THREE.BoxGeometry(2.4, 2.4, 2.4),
        material: new THREE.MeshStandardMaterial({ color: 0xff2fd0, emissive: 0xff2fd0, emissiveIntensity: 0.9 }),
      });
      box.position.copy(spot);
      world.add(box);
      this.marker = box;
      oljLog(`marker placed at ${spot.x.toFixed(1)}, ${spot.y.toFixed(1)}, ${spot.z.toFixed(1)}`);
    } catch (error) {
      this.marker = null;
      const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      oljLog(`marker threw: ${text}`);
    }
  }
}

class ThirdPersonGame extends ENGINE.BaseGameLoop {
}

export function main(container: HTMLElement, options?: Partial<ENGINE.BaseGameLoopOptions>): ENGINE.IGameLoop {
  ensureOverlay();
  oljLog('main() called');

  const mergedOptions: Partial<ENGINE.BaseGameLoopOptions> = {
    ...options,
    defaultGameModeClass: ThirdPersonGameMode,
  };
  const game = new ThirdPersonGame(container, mergedOptions);
  return game;
}
