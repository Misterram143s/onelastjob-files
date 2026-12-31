import './game-data.js';
/**
 * Third person game template - third-person character controller setup.
 *
 * One Last Job addition: the game mode spawns the RunDirector at the start of play, so the
 * level builds itself and nothing has to be placed in the editor.
 */

import * as ENGINE from '@gnsx/genesys.js';

import { RunDirector } from './nodes/RunDirector.js';
import { ThirdPersonPlayer } from './player.js';

@ENGINE.GameClass()
class ThirdPersonGameMode extends ENGINE.GameMode {
  constructor() {
    super();
  }

  public override initialize(options?: ENGINE.GameModeOptions): void {
    super.initialize({
      ...options,
      pawnFactory: async () => ThirdPersonPlayer.create(),
    });
  }

  public override beginPlay(): boolean {
    if (!super.beginPlay()) return false;
    const world = this.getWorld();
    if (world && !world.getNodeByName<ENGINE.SceneNode>('RunDirector')) {
      const director = new RunDirector();
      director.name = 'RunDirector';
      world.add(director);
    }
    return true;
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
