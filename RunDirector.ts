/**
 * One Last Job - the run director, v2.
 *
 * Drop ONE of these into an empty scene and press Play. If the level is not there, it builds it:
 * three loot zones (LootA, LootB, LootC), an exit zone (Exit) and a patrolling guard (Guard).
 * If nodes with those names already exist, it uses them instead and changes nothing.
 *
 * Engine surface used, all read from @gnsx/genesys.js 21.0.1 declarations:
 *   SceneNode: beginPlay, tickPostPhysics, getWorld, getNodeByName, forwardDirection, position, visible, name
 *   TriggerZoneNode: initialize({filter}), onActorEntered, TriggerFilter.PlayerOnly
 *   MeshNode: initialize({geometry, material})
 *   World: add(...objects), getFirstPlayerPawn, uiManager
 *   BasePawnMovementNode.speedMultipliers
 *   NumberDisplay / ProgressBar / CenterMessage
 */

import * as THREE from 'three';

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

interface LootSpot {
  name: string;
  kind: LootKind;
  position: THREE.Vector3;
}

const LOOT_SPOTS: LootSpot[] = [
  { name: 'LootA', kind: 'coin', position: new THREE.Vector3(4, 0.5, 4) },
  { name: 'LootB', kind: 'gem', position: new THREE.Vector3(-5, 0.5, 3) },
  { name: 'LootC', kind: 'idol', position: new THREE.Vector3(0, 0.5, -6) },
];

const EXIT_POSITION = new THREE.Vector3(0, 1.5, 9);
const GUARD_START = new THREE.Vector3(-6, 1, -3);
const GUARD_END = new THREE.Vector3(6, 1, -3);

@ENGINE.GameClass()
export class RunDirector extends ENGINE.SceneNode {
  @ENGINE.property({ label: 'Build the level if missing', description: 'Spawn loot, exit and guard when the named nodes are absent.' })
  public autoBuildLevel = true;

  @ENGINE.property({ label: 'Guard sight range (m)' })
  public guardRange = 8;

  @ENGINE.property({ label: 'Guard half angle (degrees)' })
  public guardHalfAngle = 55;

  @ENGINE.property({ label: 'Seconds before a new run' })
  public restartDelay = 4;

  private carried: LootKind[] = [];
  private taken = new Set<string>();
  private secondsLeft = RUN_SECONDS;
  private exposure = 0;
  private running = false;
  private sinceEnd = 0;
  private guard: ENGINE.SceneNode | null = null;
  private guardDirection = 1;
  private lootZones: { zone: ENGINE.TriggerZoneNode; kind: LootKind; name: string }[] = [];
  private exitZone: ENGINE.TriggerZoneNode | null = null;
  private haulDisplay: ENGINE.NumberDisplay | null = null;
  private clockDisplay: ENGINE.NumberDisplay | null = null;
  private exposureBar: ENGINE.ProgressBar | null = null;
  private center: ENGINE.CenterMessage | null = null;

  public override beginPlay(): boolean {
    if (!super.beginPlay()) return false;
    const world = this.getWorld();
    if (!world) return true;

    if (this.autoBuildLevel) this.ensureLevel(world);
    this.bindLevel();
    this.buildWidgets(world);
    this.resetRun();
    return true;
  }

  public override tickPostPhysics(deltaTime: number): void {
    super.tickPostPhysics(deltaTime);

    this.patrolGuard(deltaTime);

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

  /** Creates whatever of the five level objects is missing, around the player start. */
  private ensureLevel(world: ENGINE.World): void {
    for (const spot of LOOT_SPOTS) {
      if (this.getNodeByName(spot.name)) continue;
      this.makeZone(world, spot.name, spot.position, 0.7, 0xffc857);
    }

    if (!this.getNodeByName('Exit')) {
      this.makeZone(world, 'Exit', EXIT_POSITION, 1.4, 0x4ade80);
    }

    if (!this.getNodeByName('Guard')) {
      const guard = new ENGINE.MeshNode();
      guard.name = 'Guard';
      guard.initialize({
        geometry: new THREE.BoxGeometry(0.9, 1.8, 0.9),
        material: new THREE.MeshStandardMaterial({ color: 0xef4444 }),
      });
      guard.position.copy(GUARD_START);
      world.add(guard);
    }
  }

  /** A trigger volume with a visible box child, so the player can see it. */
  private makeZone(
    world: ENGINE.World,
    name: string,
    position: THREE.Vector3,
    size: number,
    color: number,
  ): ENGINE.TriggerZoneNode {
    const zone = new ENGINE.TriggerZoneNode();
    zone.name = name;
    zone.initialize({ filter: ENGINE.TriggerFilter.PlayerOnly });
    zone.position.copy(position);
    zone.scale.setScalar(size);

    const visual = new ENGINE.MeshNode();
    visual.name = `${name}Visual`;
    visual.initialize({
      geometry: new THREE.BoxGeometry(1, 1, 1),
      material: new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35 }),
    });
    zone.add(visual);

    world.add(zone);
    return zone;
  }

  /** Binds whatever level objects exist now, whether spawned or authored. */
  private bindLevel(): void {
    this.lootZones = [];
    for (const spot of LOOT_SPOTS) {
      const zone = this.getNodeByName<ENGINE.TriggerZoneNode>(spot.name);
      if (!zone) continue;
      if (zone instanceof ENGINE.TriggerZoneNode) {
        zone.onActorEntered.add(() => this.collect(spot.kind, spot.name));
      }
      this.lootZones.push({ zone, kind: spot.kind, name: spot.name });
    }

    const exit = this.getNodeByName<ENGINE.TriggerZoneNode>('Exit');
    if (exit) {
      this.exitZone = exit;
      if (exit instanceof ENGINE.TriggerZoneNode) {
        exit.onActorEntered.add(() => {
          if (this.running) this.endRun(true);
        });
      }
    }

    this.guard = this.getNodeByName<ENGINE.SceneNode>('Guard');
  }

  private buildWidgets(world: ENGINE.World): void {
    this.haulDisplay = new ENGINE.NumberDisplay(world.uiManager, { label: 'HAUL', prefix: '$', initialValue: 0, minValue: 0 });
    this.clockDisplay = new ENGINE.NumberDisplay(world.uiManager, { label: 'TIME', initialValue: RUN_SECONDS, minValue: 0 });
    this.exposureBar = new ENGINE.ProgressBar(world.uiManager, { currentValue: 0, maxValue: 100, minValue: 0, fillColor: '#f97316' });
    this.center = new ENGINE.CenterMessage(world.uiManager, {});

    void this.haulDisplay.initialize();
    void this.clockDisplay.initialize();
    void this.exposureBar.initialize();
    void this.center.initialize();
  }

  /** The guard slides between two points and turns to face where it is going. */
  private patrolGuard(deltaTime: number): void {
    if (!this.guard) return;
    const speed = 2.2;
    this.guard.position.x += this.guardDirection * speed * deltaTime;
    if (this.guard.position.x > GUARD_END.x) {
      this.guard.position.x = GUARD_END.x;
      this.guardDirection = -1;
    } else if (this.guard.position.x < GUARD_START.x) {
      this.guard.position.x = GUARD_START.x;
      this.guardDirection = 1;
    }
    const facing = this.guardDirection > 0 ? Math.PI / 2 : -Math.PI / 2;
    this.guard.rotation.y = facing;
  }

  private collect(kind: LootKind, name: string): void {
    if (!this.running || this.taken.has(name)) return;
    this.taken.add(name);
    this.carried.push(kind);
    const entry = this.lootZones.find((item) => item.name === name);
    if (entry) entry.zone.visible = false;
    this.applyLoad();
    this.updateHud();
  }

  private applyLoad(): void {
    const movement = this.playerMovement();
    if (!movement) return;
    movement.speedMultipliers.set('haul', speedForLoad(haulLoad(this.carried)));
  }

  private clearLoad(): void {
    const movement = this.playerMovement();
    if (!movement) return;
    movement.speedMultipliers.delete('haul');
  }

  private playerMovement(): ENGINE.BasePawnMovementNode | null {
    const world = this.getWorld();
    const pawn = world ? world.getFirstPlayerPawn() : null;
    if (!pawn) return null;
    const movement = pawn.getNodes(ENGINE.CharacterMovementNode)[0];
    return movement ?? null;
  }

  private updateExposure(deltaTime: number): void {
    if (this.guardSeesPlayer()) {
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

  private resetRun(): void {
    this.carried = [];
    this.taken.clear();
    this.secondsLeft = RUN_SECONDS;
    this.exposure = 0;
    this.running = true;
    this.sinceEnd = 0;
    for (const entry of this.lootZones) entry.zone.visible = true;
    this.clearLoad();
    this.center?.hide();
    this.updateHud();
  }
}
