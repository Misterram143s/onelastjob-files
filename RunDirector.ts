/**
 * One Last Job - the run director.
 *
 * Place ONE of these in the scene (Place panel -> RunDirector). It finds the pickups, the exit zone
 * and the guard by name, drives the clock, exposure and HUD, and scores the run.
 *
 * Every engine call here is taken from @gnsx/genesys.js 21.0.1 type declarations:
 *   SceneNode.beginPlay / tickPostPhysics / getWorld / getNodeByName / forwardDirection
 *   PickupNode.onPickup / reset
 *   TriggerZoneNode.onActorEntered
 *   World.getFirstPlayerPawn / World.uiManager
 *   BasePawnMovementNode.speedMultipliers
 *   NumberDisplay / ProgressBar / CenterMessage (constructor(ui, options), initialize(), setValue(), show())
 */

import * as ENGINE from '@gnsx/genesys.js';

import {
  type LootKind,
  RUN_SECONDS,
  addExposure,
  exposureDecayPerSecond,
  exposurePerSecond,
  formatClock,
  haulLoad,
  haulValue,
  isCaught,
  rankForRun,
  scoreForRun,
  speedForLoad,
} from '../game-logic.js';

interface LootEntry {
  node: ENGINE.PickupNode;
  kind: LootKind;
}

@ENGINE.GameClass()
export class RunDirector extends ENGINE.SceneNode {
  @ENGINE.property({
    label: 'Loot plan',
    description: 'nodeName:kind pairs, comma separated. Kinds are coin, gem or idol.',
  })
  public lootPlan = 'LootA:coin,LootB:gem,LootC:idol';

  @ENGINE.property({ label: 'Guard node name', description: 'The node that sweeps the room.' })
  public guardName = 'Guard';

  @ENGINE.property({ label: 'Exit node name', description: 'The trigger zone the player escapes through.' })
  public exitName = 'Exit';

  @ENGINE.property({ label: 'Guard sight range (m)' })
  public guardRange = 7;

  @ENGINE.property({ label: 'Guard half angle (degrees)' })
  public guardHalfAngle = 55;

  @ENGINE.property({ label: 'Seconds before a new run' })
  public restartDelay = 4;

  private carried: LootKind[] = [];
  private secondsLeft = RUN_SECONDS;
  private exposure = 0;
  private running = false;
  private sinceEnd = 0;
  private guard: ENGINE.SceneNode | null = null;
  private pickups: LootEntry[] = [];
  private haulDisplay: ENGINE.NumberDisplay | null = null;
  private clockDisplay: ENGINE.NumberDisplay | null = null;
  private exposureBar: ENGINE.ProgressBar | null = null;
  private center: ENGINE.CenterMessage | null = null;

  public override beginPlay(): boolean {
    if (!super.beginPlay()) return false;
    const world = this.getWorld();
    if (!world) return true;
    this.buildWidgets(world);
    this.bindScene();
    this.resetRun();
    return true;
  }

  public override tickPostPhysics(deltaTime: number): void {
    super.tickPostPhysics(deltaTime);
    if (!this.running) {
      this.sinceEnd += deltaTime;
      if (this.sinceEnd >= this.restartDelay) this.resetRun();
      return;
    }

    this.secondsLeft = Math.max(0, this.secondsLeft - deltaTime);
    this.updateExposure(deltaTime);
    this.updateHud();

    if (isCaught(this.exposure)) {
      this.endRun(false);
    } else if (this.secondsLeft <= 0) {
      this.endRun(true);
    }
  }

  /** Creates the HUD widgets against the world's UI manager. */
  private buildWidgets(world: ENGINE.World): void {
    this.haulDisplay = new ENGINE.NumberDisplay(world.uiManager, {
      label: 'HAUL',
      prefix: '$',
      initialValue: 0,
      minValue: 0,
    });
    this.clockDisplay = new ENGINE.NumberDisplay(world.uiManager, {
      label: 'TIME',
      initialValue: RUN_SECONDS,
      minValue: 0,
    });
    this.exposureBar = new ENGINE.ProgressBar(world.uiManager, {
      currentValue: 0,
      maxValue: 100,
      minValue: 0,
      fillColor: '#f97316',
    });
    this.center = new ENGINE.CenterMessage(world.uiManager, {});

    void this.haulDisplay.initialize();
    void this.clockDisplay.initialize();
    void this.exposureBar.initialize();
    void this.center.initialize();
  }

  /** Binds the pickups and the exit zone found by name in the scene. */
  private bindScene(): void {
    this.pickups = [];
    for (const part of this.lootPlan.split(',')) {
      const [name, kind] = part.split(':').map((value) => value.trim());
      if (!name || !kind) continue;
      const node = this.getNodeByName<ENGINE.PickupNode>(name);
      if (!node) continue;
      const lootKind = kind as LootKind;
      node.onPickup.add(() => this.collect(lootKind));
      this.pickups.push({ node, kind: lootKind });
    }

    const exit = this.getNodeByName<ENGINE.TriggerZoneNode>(this.exitName);
    if (exit) {
      exit.onActorEntered.add(() => {
        if (this.running) this.endRun(true);
      });
    }

    this.guard = this.getNodeByName<ENGINE.SceneNode>(this.guardName);
  }

  private collect(kind: LootKind): void {
    if (!this.running) return;
    this.carried.push(kind);
    this.applyLoad();
    this.updateHud();
  }

  /** Carrying more slows the player, through the movement node's stacking speed multipliers. */
  private applyLoad(): void {
    const world = this.getWorld();
    const pawn = world ? world.getFirstPlayerPawn() : null;
    if (!pawn) return;
    const movement = pawn.getNodes(ENGINE.CharacterMovementNode)[0];
    if (!movement) return;
    movement.speedMultipliers.set('haul', speedForLoad(haulLoad(this.carried)));
  }

  private clearLoad(): void {
    const world = this.getWorld();
    const pawn = world ? world.getFirstPlayerPawn() : null;
    if (!pawn) return;
    const movement = pawn.getNodes(ENGINE.CharacterMovementNode)[0];
    if (!movement) return;
    movement.speedMultipliers.delete('haul');
  }

  /** A guard sees the player when they are inside its forward cone and within range. */
  private updateExposure(deltaTime: number): void {
    const seen = this.guardSeesPlayer();
    if (seen) {
      const rate = exposurePerSecond(haulLoad(this.carried), 1);
      this.exposure = addExposure(this.exposure, deltaTime, rate);
    } else {
      this.exposure = addExposure(this.exposure, deltaTime, -exposureDecayPerSecond());
    }
  }

  private guardSeesPlayer(): boolean {
    const world = this.getWorld();
    const pawn = world ? world.getFirstPlayerPawn() : null;
    if (!pawn || !this.guard) return false;

    const toPlayer = pawn.position.clone().sub(this.guard.position);
    toPlayer.y = 0;
    const distance = toPlayer.length();
    if (distance > this.guardRange || distance < 0.001) return false;

    const forward = this.guard.forwardDirection();
    forward.y = 0;
    forward.normalize();
    const angle = forward.angleTo(toPlayer.clone().normalize());
    return angle <= (this.guardHalfAngle * Math.PI) / 180;
  }

  private updateHud(): void {
    this.haulDisplay?.setValue(haulValue(this.carried));
    this.clockDisplay?.setValue(Math.ceil(this.secondsLeft));
    this.exposureBar?.setValue(this.exposure);
  }

  /** Ends the run. `escaped` false means busted: caught, or the clock ran out with loot in hand. */
  private endRun(escaped: boolean): void {
    this.running = false;
    this.sinceEnd = 0;
    const score = escaped ? scoreForRun(this.carried, this.secondsLeft) : 0;
    const rank = rankForRun(this.carried, escaped);
    const title = escaped ? `CLEAN GETAWAY - $${score}` : 'BUSTED';
    const subtitle = escaped
      ? `${rank} - ${formatClock(this.secondsLeft)} to spare`
      : `You were carrying ${haulValue(this.carried)} worth`;
    this.center?.show({ title, subtitle, color: escaped ? '#4ade80' : '#f87171', duration: 0 });
    this.clearLoad();
  }

  /** Fresh run: empty hands, full clock, pickups back, HUD reset. */
  private resetRun(): void {
    this.carried = [];
    this.secondsLeft = RUN_SECONDS;
    this.exposure = 0;
    this.running = true;
    this.sinceEnd = 0;
    for (const entry of this.pickups) entry.node.reset();
    this.clearLoad();
    this.center?.hide();
    this.updateHud();
  }
}
