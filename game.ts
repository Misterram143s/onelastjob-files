import './game-data.js';
/**
 * Third person game template - third-person character controller setup.
 *
 * One Last Job: the game mode spawns the RunDirector itself, so the level builds at play start
 * and nothing has to be placed in the editor. This build logs every step to the dev console.
 */

import * as ENGINE from '@gnsx/genesys.js';

import { RunDirector } from './nodes/RunDirector.js';
import { ThirdPersonPlayer } from './player.js';

console.log('[OLJ] game.ts v3 loaded');

@ENGINE.GameClass()
class ThirdPersonGameMode extends ENGINE.GameMode {
  private director: RunDirector | null = null;
  private complained = false;
  private attempts = 0;

  constructor() {
    super();
  }

  public override initialize(options?: ENGINE.GameModeOptions): void {
    super.initialize({
      ...options,
      pawnFactory: async () => ThirdPersonPlayer.create(),
    });
    console.log('[OLJ] game mode initialized');
  }

  public override beginPlay(): boolean {
    if (!super.beginPlay()) {
      console.warn('[OLJ] GameMode.beginPlay returned false');
      return false;
    }
    console.log('[OLJ] GameMode.beginPlay running');
    this.ensureDirector();
    return true;
  }

  /** Safety net: if the director is missing or never began play, fix it on the next frame. */
  public override tickPrePhysics(deltaTime: number): void {
    super.tickPrePhysics(deltaTime);
    if (!this.director || !this.director.isPlaying()) {
      this.ensureDirector();
    }
  }

  private ensureDirector(): void {
    if (this.attempts > 3) return;
    this.attempts += 1;
    try {
      const world = this.getWorld();
      if (!world) {
        if (!this.complained) {
          this.complained = true;
          console.error('[OLJ] getWorld() was null - cannot spawn the director');
        }
        return;
      }

      if (!this.director) {
        const existing = world.getNodeByName<RunDirector>('RunDirector');
        if (existing) {
          this.director = existing;
          console.log('[OLJ] found an existing RunDirector in the world');
        } else {
          const created = new RunDirector();
          created.name = 'RunDirector';
          world.add(created);
          this.director = created;
          console.log('[OLJ] RunDirector created and added to the world');
        }
      }

      if (!this.director.isPlaying()) {
        const began = this.director.beginPlay();
        console.log('[OLJ] director.beginPlay() ->', began);
      } else {
        console.log('[OLJ] director is playing');
      }
    } catch (error) {
      this.complained = true;
      console.error('[OLJ] spawning the RunDirector threw:', error);
    }
  }
}

class ThirdPersonGame extends ENGINE.BaseGameLoop {
}

export function main(container: HTMLElement, options?: Partial<ENGINE.BaseGameLoopOptions>): ENGINE.IGameLoop {
  const mergedOptions: Partial<ENGINE.BaseGameLoopOptions> = {
    ...options,
    defaultGameModeClass: ThirdPersonGameMode,
  };
  const game = new ThirdPersonGame(container, mergedOptions);
  return game;
}
