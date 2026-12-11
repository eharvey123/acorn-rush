import * as THREE from 'three/webgpu';
import { getTerrainHeight, getTrunkRadiusAtY, resolveHorizontalCollisions, type WorldCollider } from './collision';
import type { NutManager, WorldNut } from './nuts';
import type { ParticleSystem } from './particles';
import { NUT_SPECS, type CompetitorScore, type NestData, type NutKind, type TreeData } from './types';

type RivalState = 'foraging' | 'returning' | 'climbing_up' | 'to_nest' | 'stashing' | 'climbing_down' | 'startled';

interface RivalProfile {
  id: string;
  name: string;
  treeId: string;
  furHex: number;
  bellyHex: number;
  uiColor: string;
  speed: number;
  carryGoal: number;
  prefersHighValue: boolean;
}

const RIVAL_PROFILES: RivalProfile[] = [
  {
    id: 'barnaby',
    name: 'Barnaby',
    treeId: 'crimson-maple',
    furHex: 0xb64a22,
    bellyHex: 0xebd3b3,
    uiColor: '#e06236',
    speed: 4.45,
    carryGoal: 2,
    prefersHighValue: false,
  },
  {
    id: 'hazel',
    name: 'Hazel',
    treeId: 'amber-hickory',
    furHex: 0x7b7975,
    bellyHex: 0xdedbd5,
    uiColor: '#a6a9b2',
    speed: 4.15,
    carryGoal: 3,
    prefersHighValue: false,
  },
  {
    id: 'pippin',
    name: 'Pippin',
    treeId: 'golden-walnut',
    furHex: 0x8d5b34,
    bellyHex: 0xe8cfa8,
    uiColor: '#e5a93c',
    speed: 4.25,
    carryGoal: 2,
    prefersHighValue: true,
  },
];

export interface RivalSquirrel {
  profile: RivalProfile;
  homeTree: TreeData;
  homeNest: NestData;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  tailPivot: THREE.Group;
  headPivot: THREE.Group;
  carriedNutMesh: THREE.Mesh;

  position: THREE.Vector3;
  yaw: number;
  state: RivalState;
  targetNutId: number | null;
  carrying: NutKind[];
  stashedPoints: number;
  stashedCount: number;

  climbTheta: number;
  stateTimer: number;
  hopPhase: number;
  fleeDir: THREE.Vector3;
}

export class RivalManager {
  readonly rivals: RivalSquirrel[] = [];
  private readonly scene: THREE.Scene;
  private readonly world: WorldCollider;
  private readonly nutManager: NutManager;
  private readonly particles: ParticleSystem;

  constructor(
    scene: THREE.Scene,
    world: WorldCollider,
    nutManager: NutManager,
    particles: ParticleSystem
  ) {
    this.scene = scene;
    this.world = world;
    this.nutManager = nutManager;
    this.particles = particles;

    for (const profile of RIVAL_PROFILES) {
      const homeTree = world.trees.find((t) => t.id === profile.treeId);
      const homeNest = homeTree?.nest;
      if (!homeTree || !homeNest) continue;

      const built = this.buildSquirrelMesh(profile);
      this.scene.add(built.root);

      const rival: RivalSquirrel = {
        profile,
        homeTree,
        homeNest,
        ...built,
        position: new THREE.Vector3(),
        yaw: 0,
        state: 'foraging',
        targetNutId: null,
        carrying: [],
        stashedPoints: 0,
        stashedCount: 0,
        climbTheta: 0,
        stateTimer: 0,
        hopPhase: Math.random() * Math.PI * 2,
        fleeDir: new THREE.Vector3(1, 0, 0),
      };
      this.rivals.push(rival);
    }

    this.reset();
  }

  reset() {
    for (const r of this.rivals) {
      const a = Math.random() * Math.PI * 2;
      const dist = r.homeTree.baseRadius + 1.4;
      const x = r.homeTree.position.x + Math.cos(a) * dist;
      const z = r.homeTree.position.z + Math.sin(a) * dist;
      r.position.set(x, getTerrainHeight(x, z), z);
      r.yaw = a;
      r.state = 'foraging';
      r.targetNutId = null;
      r.carrying = [];
      r.stashedPoints = 0;
      r.stashedCount = 0;
      r.stateTimer = 0.6 + Math.random() * 1.0;
      r.carriedNutMesh.visible = false;
      r.root.position.copy(r.position);
      r.root.rotation.set(0, r.yaw, 0);
      r.bodyPivot.rotation.set(0, 0, 0);
    }
  }

  private buildSquirrelMesh(profile: RivalProfile) {
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const furMat = new THREE.MeshStandardNodeMaterial({ color: profile.furHex, roughness: 0.82 });
    const bellyMat = new THREE.MeshStandardNodeMaterial({ color: profile.bellyHex, roughness: 0.88 });
    const darkMat = new THREE.MeshStandardNodeMaterial({ color: 0x1c1715, roughness: 0.3 });
    const nutMat = new THREE.MeshStandardNodeMaterial({ color: 0xc97b32, roughness: 0.4 });

    // Torso (+Z is forward for squirrel model!)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.22, 6, 10), furMat);
    torso.rotation.x = Math.PI * 0.48;
    torso.position.set(0, 0.19, 0);
    torso.castShadow = true;
    bodyPivot.add(torso);

    // Cream tummy
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 6), bellyMat);
    belly.scale.set(0.88, 0.72, 1.35);
    belly.position.set(0, 0.14, 0.02);
    bodyPivot.add(belly);

    // Head with cute ears, bright eyes & nose
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.28, 0.18);
    bodyPivot.add(headPivot);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.098, 10, 8), furMat);
    head.scale.set(0.95, 0.9, 1.15);
    head.castShadow = true;
    headPivot.add(head);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), darkMat);
    nose.position.set(0, -0.01, 0.115);
    headPivot.add(nose);

    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.075, 6), furMat);
      ear.position.set(side * 0.058, 0.088, -0.02);
      ear.rotation.z = -side * 0.25;
      headPivot.add(ear);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), darkMat);
      eye.position.set(side * 0.068, 0.025, 0.068);
      headPivot.add(eye);

      // Front & hind paws
      const frontLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.09, 4, 6), furMat);
      frontLeg.position.set(side * 0.075, 0.08, 0.11);
      bodyPivot.add(frontLeg);

      const hindLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.11, 4, 6), furMat);
      hindLeg.position.set(side * 0.088, 0.095, -0.11);
      bodyPivot.add(hindLeg);
    }

    // Visible carried nut tucked right in front of mouth/paws!
    const carriedNutMesh = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), nutMat);
    carriedNutMesh.scale.set(0.95, 1.2, 0.95);
    carriedNutMesh.position.set(0, -0.055, 0.11);
    carriedNutMesh.visible = false;
    headPivot.add(carriedNutMesh);

    // Expressive big bushy curved squirrel tail!
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.22, -0.17);
    bodyPivot.add(tailPivot);

    const tailSeg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.16, 5, 8), furMat);
    tailSeg1.position.set(0, 0.12, -0.07);
    tailSeg1.rotation.x = -0.55;
    tailSeg1.castShadow = true;
    tailPivot.add(tailSeg1);

    const tailSeg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.092, 0.21, 5, 8), furMat);
    tailSeg2.position.set(0, 0.31, -0.12);
    tailSeg2.rotation.x = 0.25;
    tailSeg2.castShadow = true;
    tailPivot.add(tailSeg2);

    const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.088, 8, 6), bellyMat);
    tailTip.scale.set(0.9, 1.1, 1.25);
    tailTip.position.set(0, 0.44, -0.03);
    tailTip.castShadow = true;
    tailPivot.add(tailTip);

    // Scale squirrels slightly chunky (~1.25x) so they're charming and easily spotted across the yard!
    root.scale.setScalar(1.28);

    return { root, bodyPivot, tailPivot, headPivot, carriedNutMesh };
  }

  /**
   * Called when the player chatters (F / Right-Click).
   * Any rival within 6m gets startled and drops a carried nut if holding one!
   */
  handlePlayerChatter(origin: THREE.Vector3): { spookedCount: number; droppedNut: boolean } {
    let spookedCount = 0;
    let droppedNut = false;

    for (const r of this.rivals) {
      const dist = r.position.distanceTo(origin);
      if (dist > 6.5) continue;
      if (r.state === 'climbing_up' || r.state === 'to_nest' || r.state === 'stashing') continue;

      spookedCount++;
      r.state = 'startled';
      r.stateTimer = 2.4;
      r.targetNutId = null;

      // Flee directly away from player
      r.fleeDir.subVectors(r.position, origin);
      r.fleeDir.y = 0;
      if (r.fleeDir.lengthSq() < 0.01) r.fleeDir.set(1, 0, 0);
      r.fleeDir.normalize();

      // Drop 1 carried nut onto the lawn!
      if (r.carrying.length > 0) {
        const droppedKind = r.carrying.pop()!;
        const dropPos = r.position.clone().addScaledVector(r.fleeDir, -0.45);
        this.nutManager.spawnDroppedNut(droppedKind, dropPos);
        this.particles.emitNutSparkle(r.position.clone().add(new THREE.Vector3(0, 0.4, 0)), droppedKind === 'golden');
        r.carriedNutMesh.visible = r.carrying.length > 0;
        droppedNut = true;
      }
    }

    return { spookedCount, droppedNut };
  }

  update(dt: number, active: boolean) {
    if (!active) return;

    for (const r of this.rivals) {
      switch (r.state) {
        case 'foraging':
          this.updateForaging(r, dt);
          break;
        case 'returning':
          this.updateReturning(r, dt);
          break;
        case 'climbing_up':
          this.updateClimbingUp(r, dt);
          break;
        case 'to_nest':
          this.updateToNest(r, dt);
          break;
        case 'stashing':
          this.updateStashing(r, dt);
          break;
        case 'climbing_down':
          this.updateClimbingDown(r, dt);
          break;
        case 'startled':
          this.updateStartled(r, dt);
          break;
      }

      // Apply charming bounding gait & swishing bushy tail animation
      const moving = r.state !== 'stashing';
      const hopRate = r.state === 'startled' ? 17 : r.state === 'climbing_up' || r.state === 'climbing_down' ? 14 : 11;
      if (moving) r.hopPhase += dt * hopRate;

      const bounce = moving && r.state !== 'climbing_up' && r.state !== 'climbing_down'
        ? Math.abs(Math.sin(r.hopPhase)) * 0.14
        : 0;

      r.root.position.set(r.position.x, r.position.y + bounce, r.position.z);
      r.root.rotation.y = r.yaw;

      if (r.state === 'climbing_up') {
        r.bodyPivot.rotation.x = -Math.PI * 0.46;
      } else if (r.state === 'climbing_down') {
        r.bodyPivot.rotation.x = Math.PI * 0.46;
      } else {
        r.bodyPivot.rotation.x = moving ? Math.sin(r.hopPhase * 2) * 0.12 : 0;
      }

      r.tailPivot.rotation.x = Math.sin(r.hopPhase * 0.8) * 0.24;
      r.tailPivot.rotation.z = Math.cos(r.hopPhase * 0.5) * 0.16;
      r.carriedNutMesh.visible = r.carrying.length > 0;
    }
  }

  private pickTargetNut(r: RivalSquirrel): WorldNut | null {
    let best: WorldNut | null = null;
    let bestScore = -Infinity;

    for (const nut of this.nutManager.nuts) {
      // Rivals forage ground nuts (and low reachable nuts) so elevated canopy nuts reward the player's climbing!
      if (nut.isElevated && nut.kind !== 'golden') continue;
      if (nut.isElevated && nut.position.y > getTerrainHeight(nut.position.x, nut.position.z) + 1.5) continue;
      if (nut.droppedProtection > 0) continue;
      if (nut.claimedByRivalId && nut.claimedByRivalId !== r.profile.id) continue;

      const dist = Math.hypot(nut.position.x - r.position.x, nut.position.z - r.position.z);
      const valWeight = r.profile.prefersHighValue ? 5.8 : 3.2;
      const score = nut.points * valWeight - dist * 0.55 + (nut.kind === 'golden' ? 22 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = nut;
      }
    }

    if (best) {
      best.claimedByRivalId = r.profile.id;
      r.targetNutId = best.id;
    }
    return best;
  }

  private steerOnGround(r: RivalSquirrel, targetX: number, targetZ: number, speed: number, dt: number): number {
    const dx = targetX - r.position.x;
    const dz = targetZ - r.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const targetYaw = Math.atan2(dx, dz);
      const diff = Math.atan2(Math.sin(targetYaw - r.yaw), Math.cos(targetYaw - r.yaw));
      r.yaw += diff * Math.min(1, dt * 8.5);

      const step = Math.min(dist, speed * dt);
      r.position.x += Math.sin(r.yaw) * step;
      r.position.z += Math.cos(r.yaw) * step;
      resolveHorizontalCollisions(this.world, r.position, 0.25, 0.4, 0.35);
    }
    r.position.y = getTerrainHeight(r.position.x, r.position.z);
    return dist;
  }

  private updateForaging(r: RivalSquirrel, dt: number) {
    if (r.stateTimer > 0) {
      r.stateTimer -= dt;
      return;
    }

    let target = this.nutManager.nuts.find((n) => n.id === r.targetNutId) ?? null;
    if (!target) {
      target = this.pickTargetNut(r);
      if (!target) {
        r.stateTimer = 0.4;
        return;
      }
    }

    const dist = this.steerOnGround(r, target.position.x, target.position.z, r.profile.speed, dt);
    if (dist < 0.72) {
      const grabbed = this.nutManager.collectNut(target.id);
      r.targetNutId = null;
      if (grabbed) {
        r.carrying.push(grabbed.kind);
        this.particles.emitNutSparkle(target.position, grabbed.kind === 'golden');
        if (r.carrying.length >= r.profile.carryGoal || grabbed.kind === 'golden') {
          r.state = 'returning';
        } else {
          r.stateTimer = 0.75 + Math.random() * 0.45;
        }
      }
    }
  }

  private updateReturning(r: RivalSquirrel, dt: number) {
    const tree = r.homeTree;
    const nestBranch = tree.branches.find((b) => b.isNestBranch) ?? tree.branches[0];
    const branchAngle = Math.atan2(
      nestBranch.end.z - tree.position.z,
      nestBranch.end.x - tree.position.x
    );
    const approachR = tree.baseRadius + 0.55;
    const tx = tree.position.x + Math.cos(branchAngle) * approachR;
    const tz = tree.position.z + Math.sin(branchAngle) * approachR;

    const dist = this.steerOnGround(r, tx, tz, r.profile.speed * 1.06, dt);
    if (dist < 0.85) {
      r.climbTheta = branchAngle;
      r.state = 'climbing_up';
    }
  }

  private updateClimbingUp(r: RivalSquirrel, dt: number) {
    const tree = r.homeTree;
    const nestBranch = tree.branches.find((b) => b.isNestBranch) ?? tree.branches[0];
    const targetY = nestBranch.start.y;

    r.position.y += 3.6 * dt;
    const trunkR = getTrunkRadiusAtY(tree, r.position.y) + 0.16;
    r.position.x = tree.position.x + Math.cos(r.climbTheta) * trunkR;
    r.position.z = tree.position.z + Math.sin(r.climbTheta) * trunkR;
    r.yaw = Math.atan2(-Math.cos(r.climbTheta), -Math.sin(r.climbTheta));

    if (r.position.y >= targetY) {
      r.position.y = targetY + nestBranch.startRadius;
      r.state = 'to_nest';
    }
  }

  private updateToNest(r: RivalSquirrel, dt: number) {
    const target = r.homeNest.position;
    const dx = target.x - r.position.x;
    const dy = target.y + 0.12 - r.position.y;
    const dz = target.z - r.position.z;
    const dist = Math.hypot(dx, dy, dz);

    if (dist < 0.35) {
      r.state = 'stashing';
      r.stateTimer = 1.1;
      return;
    }

    const step = Math.min(dist, 4.2 * dt);
    r.position.x += (dx / dist) * step;
    r.position.y += (dy / dist) * step;
    r.position.z += (dz / dist) * step;
    r.yaw = Math.atan2(dx, dz);
  }

  private updateStashing(r: RivalSquirrel, dt: number) {
    r.stateTimer -= dt;
    if (r.stateTimer <= 0) {
      for (const kind of r.carrying) {
        r.stashedCount++;
        r.stashedPoints += NUT_SPECS[kind].points;
        this.nutManager.addVisualStashToNest(r.homeNest, kind);
      }
      if (r.carrying.length > 0) {
        this.particles.emitNutSparkle(r.homeNest.position.clone().add(new THREE.Vector3(0, 0.35, 0)), false);
      }
      r.carrying = [];
      r.state = 'climbing_down';
    }
  }

  private updateClimbingDown(r: RivalSquirrel, dt: number) {
    const tree = r.homeTree;
    // First scurry back to trunk edge, then descend trunk
    const trunkR = getTrunkRadiusAtY(tree, r.position.y) + 0.18;
    const tx = tree.position.x + Math.cos(r.climbTheta) * trunkR;
    const tz = tree.position.z + Math.sin(r.climbTheta) * trunkR;
    const horizDist = Math.hypot(tx - r.position.x, tz - r.position.z);

    if (horizDist > 0.35) {
      const step = Math.min(horizDist, 4.6 * dt);
      r.position.x += ((tx - r.position.x) / horizDist) * step;
      r.position.z += ((tz - r.position.z) / horizDist) * step;
      r.yaw = Math.atan2(tx - r.position.x, tz - r.position.z);
    } else {
      r.position.y -= 5.8 * dt;
      r.position.x = tx;
      r.position.z = tz;
      const groundY = getTerrainHeight(tx, tz);
      if (r.position.y <= groundY + 0.05) {
        r.position.y = groundY;
        r.state = 'foraging';
        r.stateTimer = 0.3;
      }
    }
  }

  private updateStartled(r: RivalSquirrel, dt: number) {
    r.stateTimer -= dt;
    const targetX = r.position.x + r.fleeDir.x * 3.0;
    const targetZ = r.position.z + r.fleeDir.z * 3.0;
    this.steerOnGround(r, targetX, targetZ, r.profile.speed * 1.45, dt);
    if (r.stateTimer <= 0) {
      r.state = r.carrying.length > 0 ? 'returning' : 'foraging';
    }
  }

  getScores(playerScore: CompetitorScore): CompetitorScore[] {
    const list: CompetitorScore[] = [playerScore];
    for (const r of this.rivals) {
      list.push({
        id: r.profile.id,
        name: r.profile.name,
        color: r.profile.uiColor,
        isPlayer: false,
        stashedPoints: r.stashedPoints,
        stashedCount: r.stashedCount,
        carryingCount: r.carrying.length,
        carryingPoints: r.carrying.reduce((s, k) => s + NUT_SPECS[k].points, 0),
      });
    }
    list.sort((a, b) => b.stashedPoints - a.stashedPoints || b.stashedCount - a.stashedCount);
    return list;
  }
}
