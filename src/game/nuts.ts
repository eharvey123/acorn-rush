import * as THREE from 'three/webgpu';
import { getTerrainHeight, type WorldCollider } from './collision';
import type { GameMaterials } from './materials';
import { NUT_SPECS, type NestData, type NutKind } from './types';

export interface WorldNut {
  id: number;
  kind: NutKind;
  points: number;
  position: THREE.Vector3;
  baseY: number;
  isElevated: boolean; // on branch, roof, porch, fence
  mesh: THREE.Group;
  beacon?: THREE.Mesh;
  bobPhase: number;
  claimedByRivalId: string | null;
  droppedProtection: number; // brief grace timer so rival doesn't insta-regrab own dropped nut
}

interface SpawnSpot {
  pos: THREE.Vector3;
  elevated: boolean;
  preferredKind?: NutKind;
  label?: string;
}

export class NutManager {
  readonly nuts: WorldNut[] = [];
  private nextId = 1;
  private readonly scene: THREE.Scene;
  private readonly world: WorldCollider;
  private readonly mats: GameMaterials;
  private readonly spawnSpots: SpawnSpot[] = [];

  private targetNormalCount = 72;
  private goldenTimer = 18.0;
  private activeGoldenAnnouncement: { text: string; timer: number } | null = null;

  onGoldenSpawned?: (locationLabel: string) => void;

  constructor(scene: THREE.Scene, world: WorldCollider, mats: GameMaterials) {
    this.scene = scene;
    this.world = world;
    this.mats = mats;
    this.buildSpawnCatalog();
  }

  private buildSpawnCatalog() {
    this.spawnSpots.length = 0;

    // 1. Inside & around autumn leaf piles (great spots for acorns & hidden walnuts!)
    for (const pile of this.world.leafPiles) {
      for (let k = 0; k < 2; k++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * pile.radius * 0.78;
        const x = pile.position.x + Math.cos(a) * r;
        const z = pile.position.z + Math.sin(a) * r;
        this.spawnSpots.push({
          pos: new THREE.Vector3(x, getTerrainHeight(x, z) + 0.14, z),
          elevated: false,
          preferredKind: k === 0 ? 'acorn' : 'walnut',
          label: 'a crunchy leaf pile',
        });
      }
    }

    // 2. Around the base & canopy shadow of every backyard tree
    for (const tree of this.world.trees) {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + Math.random() * 0.5;
        const r = tree.baseRadius + 1.1 + Math.random() * 6.5;
        const x = THREE.MathUtils.clamp(tree.position.x + Math.cos(a) * r, -30, 30);
        const z = THREE.MathUtils.clamp(tree.position.z + Math.sin(a) * r, -13.5, 30);
        this.spawnSpots.push({
          pos: new THREE.Vector3(x, getTerrainHeight(x, z) + 0.12, z),
          elevated: false,
          preferredKind: tree.id === 'golden-walnut' ? 'walnut' : 'acorn',
          label: `under the ${tree.name}`,
        });
      }

      // High-reward elevated branch nuts! (Never directly on top of a nest)
      for (const br of tree.branches) {
        if (br.isNestBranch) continue;
        const t = 0.55 + Math.random() * 0.32;
        const bp = new THREE.Vector3().lerpVectors(br.start, br.end, t);
        const r = THREE.MathUtils.lerp(br.startRadius, br.endRadius, t);
        bp.y += r + 0.14;
        this.spawnSpots.push({
          pos: bp,
          elevated: true,
          preferredKind: Math.random() < 0.55 ? 'walnut' : 'hazelnut',
          label: `high in the ${tree.name}`,
        });
      }
    }

    // 3. Farmhouse Porch, Porch Roof, Shed Roof, Picnic Table, Fence Rails & Garden!
    const porchY = getTerrainHeight(0, -24) + 0.72;
    const porchRoofY = getTerrainHeight(0, -24) + 3.8;
    const shedY = getTerrainHeight(-22, -16) + 3.4;
    const picnicY = getTerrainHeight(9.5, -7.5) + 0.89;

    const landmarks: Array<[number, number, number, NutKind, string]> = [
      [-6.5, porchY + 0.14, -17.0, 'hazelnut', 'the farmhouse porch'],
      [6.2, porchY + 0.14, -17.2, 'hazelnut', 'the farmhouse porch'],
      [0.0, porchRoofY + 0.16, -17.0, 'walnut', 'the farmhouse porch roof'],
      [-5.5, porchRoofY + 0.16, -17.0, 'walnut', 'the farmhouse porch roof'],
      [5.5, porchRoofY + 0.16, -17.0, 'walnut', 'the farmhouse porch roof'],
      [-22.0, shedY + 0.16, -16.0, 'walnut', 'the red shed roof'],
      [9.5, picnicY + 0.14, -7.5, 'hazelnut', 'the picnic table'],
      [-20.5, getTerrainHeight(-20.5, 4.5) + 0.52, 4.5, 'hazelnut', 'the pumpkin garden'],
      [-21.2, getTerrainHeight(-21.2, 8.1) + 0.52, 8.1, 'hazelnut', 'the pumpkin garden'],
      [-32, getTerrainHeight(-32, 0) + 1.28, 0, 'hazelnut', 'the west split-rail fence'],
      [32, getTerrainHeight(32, 4) + 1.28, 4, 'hazelnut', 'the east split-rail fence'],
      [0, getTerrainHeight(0, 32) + 1.28, 32, 'hazelnut', 'the south split-rail fence'],
    ];

    for (const [x, y, z, kind, label] of landmarks) {
      this.spawnSpots.push({
        pos: new THREE.Vector3(x, y, z),
        elevated: true,
        preferredKind: kind,
        label,
      });
    }

    // 4. Open grassy backyard meadow spots
    for (let i = 0; i < 40; i++) {
      const x = (Math.random() - 0.5) * 58;
      const z = -12 + Math.random() * 42;
      this.spawnSpots.push({
        pos: new THREE.Vector3(x, getTerrainHeight(x, z) + 0.12, z),
        elevated: false,
        label: 'the sunny backyard lawn',
      });
    }
  }

  reset() {
    for (const nut of this.nuts) {
      this.scene.remove(nut.mesh);
    }
    this.nuts.length = 0;

    // Clear visual stashed nuts in all nests
    for (const nest of this.world.nests) {
      for (const m of nest.stashedMeshes) {
        nest.group.remove(m);
      }
      nest.stashedMeshes.length = 0;
    }

    this.goldenTimer = 16.0;
    this.activeGoldenAnnouncement = null;

    // Seed a welcoming trail of nuts right ahead of the player leading to the Grand Home Oak!
    const starterTrail: Array<[number, number, NutKind]> = [
      [1.1, -5.2, 'acorn'],
      [1.7, -2.0, 'hazelnut'],
      [2.3, 1.4, 'acorn'],
      [2.8, 3.8, 'walnut'],
    ];
    for (const [tx, tz, kind] of starterTrail) {
      this.createNut(kind, new THREE.Vector3(tx, getTerrainHeight(tx, tz) + 0.14, tz), false);
    }

    // Seed initial yard full of nuts!
    for (let i = 0; i < this.targetNormalCount; i++) {
      this.spawnOneNormalNut();
    }
  }

  private pickNormalKind(preferred?: NutKind): NutKind {
    if (preferred && preferred !== 'golden' && Math.random() < 0.55) {
      return preferred;
    }
    const r = Math.random() * 100;
    if (r < NUT_SPECS.acorn.weight) return 'acorn';
    if (r < NUT_SPECS.acorn.weight + NUT_SPECS.hazelnut.weight) return 'hazelnut';
    return 'walnut';
  }

  private spawnOneNormalNut() {
    // Choose a spot not already occupied
    for (let attempt = 0; attempt < 24; attempt++) {
      const spot = this.spawnSpots[Math.floor(Math.random() * this.spawnSpots.length)];
      let occupied = false;
      for (const existing of this.nuts) {
        if (existing.position.distanceToSquared(spot.pos) < 1.35 * 1.35) {
          occupied = true;
          break;
        }
      }
      if (occupied) continue;

      const kind = this.pickNormalKind(spot.preferredKind);
      const jitterX = spot.elevated ? 0 : (Math.random() - 0.5) * 0.9;
      const jitterZ = spot.elevated ? 0 : (Math.random() - 0.5) * 0.9;
      const px = spot.pos.x + jitterX;
      const pz = spot.pos.z + jitterZ;
      const py = spot.elevated ? spot.pos.y : getTerrainHeight(px, pz) + 0.13;
      this.createNut(kind, new THREE.Vector3(px, py, pz), spot.elevated);
      return;
    }
  }

  private spawnGoldenAcorn() {
    // Only 1 golden acorn active at once so every drop feels like a mini-event!
    if (this.nuts.some((n) => n.kind === 'golden')) return;

    // Pick a dramatic spot (elevated landmark/branch or yard spot)
    const candidates = this.spawnSpots.filter((s) => s.label);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (!chosen) return;

    const pos = chosen.pos.clone();
    pos.y += 0.08;
    this.createNut('golden', pos, chosen.elevated);
    const label = chosen.label ?? 'the backyard';
    this.activeGoldenAnnouncement = {
      text: `Golden Acorn (+5) appeared near ${label}!`,
      timer: 5.5,
    };
    this.onGoldenSpawned?.(label);
  }

  spawnDroppedNut(kind: NutKind, pos: THREE.Vector3): WorldNut {
    const dropPos = pos.clone();
    dropPos.y = Math.max(getTerrainHeight(dropPos.x, dropPos.z) + 0.14, dropPos.y);
    const nut = this.createNut(kind, dropPos, false);
    nut.droppedProtection = 2.0;
    return nut;
  }

  private createNut(kind: NutKind, position: THREE.Vector3, isElevated: boolean): WorldNut {
    const mesh = this.buildNutMesh(kind);
    mesh.position.copy(position);
    this.scene.add(mesh);

    let beacon: THREE.Mesh | undefined;
    if (kind === 'golden') {
      const bGeo = new THREE.CylinderGeometry(0.18, 0.36, 5.5, 12, 1, true);
      beacon = new THREE.Mesh(bGeo, this.mats.beaconRing);
      beacon.position.y = 2.75;
      mesh.add(beacon);
    }

    const nut: WorldNut = {
      id: this.nextId++,
      kind,
      points: NUT_SPECS[kind].points,
      position: position.clone(),
      baseY: position.y,
      isElevated,
      mesh,
      beacon,
      bobPhase: Math.random() * Math.PI * 2,
      claimedByRivalId: null,
      droppedProtection: 0,
    };
    this.nuts.push(nut);
    return nut;
  }

  buildNutMesh(kind: NutKind, scale = 1.0): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'acorn' || kind === 'golden') {
      const bodyMat = kind === 'golden' ? this.mats.goldenNut : this.mats.acornBody;
      const capMat = kind === 'golden' ? this.mats.goldenNut : this.mats.acornCap;
      const s = kind === 'golden' ? 1.38 * scale : 1.05 * scale;

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.105 * s, 10, 8), bodyMat);
      body.scale.set(0.9, 1.22, 0.9);
      body.castShadow = true;
      g.add(body);

      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.04 * s, 0.06 * s, 7), bodyMat);
      tip.rotation.x = Math.PI;
      tip.position.y = -0.13 * s;
      g.add(tip);

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.118 * s, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
        capMat
      );
      cap.position.y = 0.03 * s;
      cap.castShadow = true;
      g.add(cap);

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.015 * s, 0.018 * s, 0.08 * s, 5), capMat);
      stem.position.y = 0.16 * s;
      stem.rotation.z = 0.18;
      g.add(stem);
    } else if (kind === 'hazelnut') {
      const s = 1.05 * scale;
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.108 * s, 10, 8), this.mats.hazelnutBody);
      body.scale.set(1.08, 0.96, 0.95);
      body.castShadow = true;
      g.add(body);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * s, 0.085 * s, 0.04 * s, 8), this.mats.acornCap);
      base.position.y = -0.075 * s;
      g.add(base);
    } else {
      // Black Walnut — chunky ribbed nut
      const s = 1.18 * scale;
      const body = new THREE.Mesh(new THREE.DodecahedronGeometry(0.115 * s, 1), this.mats.walnutBody);
      body.scale.set(1.05, 1.18, 0.95);
      body.castShadow = true;
      g.add(body);
    }
    return g;
  }

  /**
   * Visually stacks a real 3D stashed nut inside a squirrel's nest!
   */
  addVisualStashToNest(nest: NestData, kind: NutKind) {
    // Cap visual pile density at 45 meshes per nest so frame rate stays buttery smooth
    if (nest.stashedMeshes.length >= 45) return;
    const idx = nest.stashedMeshes.length;
    const layer = Math.floor(idx / 12);
    const angle = idx * 2.39996;
    const radius = Math.min(nest.radius * 0.52, Math.sqrt((idx % 12) / 12) * nest.radius * 0.56);

    const mesh = this.buildNutMesh(kind, 0.78);
    mesh.position.set(
      Math.cos(angle) * radius,
      0.11 + layer * 0.11,
      Math.sin(angle) * radius
    );
    mesh.rotation.set(Math.random() * 0.8, Math.random() * Math.PI * 2, Math.random() * 0.8);
    nest.group.add(mesh);
    nest.stashedMeshes.push(mesh);
  }

  collectNut(nutId: number): WorldNut | null {
    const idx = this.nuts.findIndex((n) => n.id === nutId);
    if (idx === -1) return null;
    const [nut] = this.nuts.splice(idx, 1);
    this.scene.remove(nut.mesh);
    return nut;
  }

  getGoldenAnnouncement(): string | null {
    return this.activeGoldenAnnouncement ? this.activeGoldenAnnouncement.text : null;
  }

  update(dt: number, elapsed: number, gameRunning: boolean) {
    // Gentle attractive spin & sunlit hover bob so nuts are joyful to spot!
    for (const nut of this.nuts) {
      if (nut.droppedProtection > 0) {
        nut.droppedProtection = Math.max(0, nut.droppedProtection - dt);
      }
      const speed = nut.kind === 'golden' ? 2.4 : 1.3;
      nut.mesh.rotation.y += dt * speed;
      const bobAmt = nut.kind === 'golden' ? 0.11 : 0.045;
      nut.mesh.position.y = nut.baseY + Math.sin(elapsed * 2.6 + nut.bobPhase) * bobAmt;
    }

    if (this.activeGoldenAnnouncement) {
      this.activeGoldenAnnouncement.timer -= dt;
      if (this.activeGoldenAnnouncement.timer <= 0) {
        this.activeGoldenAnnouncement = null;
      }
    }

    if (!gameRunning) return;

    // Maintain a lively yard full of nuts
    const normalCount = this.nuts.filter((n) => n.kind !== 'golden').length;
    if (normalCount < this.targetNormalCount) {
      this.spawnOneNormalNut();
    }

    // Periodic Golden Acorn drop!
    this.goldenTimer -= dt;
    if (this.goldenTimer <= 0) {
      this.goldenTimer = 26.0 + Math.random() * 8.0;
      this.spawnGoldenAcorn();
    }
  }
}
