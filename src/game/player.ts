import * as THREE from 'three/webgpu';
import {
  getTerrainHeight,
  getTrunkRadiusAtY,
  projectOntoBranchXZ,
  querySupportSurface,
  resolveHorizontalCollisions,
  type WorldCollider,
} from './collision';
import type { SoundEngine } from './audio';
import type { GameMaterials } from './materials';
import type { ParticleSystem } from './particles';
import {
  NUT_SPECS,
  type ClimbablePost,
  type NutKind,
  type PlayerHudSnapshot,
  type PlayerMoveState,
  type TreeData,
} from './types';

export interface ClimbAnchor {
  kind: 'tree' | 'post';
  tree?: TreeData;
  post?: ClimbablePost;
  theta: number; // angle around trunk/post cylinder
}

export class SquirrelPlayer {
  readonly camera: THREE.PerspectiveCamera;
  readonly position = new THREE.Vector3(0, 0, -10); // feet position in world space
  readonly velocity = new THREE.Vector3();

  yaw = 0; // radians, 0 looks toward -Z (wait: standard Three.js -Z forward)
  pitch = 0;

  moveState: PlayerMoveState = 'ground';
  stamina = 1.0;
  readonly maxCarry = 5;
  carrying: NutKind[] = [];
  stashedPoints = 0;
  stashedCount = 0;

  zoomiesTimer = 0;
  chatterCooldown = 0;
  private chatterShake = 0;

  private climbAnchor: ClimbAnchor | null = null;
  private relatchCooldown = 0;
  private lastDetachedTreeId: string | null = null;
  private stepTimer = 0;
  private bobPhase = 0;
  private landingDip = 0;
  private grabAnim = 0;
  private currentSurface: 'grass' | 'leaves' | 'wood' | 'stone' | 'roof' | 'fence' | 'branch' | 'bark' = 'grass';

  // Input state
  private keys = new Set<string>();
  private jumpQueued = false;
  private chatterQueued = false;
  private isPointerLocked = false;
  private isDraggingLook = false;

  // First-person squirrel paw & held-nut viewmodel attached to camera
  private readonly viewmodel = new THREE.Group();
  private readonly leftPaw = new THREE.Group();
  private readonly rightPaw = new THREE.Group();
  private readonly heldNutGroup = new THREE.Group();
  private readonly heldNutMeshes: Record<NutKind, THREE.Group>;

  // Constants calibrated for snappy, joyful squirrel scale!
  readonly eyeHeight = 0.34;
  readonly radius = 0.24;
  readonly stepHeight = 0.36;

  private readonly world: WorldCollider;
  private readonly audio: SoundEngine;
  private readonly particles: ParticleSystem;

  onChatter?: (origin: THREE.Vector3, forward: THREE.Vector3) => void;
  onTreeClimbed?: (treeId: string) => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    world: WorldCollider,
    mats: GameMaterials,
    audio: SoundEngine,
    particles: ParticleSystem,
    domElement: HTMLElement
  ) {
    this.camera = camera;
    this.world = world;
    this.audio = audio;
    this.particles = particles;

    this.heldNutMeshes = this.buildViewmodel(mats);
    this.camera.add(this.viewmodel);

    this.reset();
    this.bindInput(domElement);
  }

  reset() {
    // Spawn on the flagstone path facing your Grand Home Oak!
    const sx = 0.5;
    const sz = -8.5;
    this.position.set(sx, getTerrainHeight(sx, sz), sz);
    this.velocity.set(0, 0, 0);
    // Face toward the Home Oak at (3.5, 6.5) -> +Z direction (yaw = PI faces +Z)
    this.yaw = Math.PI - 0.18;
    this.pitch = 0.08;
    this.moveState = 'ground';
    this.climbAnchor = null;
    this.relatchCooldown = 0;
    this.lastDetachedTreeId = null;
    this.stamina = 1.0;
    this.carrying = [];
    this.stashedPoints = 0;
    this.stashedCount = 0;
    this.zoomiesTimer = 0;
    this.chatterCooldown = 0;
    this.updateHeldNutVisual();
    this.syncCamera(0.016);
  }

  private buildViewmodel(mats: GameMaterials): Record<NutKind, THREE.Group> {
    const furMat = new THREE.MeshStandardNodeMaterial({ color: 0x9b5428, roughness: 0.85 });
    const bellyMat = new THREE.MeshStandardNodeMaterial({ color: 0xe3cbb0, roughness: 0.9 });
    const clawMat = new THREE.MeshStandardNodeMaterial({ color: 0x2d221c, roughness: 0.6 });

    const makePaw = (side: -1 | 1): THREE.Group => {
      const g = new THREE.Group();
      // Sleek nimble squirrel forearm
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.11, 4, 8), furMat);
      arm.rotation.x = Math.PI * 0.46;
      arm.rotation.z = side * 0.14;
      g.add(arm);

      // Soft lighter inner paw pad
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.02, 7, 6), bellyMat);
      pad.position.set(0, -0.012, -0.06);
      pad.scale.set(0.9, 0.55, 1.15);
      g.add(pad);

      // Four slender nimble toes with delicate dark claws
      for (let t = 0; t < 4; t++) {
        const offset = (t - 1.5) * 0.011;
        const toe = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 5, 5), furMat);
        toe.position.set(offset, -0.004, -0.084 - (1 - Math.abs(t - 1.5) * 0.32) * 0.012);
        toe.scale.set(0.8, 0.72, 1.75);
        g.add(toe);

        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.0038, 0.019, 4), clawMat);
        claw.position.set(offset, -0.01, -0.101);
        claw.rotation.x = -Math.PI * 0.62;
        g.add(claw);
      }

      g.position.set(side * 0.19, -0.185, -0.32);
      return g;
    };

    this.leftPaw.add(makePaw(-1));
    this.rightPaw.add(makePaw(1));
    this.viewmodel.add(this.leftPaw, this.rightPaw);

    // Held nut mini-models shown tucked near paws when carrying nuts
    const makeAcornMini = (golden: boolean): THREE.Group => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 10, 8),
        golden ? mats.goldenNut : mats.acornBody
      );
      body.scale.set(0.92, 1.25, 0.92);
      g.add(body);
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
        golden ? mats.goldenNut : mats.acornCap
      );
      cap.position.y = 0.012;
      g.add(cap);
      return g;
    };

    const makeHazelnutMini = (): THREE.Group => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), mats.hazelnutBody);
      body.scale.set(1.05, 1.0, 0.95);
      g.add(body);
      return g;
    };

    const makeWalnutMini = (): THREE.Group => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.DodecahedronGeometry(0.045, 1), mats.walnutBody);
      body.scale.set(1.05, 1.15, 0.95);
      g.add(body);
      return g;
    };

    const meshes: Record<NutKind, THREE.Group> = {
      acorn: makeAcornMini(false),
      hazelnut: makeHazelnutMini(),
      walnut: makeWalnutMini(),
      golden: makeAcornMini(true),
    };
    Object.values(meshes).forEach((m) => {
      m.visible = false;
      this.heldNutGroup.add(m);
    });
    this.heldNutGroup.position.set(0.0, -0.155, -0.36);
    this.viewmodel.add(this.heldNutGroup);

    return meshes;
  }

  private bindInput(domElement: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        this.jumpQueued = true;
      }
      if (e.code === 'KeyF') {
        this.chatterQueued = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isDraggingLook = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === domElement;
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.isPointerLocked && !this.isDraggingLook) return;
      const sensitivity = 0.0023;
      this.yaw -= e.movementX * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sensitivity, -1.32, 1.38);
    });

    domElement.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        this.chatterQueued = true;
      } else if (e.button === 0 && !this.isPointerLocked) {
        this.isDraggingLook = true;
      }
    });

    window.addEventListener('mouseup', () => {
      this.isDraggingLook = false;
    });

    domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setViewmodelVisible(visible: boolean) {
    this.viewmodel.visible = visible;
  }

  getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
  }

  getForwardDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  canCarryMore(): boolean {
    return this.carrying.length < this.maxCarry;
  }

  addCarriedNut(kind: NutKind): boolean {
    if (this.carrying.length >= this.maxCarry) return false;
    this.carrying.push(kind);
    this.grabAnim = 1.0;
    this.updateHeldNutVisual();
    return true;
  }

  clearCarriedNuts(): NutKind[] {
    const items = [...this.carrying];
    this.carrying = [];
    this.updateHeldNutVisual();
    return items;
  }

  getCarryingPoints(): number {
    return this.carrying.reduce((sum, k) => sum + NUT_SPECS[k].points, 0);
  }

  triggerZoomies(seconds = 3.2) {
    this.zoomiesTimer = Math.max(this.zoomiesTimer, seconds);
    this.stamina = 1.0;
  }

  private updateHeldNutVisual() {
    Object.values(this.heldNutMeshes).forEach((m) => (m.visible = false));
    if (this.carrying.length > 0) {
      const topKind = this.carrying[this.carrying.length - 1];
      this.heldNutMeshes[topKind].visible = true;
    }
  }

  update(dt: number, active: boolean) {
    if (!active) {
      this.jumpQueued = false;
      this.chatterQueued = false;
      this.syncCamera(dt);
      return;
    }

    // Keyboard arrow-key look fallback for trackpad/casual play
    const turnSpd = 2.2;
    if (this.keys.has('ArrowLeft')) this.yaw += turnSpd * dt;
    if (this.keys.has('ArrowRight')) this.yaw -= turnSpd * dt;
    if (this.keys.has('ArrowUp')) this.pitch = Math.min(1.38, this.pitch + 1.6 * dt);
    if (this.keys.has('ArrowDown')) this.pitch = Math.max(-1.32, this.pitch - 1.6 * dt);

    if (this.relatchCooldown > 0) this.relatchCooldown = Math.max(0, this.relatchCooldown - dt);
    if (this.zoomiesTimer > 0) this.zoomiesTimer = Math.max(0, this.zoomiesTimer - dt);
    if (this.chatterCooldown > 0) this.chatterCooldown = Math.max(0, this.chatterCooldown - dt);
    if (this.chatterShake > 0) this.chatterShake = Math.max(0, this.chatterShake - dt * 3.5);
    if (this.grabAnim > 0) this.grabAnim = Math.max(0, this.grabAnim - dt * 4.5);
    if (this.landingDip > 0) this.landingDip = Math.max(0, this.landingDip - dt * 3.5);

    // Handle Squirrel Chatter (F or Right-Click)
    if (this.chatterQueued) {
      this.chatterQueued = false;
      if (this.chatterCooldown <= 0) {
        this.chatterCooldown = 3.0;
        this.chatterShake = 1.0;
        this.audio.playChatter();
        const origin = this.getEyePosition();
        const fwd = this.getForwardDirection();
        this.particles.emitChatterRing(origin, fwd);
        this.onChatter?.(origin, fwd);
      }
    }

    // Directional input
    const moveFwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const moveRight = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const wantsSprint =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      (moveFwd !== 0 || moveRight !== 0) &&
      this.stamina > 0.04;
    const isMoving = moveFwd !== 0 || moveRight !== 0;

    // Stamina management
    if (wantsSprint && this.zoomiesTimer <= 0) {
      this.stamina = Math.max(0, this.stamina - dt * 0.32);
    } else {
      this.stamina = Math.min(1, this.stamina + dt * (isMoving ? 0.24 : 0.45));
    }

    // Gentle cheek-pouch heft (max -12% at 5/5 nuts, completely waived during Zoomies!)
    const carryFactor = this.zoomiesTimer > 0 ? 1.24 : 1.0 - this.carrying.length * 0.024;
    const sprintMult = wantsSprint ? 1.46 : 1.0;

    if (this.moveState === 'climbing' && this.climbAnchor) {
      this.updateClimbing(dt, moveFwd, moveRight, sprintMult * carryFactor);
    } else {
      this.updateGroundAndAir(dt, moveFwd, moveRight, sprintMult * carryFactor);
    }

    // Leaf pile rustling check!
    if (this.moveState === 'ground' && isMoving) {
      for (const pile of this.world.leafPiles) {
        if (pile.rustleCooldown <= 0) {
          const d = Math.hypot(this.position.x - pile.position.x, this.position.z - pile.position.z);
          if (d < pile.radius + 0.15 && Math.abs(this.position.y - pile.position.y) < 0.45) {
            pile.rustleCooldown = 0.85;
            this.audio.playLeafRustle();
            this.particles.emitLeafRustle(this.position, 14);
          }
        }
      }
    }

    this.jumpQueued = false;
    this.syncCamera(dt, isMoving, wantsSprint);
  }

  private updateGroundAndAir(dt: number, moveFwd: number, moveRight: number, speedMult: number) {
    const forwardXZ = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const rightXZ = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const wishDir = new THREE.Vector3()
      .addScaledVector(forwardXZ, moveFwd)
      .addScaledVector(rightXZ, moveRight);
    if (wishDir.lengthSq() > 1e-4) wishDir.normalize();

    const baseSpeed = this.moveState === 'gliding' ? 7.6 : 6.6;
    const targetSpeed = baseSpeed * speedMult;

    if (this.moveState === 'ground') {
      const accel = 18.0;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * targetSpeed, Math.min(1, accel * dt));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * targetSpeed, Math.min(1, accel * dt));
      this.velocity.y = 0;

      if (this.jumpQueued) {
        this.velocity.y = 6.7;
        this.moveState = 'air';
        this.audio.playJump(false);
      }
    } else {
      // Air / Gliding steering
      const airAccel = this.moveState === 'gliding' ? 7.5 : 5.2;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * targetSpeed, Math.min(1, airAccel * dt));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * targetSpeed, Math.min(1, airAccel * dt));

      // Squirrel Tail Glide: hold Space while descending!
      const holdingSpace = this.keys.has('Space');
      if (holdingSpace && this.velocity.y < -1.1) {
        this.moveState = 'gliding';
        this.velocity.y = Math.max(-2.35, this.velocity.y - 6.0 * dt);
      } else {
        this.moveState = 'air';
        this.velocity.y -= 17.5 * dt;
      }
    }

    // Integrate motion
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.position.y += this.velocity.y * dt;

    // Resolve horizontal collisions & check if we bumped into a climbable tree or porch post!
    const { hitTree, hitPost } = resolveHorizontalCollisions(
      this.world,
      this.position,
      this.radius,
      0.42,
      this.stepHeight
    );

    // Seamless Tree-Trunk & Porch-Post Latch!
    if (hitTree && (moveFwd > 0 || this.moveState !== 'ground')) {
      const canLatch =
        this.relatchCooldown <= 0 || this.lastDetachedTreeId !== hitTree.id;
      const toTreeX = hitTree.position.x - this.position.x;
      const toTreeZ = hitTree.position.z - this.position.z;
      const toTreeLen = Math.hypot(toTreeX, toTreeZ) || 1;
      const facingDot = (forwardXZ.x * toTreeX + forwardXZ.z * toTreeZ) / toTreeLen;

      if (
        canLatch &&
        facingDot > 0.2 &&
        this.position.y < hitTree.position.y + hitTree.trunkHeight - 0.6
      ) {
        this.attachToTree(hitTree);
        return;
      }
    } else if (hitPost && (moveFwd > 0 || this.moveState !== 'ground') && this.relatchCooldown <= 0) {
      const toPostX = hitPost.x - this.position.x;
      const toPostZ = hitPost.z - this.position.z;
      const toPostLen = Math.hypot(toPostX, toPostZ) || 1;
      const facingDot = (forwardXZ.x * toPostX + forwardXZ.z * toPostZ) / toPostLen;
      if (facingDot > 0.25 && this.position.y < hitPost.maxY - 0.3) {
        this.attachToPost(hitPost);
        return;
      }
    }

    // Query vertical floor/branch/roof support
    const support = querySupportSurface(
      this.world,
      this.position.x,
      this.position.y,
      this.position.z,
      this.radius,
      this.stepHeight
    );

    if (this.position.y <= support.height + (this.moveState === 'ground' ? 0.14 : 0.02)) {
      if (this.moveState !== 'ground' && this.velocity.y < -3.0) {
        this.landingDip = Math.min(0.14, Math.abs(this.velocity.y) * 0.015);
        this.audio.playStep(support.surface);
      }
      this.position.y = support.height;
      this.velocity.y = 0;
      this.moveState = 'ground';
      this.currentSurface = support.surface;

      // Subtle branch-centering assist so scurrying along branches feels super smooth!
      if (support.branch && support.branchCenterXZ && wishDir.lengthSq() > 0.01) {
        const pull = Math.min(1, dt * 2.8);
        this.position.x = THREE.MathUtils.lerp(this.position.x, support.branchCenterXZ.x, pull * 0.35);
        this.position.z = THREE.MathUtils.lerp(this.position.z, support.branchCenterXZ.y, pull * 0.35);
      }
    } else if (this.moveState === 'ground') {
      // Walked off an edge (porch, branch, fence rail)
      this.moveState = 'air';
    }

    // Footstep cadence & audio
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.moveState === 'ground' && horizSpeed > 0.8) {
      this.stepTimer -= dt * (horizSpeed / 4.2);
      if (this.stepTimer <= 0) {
        this.stepTimer = 0.27;
        this.audio.playStep(this.currentSurface);
      }
    }
  }

  private attachToTree(tree: TreeData) {
    const theta = Math.atan2(
      this.position.z - tree.position.z,
      this.position.x - tree.position.x
    );
    this.climbAnchor = { kind: 'tree', tree, theta };
    this.moveState = 'climbing';
    this.velocity.set(0, 0, 0);
    this.currentSurface = 'bark';
    this.audio.playStep('bark');
    this.onTreeClimbed?.(tree.id);
  }

  private attachToPost(post: ClimbablePost) {
    const theta = Math.atan2(this.position.z - post.z, this.position.x - post.x);
    this.climbAnchor = { kind: 'post', post, theta };
    this.moveState = 'climbing';
    this.velocity.set(0, 0, 0);
    this.currentSurface = 'wood';
    this.audio.playStep('wood');
  }

  private updateClimbing(dt: number, moveFwd: number, moveRight: number, speedMult: number) {
    const anchor = this.climbAnchor!;
    const cx = anchor.kind === 'tree' ? anchor.tree!.position.x : anchor.post!.x;
    const cz = anchor.kind === 'tree' ? anchor.tree!.position.z : anchor.post!.z;
    const minY = anchor.kind === 'tree' ? anchor.tree!.position.y : anchor.post!.minY;
    const maxY =
      anchor.kind === 'tree'
        ? anchor.tree!.position.y + anchor.tree!.trunkHeight
        : anchor.post!.maxY;

    // 1. Tree Leap (Space jumps cleanly outward in look direction!)
    if (this.jumpQueued) {
      const outward = new THREE.Vector3(Math.cos(anchor.theta), 0, Math.sin(anchor.theta));
      const lookDir = this.getForwardDirection();
      const leapHoriz = new THREE.Vector3(lookDir.x, 0, lookDir.z);
      if (leapHoriz.lengthSq() < 0.05 || leapHoriz.dot(outward) < 0.1) {
        // Looking into bark -> bounce cleanly outward & upward!
        leapHoriz.copy(outward).addScaledVector(leapHoriz, 0.35);
      }
      leapHoriz.normalize();

      this.velocity.set(leapHoriz.x * 7.8, 6.2 + Math.max(0, lookDir.y) * 2.2, leapHoriz.z * 7.8);
      this.position.x += outward.x * 0.25;
      this.position.z += outward.z * 0.25;
      this.lastDetachedTreeId = anchor.tree?.id ?? null;
      this.relatchCooldown = 0.28;
      this.climbAnchor = null;
      this.moveState = 'air';
      this.audio.playJump(true);
      return;
    }

    // 2. Vertical & circumferential trunk movement
    // Intuitive rule: W climbs UP normally; if looking sharply down (pitch < -0.52), W climbs DOWN!
    const climbDirSign = this.pitch < -0.52 ? -1 : 1;
    const climbSpeed = 6.2 * speedMult;
    const dy = moveFwd * climbDirSign * climbSpeed * dt;
    this.position.y += dy;

    const currentRadius =
      anchor.kind === 'tree'
        ? getTrunkRadiusAtY(anchor.tree!, this.position.y)
        : anchor.post!.radius;

    // Orbit around the trunk with A/D (computed relative to camera right so it always matches screen left/right!)
    const rightXZ = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const tangentCCW = new THREE.Vector3(-Math.sin(anchor.theta), 0, Math.cos(anchor.theta));
    const orbitSign = Math.sign(rightXZ.dot(tangentCCW)) || 1;
    const angularSpeed = (3.4 * speedMult) / Math.max(0.45, currentRadius + this.radius);
    anchor.theta += moveRight * orbitSign * angularSpeed * dt;

    // Position player cleanly outside bark so camera never clips inside the tree
    const standR = currentRadius + this.radius + 0.08;
    this.position.x = cx + Math.cos(anchor.theta) * standR;
    this.position.z = cz + Math.sin(anchor.theta) * standR;

    // Claw-grip step audio
    if (moveFwd !== 0 || moveRight !== 0) {
      this.stepTimer -= dt * 1.4;
      if (this.stepTimer <= 0) {
        this.stepTimer = 0.22;
        this.audio.playStep(anchor.kind === 'tree' ? 'bark' : 'wood');
      }
    }

    // 3. Smart Branch Step-Off! If climbing near a branch root & looking out along it, pop right onto the branch!
    if (anchor.kind === 'tree' && anchor.tree && moveFwd > 0) {
      const lookFwd = this.getForwardDirection();
      const lookXZ = new THREE.Vector3(lookFwd.x, 0, lookFwd.z).normalize();

      for (const branch of anchor.tree.branches) {
        const branchDir = new THREE.Vector3().subVectors(branch.end, branch.start);
        const branchHoriz = new THREE.Vector3(branchDir.x, 0, branchDir.z).normalize();
        const heightDiff = Math.abs(this.position.y - branch.start.y);

        // Is player right beside this branch's base angle and looking out along it?
        const branchAngle = Math.atan2(branchHoriz.z, branchHoriz.x);
        const angleDiff = Math.abs(Math.atan2(Math.sin(anchor.theta - branchAngle), Math.cos(anchor.theta - branchAngle)));

        if (heightDiff < 0.72 && angleDiff < 0.65 && lookXZ.dot(branchHoriz) > 0.52 && this.pitch < 0.45) {
          // Step smoothly out onto the branch!
          const stepPos = new THREE.Vector3().lerpVectors(branch.start, branch.end, 0.24);
          const proj = projectOntoBranchXZ(stepPos.x, stepPos.z, branch);
          this.position.set(stepPos.x, proj.point.y + proj.radius * 0.92, stepPos.z);
          this.velocity.copy(branchHoriz).multiplyScalar(4.0);
          this.lastDetachedTreeId = anchor.tree.id;
          this.relatchCooldown = 0.45;
          this.climbAnchor = null;
          this.moveState = 'ground';
          this.currentSurface = 'branch';
          this.audio.playStep('branch');
          return;
        }
      }
    }

    // 4. Reaching top of porch post -> pop cleanly onto the porch roof!
    if (anchor.kind === 'post' && this.position.y >= maxY - 0.15) {
      this.position.y = maxY + 0.05;
      this.position.z -= 0.75; // step back onto porch roof deck
      this.climbAnchor = null;
      this.relatchCooldown = 0.35;
      this.moveState = 'ground';
      this.audio.playStep('roof');
      return;
    }

    // 5. Reaching top of tree trunk -> hop out onto highest branch or launch gently!
    if (anchor.kind === 'tree' && anchor.tree && this.position.y >= maxY - 0.5) {
      const topBranch = anchor.tree.branches[anchor.tree.branches.length - 1];
      if (topBranch) {
        const p = new THREE.Vector3().lerpVectors(topBranch.start, topBranch.end, 0.28);
        this.position.set(p.x, p.y + topBranch.startRadius + 0.08, p.z);
      }
      this.lastDetachedTreeId = anchor.tree.id;
      this.relatchCooldown = 0.45;
      this.climbAnchor = null;
      this.moveState = 'ground';
      return;
    }

    // 6. Climbing down to the ground/porch smoothly detaches!
    const groundAtPos = querySupportSurface(
      this.world,
      this.position.x,
      this.position.y + 0.1,
      this.position.z,
      this.radius,
      0.25
    );
    if (this.position.y <= Math.max(minY, groundAtPos.height) + 0.08 && dy < 0) {
      this.position.y = groundAtPos.height;
      this.lastDetachedTreeId = anchor.tree?.id ?? null;
      this.relatchCooldown = 0.3;
      this.climbAnchor = null;
      this.moveState = 'ground';
    }
  }

  private syncCamera(dt: number, isMoving = false, isSprinting = false) {
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // Snappy squirrel-scamper head bob
    if ((this.moveState === 'ground' && horizSpeed > 0.6) || (this.moveState === 'climbing' && isMoving)) {
      const freq = this.moveState === 'climbing' ? 14 : isSprinting ? 16 : 11.5;
      this.bobPhase += dt * freq;
    } else {
      this.bobPhase += dt * 1.8;
    }

    const bobAmp =
      this.moveState === 'ground' && horizSpeed > 0.6
        ? isSprinting
          ? 0.038
          : 0.025
        : this.moveState === 'climbing' && isMoving
        ? 0.028
        : 0.004;

    const bobY = Math.sin(this.bobPhase) * bobAmp - this.landingDip;
    const bobX = Math.cos(this.bobPhase * 0.5) * bobAmp * 0.5;

    // Cute tiny chirp shake when chattering
    const shakeX = this.chatterShake > 0 ? Math.sin(this.chatterShake * 40) * 0.015 * this.chatterShake : 0;
    const shakeY = this.chatterShake > 0 ? Math.cos(this.chatterShake * 52) * 0.012 * this.chatterShake : 0;

    this.camera.position.set(
      this.position.x + bobX + shakeX,
      this.position.y + this.eyeHeight + bobY + shakeY,
      this.position.z
    );

    // Subtle dynamic FOV boost when sprinting, gliding, or in Zoomies!
    const targetFov =
      this.zoomiesTimer > 0
        ? 84
        : this.moveState === 'gliding'
        ? 82
        : isSprinting && horizSpeed > 4
        ? 79
        : 74;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 8));
      this.camera.updateProjectionMatrix();
    }

    // Apply camera orientation (YXZ order prevents roll drift)
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    // Slight playful banking when strafing or gliding
    const strafeRoll =
      this.moveState === 'gliding'
        ? -((this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0)) * 0.075
        : 0;
    this.camera.rotation.z = THREE.MathUtils.lerp(this.camera.rotation.z, strafeRoll, Math.min(1, dt * 7));

    // Animate first-person squirrel paws!
    const pawCycle = Math.sin(this.bobPhase);
    if (this.moveState === 'gliding') {
      // Spread paws wide for gliding!
      this.leftPaw.position.lerp(new THREE.Vector3(-0.08, 0.03, -0.02), Math.min(1, dt * 10));
      this.rightPaw.position.lerp(new THREE.Vector3(0.08, 0.03, -0.02), Math.min(1, dt * 10));
      this.leftPaw.rotation.z = THREE.MathUtils.lerp(this.leftPaw.rotation.z, 0.48, Math.min(1, dt * 10));
      this.rightPaw.rotation.z = THREE.MathUtils.lerp(this.rightPaw.rotation.z, -0.48, Math.min(1, dt * 10));
    } else if (this.moveState === 'climbing') {
      // Alternating claw-climbing reach!
      const reach = isMoving ? pawCycle : 0;
      this.leftPaw.position.set(0, 0.07 + reach * 0.04, -0.03 + reach * 0.03);
      this.rightPaw.position.set(0, 0.07 - reach * 0.04, -0.03 - reach * 0.03);
      this.leftPaw.rotation.z = 0;
      this.rightPaw.rotation.z = 0;
    } else {
      // Scampering or idle
      const runAmp = isMoving && this.moveState === 'ground' ? 0.024 : 0.004;
      this.leftPaw.position.lerp(new THREE.Vector3(0, pawCycle * runAmp, -pawCycle * runAmp), Math.min(1, dt * 14));
      this.rightPaw.position.lerp(new THREE.Vector3(0, -pawCycle * runAmp, pawCycle * runAmp), Math.min(1, dt * 14));
      this.leftPaw.rotation.z = THREE.MathUtils.lerp(this.leftPaw.rotation.z, 0, Math.min(1, dt * 12));
      this.rightPaw.rotation.z = THREE.MathUtils.lerp(this.rightPaw.rotation.z, 0, Math.min(1, dt * 12));
    }

    // Pop animation on held nut
    if (this.carrying.length > 0) {
      const popScale = 1 + Math.sin(this.grabAnim * Math.PI) * 0.45;
      this.heldNutGroup.scale.setScalar(popScale);
      this.heldNutGroup.rotation.y += dt * 1.4;
    }
  }

  getHudSnapshot(): PlayerHudSnapshot {
    const nest = this.world.playerNest;
    const dx = nest.position.x - this.position.x;
    const dz = nest.position.z - this.position.z;
    const dist3D = this.position.distanceTo(nest.position);

    // Compute relative bearing to nest from player's yaw (-PI..PI; 0 = straight ahead)
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const nestBearingRad = Math.atan2(dx * rightX + dz * rightZ, dx * fwdX + dz * fwdZ);

    let activePrompt: string | null = null;
    if (this.carrying.length >= this.maxCarry) {
      activePrompt = 'Cheeks full! Climb your Home Oak & stash in your nest!';
    } else if (this.moveState === 'climbing') {
      activePrompt = 'Climbing! [W/S] Up/Down · [A/D] Orbit · [Space] Tree Leap';
    } else if (this.moveState === 'gliding') {
      activePrompt = 'Tail Gliding! Steer with [WASD]';
    } else if (this.zoomiesTimer > 0) {
      activePrompt = 'FULL-CHEEK ZOOMIES! Speed Boost Active!';
    }

    return {
      moveState: this.moveState,
      stamina: this.stamina,
      carrying: [...this.carrying],
      carryingPoints: this.getCarryingPoints(),
      maxCarry: this.maxCarry,
      zoomiesTimer: this.zoomiesTimer,
      chatterCooldown: this.chatterCooldown,
      nearNest: dist3D < nest.radius + 1.5,
      nestDistance: dist3D,
      nestBearingRad,
      nestElevationDelta: nest.position.y - this.position.y,
      activePrompt,
    };
  }
}
