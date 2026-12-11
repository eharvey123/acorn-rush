import * as THREE from 'three/webgpu';
import { getTerrainHeight, YARD_HALF_SIZE, type WorldCollider } from './collision';
import type { GameMaterials } from './materials';
import type { BranchData, ClimbablePost, LeafPileData, NestData, SolidBox, TreeData } from './types';

// Deterministic PRNG for lush, repeatable backyard layout
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DriftingLeaf {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  spinX: number;
  spinY: number;
  phase: number;
  scale: number;
}

export interface BuiltWorld extends WorldCollider {
  updateAtmosphere: (dt: number, elapsed: number) => void;
  driftingLeavesMesh: THREE.InstancedMesh;
}

interface TreeBlueprint {
  id: string;
  name: string;
  x: number;
  z: number;
  trunkHeight: number;
  baseRadius: number;
  topRadius: number;
  isBirch?: boolean;
  palette: number[];
  nestOwner?: { id: string; name: string; isPlayer: boolean; branchAngle: number; nestHeight: number };
  branchSpecs: Array<{
    heightRatio: number;
    angle: number;
    length: number;
    rise: number;
    radiusRatio: number;
  }>;
}

const TREE_BLUEPRINTS: TreeBlueprint[] = [
  {
    id: 'home-oak',
    name: 'Grand Home Oak',
    x: 3.5,
    z: 6.5,
    trunkHeight: 11.5,
    baseRadius: 0.82,
    topRadius: 0.42,
    palette: [0xd98a2b, 0xe8a838, 0xc26925, 0x9b5a24, 0xf0be4d],
    nestOwner: { id: 'player', name: 'Your Nest', isPlayer: true, branchAngle: -Math.PI * 0.62, nestHeight: 5.8 },
    branchSpecs: [
      { heightRatio: 0.5, angle: -Math.PI * 0.62, length: 4.5, rise: 0.55, radiusRatio: 0.42 }, // Nest branch (wide & cozy!)
      { heightRatio: 0.44, angle: 0.55, length: 5.2, rise: 1.1, radiusRatio: 0.36 },
      { heightRatio: 0.58, angle: 2.05, length: 5.4, rise: 1.35, radiusRatio: 0.35 },
      { heightRatio: 0.68, angle: -2.4, length: 4.9, rise: 1.2, radiusRatio: 0.32 },
      { heightRatio: 0.78, angle: -0.45, length: 4.6, rise: 1.3, radiusRatio: 0.3 },
      { heightRatio: 0.88, angle: 1.25, length: 3.8, rise: 1.0, radiusRatio: 0.26 },
    ],
  },
  {
    id: 'crimson-maple',
    name: 'Crimson Maple',
    x: -14.5,
    z: 13.5,
    trunkHeight: 11.0,
    baseRadius: 0.72,
    topRadius: 0.36,
    palette: [0xc93828, 0xe0522b, 0xa8251e, 0xe87a2e, 0xd44528],
    nestOwner: { id: 'barnaby', name: "Barnaby's Nest", isPlayer: false, branchAngle: 0.35, nestHeight: 6.0 },
    branchSpecs: [
      { heightRatio: 0.54, angle: 0.35, length: 4.4, rise: 0.6, radiusRatio: 0.38 },
      { heightRatio: 0.46, angle: -1.1, length: 4.8, rise: 1.1, radiusRatio: 0.34 },
      { heightRatio: 0.62, angle: 1.85, length: 4.7, rise: 1.2, radiusRatio: 0.32 },
      { heightRatio: 0.74, angle: -2.6, length: 4.3, rise: 1.15, radiusRatio: 0.28 },
      { heightRatio: 0.85, angle: 0.9, length: 3.6, rise: 0.9, radiusRatio: 0.25 },
    ],
  },
  {
    id: 'amber-hickory',
    name: 'Amber Hickory',
    x: 18.5,
    z: 11.5,
    trunkHeight: 11.4,
    baseRadius: 0.74,
    topRadius: 0.38,
    palette: [0xe0a124, 0xc77d1e, 0xf2c249, 0x8a7d2b, 0xd48e24],
    nestOwner: { id: 'hazel', name: "Hazel's Nest", isPlayer: false, branchAngle: -2.5, nestHeight: 5.9 },
    branchSpecs: [
      { heightRatio: 0.52, angle: -2.5, length: 4.5, rise: 0.6, radiusRatio: 0.38 },
      { heightRatio: 0.45, angle: 0.6, length: 4.6, rise: 1.1, radiusRatio: 0.34 },
      { heightRatio: 0.64, angle: 2.1, length: 5.0, rise: 1.25, radiusRatio: 0.32 },
      { heightRatio: 0.76, angle: -0.9, length: 4.4, rise: 1.1, radiusRatio: 0.28 },
      { heightRatio: 0.88, angle: 1.3, length: 3.5, rise: 0.9, radiusRatio: 0.25 },
    ],
  },
  {
    id: 'golden-walnut',
    name: 'Backyard Black Walnut',
    x: 17.5,
    z: -14.0,
    trunkHeight: 11.8,
    baseRadius: 0.76,
    topRadius: 0.38,
    palette: [0x6f842c, 0x9fa832, 0xc7a22e, 0x566e28, 0xb88b2a],
    nestOwner: { id: 'pippin', name: "Pippin's Nest", isPlayer: false, branchAngle: 2.35, nestHeight: 6.2 },
    branchSpecs: [
      { heightRatio: 0.53, angle: 2.35, length: 4.6, rise: 0.65, radiusRatio: 0.38 },
      { heightRatio: 0.44, angle: -0.6, length: 4.7, rise: 1.0, radiusRatio: 0.34 },
      { heightRatio: 0.62, angle: 0.9, length: 5.1, rise: 1.2, radiusRatio: 0.32 },
      { heightRatio: 0.74, angle: -2.2, length: 4.6, rise: 1.15, radiusRatio: 0.3 },
      { heightRatio: 0.86, angle: 3.1, length: 3.7, rise: 0.95, radiusRatio: 0.25 },
    ],
  },
  {
    id: 'silver-birch',
    name: 'Silver Birch',
    x: -14.5,
    z: -3.5,
    trunkHeight: 10.2,
    baseRadius: 0.54,
    topRadius: 0.26,
    isBirch: true,
    palette: [0xf4ce4b, 0xebb534, 0xdba028, 0xf8de6a],
    branchSpecs: [
      { heightRatio: 0.48, angle: 0.25, length: 4.2, rise: 0.9, radiusRatio: 0.36 },
      { heightRatio: 0.56, angle: 1.9, length: 4.3, rise: 1.1, radiusRatio: 0.34 },
      { heightRatio: 0.68, angle: -1.7, length: 4.1, rise: 1.0, radiusRatio: 0.3 },
      { heightRatio: 0.8, angle: -0.4, length: 3.5, rise: 0.95, radiusRatio: 0.26 },
    ],
  },
  {
    id: 'south-oak',
    name: 'South Pasture Oak',
    x: -4.5,
    z: 22.5,
    trunkHeight: 10.8,
    baseRadius: 0.68,
    topRadius: 0.34,
    palette: [0xb85224, 0xd4762a, 0x993e1e, 0xe29732],
    branchSpecs: [
      { heightRatio: 0.46, angle: -1.2, length: 5.0, rise: 1.05, radiusRatio: 0.36 },
      { heightRatio: 0.56, angle: 0.4, length: 4.8, rise: 1.15, radiusRatio: 0.34 },
      { heightRatio: 0.68, angle: 2.2, length: 4.6, rise: 1.1, radiusRatio: 0.3 },
      { heightRatio: 0.82, angle: -2.6, length: 3.9, rise: 0.95, radiusRatio: 0.27 },
    ],
  },
  {
    id: 'east-maple',
    name: 'Sunset Sugar Maple',
    x: 11.5,
    z: 22.0,
    trunkHeight: 10.6,
    baseRadius: 0.66,
    topRadius: 0.33,
    palette: [0xe65f26, 0xf28a2e, 0xc93a24, 0xf5b038],
    branchSpecs: [
      { heightRatio: 0.47, angle: -2.1, length: 4.9, rise: 1.0, radiusRatio: 0.36 },
      { heightRatio: 0.58, angle: -0.5, length: 4.7, rise: 1.15, radiusRatio: 0.34 },
      { heightRatio: 0.7, angle: 1.2, length: 4.5, rise: 1.1, radiusRatio: 0.3 },
      { heightRatio: 0.82, angle: 2.7, length: 3.8, rise: 0.95, radiusRatio: 0.26 },
    ],
  },
  {
    id: 'corner-oak',
    name: 'West Fence Oak',
    x: -23.5,
    z: 21.0,
    trunkHeight: 10.4,
    baseRadius: 0.64,
    topRadius: 0.32,
    palette: [0x587630, 0x899432, 0xc98b2c, 0x456026],
    branchSpecs: [
      { heightRatio: 0.48, angle: -0.4, length: 4.8, rise: 1.05, radiusRatio: 0.36 },
      { heightRatio: 0.6, angle: 1.1, length: 4.5, rise: 1.1, radiusRatio: 0.33 },
      { heightRatio: 0.72, angle: -2.1, length: 4.3, rise: 1.0, radiusRatio: 0.3 },
      { heightRatio: 0.84, angle: 2.5, length: 3.6, rise: 0.9, radiusRatio: 0.26 },
    ],
  },
];

export function buildRuralBackyardWorld(scene: THREE.Scene, mats: GameMaterials): BuiltWorld {
  const rand = mulberry32(421337);
  const trees: TreeData[] = [];
  const nests: NestData[] = [];
  const boxes: SolidBox[] = [];
  const leafPiles: LeafPileData[] = [];
  const climbablePosts: ClimbablePost[] = [];

  // 1. Sky Dome
  const skyGeo = new THREE.SphereGeometry(210, 32, 20);
  const skyMesh = new THREE.Mesh(skyGeo, mats.sky);
  scene.add(skyMesh);

  // 2. Terrain Mesh (200m x 200m rolling rural property)
  const terrainGeo = new THREE.PlaneGeometry(220, 220, 128, 128);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    tPos.setY(i, getTerrainHeight(x, z));
  }
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(terrainGeo, mats.terrain);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // 3. Rural Farmhouse + Walkable Wrap-Around Porch & Steps
  buildFarmhouse(scene, mats, boxes, climbablePosts);

  // 4. Red Garden Shed & Firewood Stack
  buildShedAndWoodpile(scene, mats, boxes);

  // 5. Backyard Props: Picnic Table, Stone Birdbath, Pumpkin Garden, Stepping Stones
  buildBackyardProps(scene, mats, boxes, rand);

  // 6. Walkable Rustic Split-Rail Fence enclosing the 64x64 yard
  buildSplitRailFence(scene, mats, boxes);

  // 7. Hero Climbable Trees, Branches, Foliage Canopy & Nests
  const canopyTransforms: Array<{ pos: THREE.Vector3; scale: THREE.Vector3; rot: THREE.Euler; color: number }> = [];
  let playerNest!: NestData;

  for (const bp of TREE_BLUEPRINTS) {
    const baseY = getTerrainHeight(bp.x, bp.z);
    const treeGroup = new THREE.Group();
    const barkMat = bp.isBirch ? mats.birchBark : mats.bark;

    // Tapered trunk with root flare
    const trunkGeo = new THREE.CylinderGeometry(bp.topRadius, bp.baseRadius, bp.trunkHeight, 12, 6);
    const tp = trunkGeo.attributes.position;
    for (let i = 0; i < tp.count; i++) {
      const ly = tp.getY(i) + bp.trunkHeight * 0.5;
      const frac = ly / bp.trunkHeight;
      const flare = Math.pow(1 - Math.min(1, frac * 4.5), 2) * 0.2;
      const angle = Math.atan2(tp.getZ(i), tp.getX(i));
      const rootWave = 1 + flare * (0.7 + 0.5 * Math.sin(angle * 5));
      tp.setX(i, tp.getX(i) * rootWave);
      tp.setZ(i, tp.getZ(i) * rootWave);
    }
    trunkGeo.computeVertexNormals();
    const trunkMesh = new THREE.Mesh(trunkGeo, barkMat);
    trunkMesh.position.set(bp.x, baseY + bp.trunkHeight * 0.5 - 0.15, bp.z);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    treeGroup.add(trunkMesh);

    const branches: BranchData[] = [];
    let treeNest: NestData | undefined;

    bp.branchSpecs.forEach((bs, idx) => {
      const startY = baseY + bp.trunkHeight * bs.heightRatio;
      const start = new THREE.Vector3(bp.x, startY, bp.z);
      const end = new THREE.Vector3(
        bp.x + Math.cos(bs.angle) * bs.length,
        startY + bs.rise,
        bp.z + Math.sin(bs.angle) * bs.length
      );
      const startR = bp.baseRadius * bs.radiusRatio;
      const endR = startR * 0.58;
      const isNestBranch = idx === 0 && Boolean(bp.nestOwner);

      const branchData: BranchData = {
        id: `${bp.id}-b${idx}`,
        treeId: bp.id,
        start,
        end,
        startRadius: startR,
        endRadius: endR,
        isNestBranch,
      };
      branches.push(branchData);

      // Visual branch cylinder oriented from start to end
      const dir = new THREE.Vector3().subVectors(end, start);
      const len = dir.length();
      const bGeo = new THREE.CylinderGeometry(endR, startR, len, 8);
      const bMesh = new THREE.Mesh(bGeo, barkMat);
      bMesh.position.copy(start).addScaledVector(dir, 0.5);
      bMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      bMesh.castShadow = true;
      bMesh.receiveShadow = true;
      treeGroup.add(bMesh);

      // Foliage clusters along outer part of each branch (crisp stylized autumn leaf puffs!)
      const clusterCount = 11;
      for (let c = 0; c < clusterCount; c++) {
        const t = 0.5 + rand() * 0.68;
        const cPos = new THREE.Vector3().lerpVectors(start, end, Math.min(1.18, t));
        cPos.x += (rand() - 0.5) * 2.8;
        cPos.y += 0.55 + rand() * 1.9;
        cPos.z += (rand() - 0.5) * 2.8;
        const s = 0.88 + rand() * 0.85;
        canopyTransforms.push({
          pos: cPos,
          scale: new THREE.Vector3(s * 1.25, s * 0.78, s * 1.15),
          rot: new THREE.Euler(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI),
          color: bp.palette[Math.floor(rand() * bp.palette.length)],
        });
      }

      // Build cozy nest on the designated nest branch!
      if (isNestBranch && bp.nestOwner) {
        const nestPos = new THREE.Vector3().lerpVectors(start, end, 0.58);
        nestPos.y += THREE.MathUtils.lerp(startR, endR, 0.58) * 0.72;
        treeNest = buildNestVisual(scene, mats, {
          ownerId: bp.nestOwner.id,
          ownerName: bp.nestOwner.name,
          treeId: bp.id,
          position: nestPos,
          radius: bp.nestOwner.isPlayer ? 1.12 : 0.95,
          isPlayer: bp.nestOwner.isPlayer,
        });
        nests.push(treeNest);
        if (bp.nestOwner.isPlayer) {
          playerNest = treeNest;
        }
      }
    });

    // Lush crown canopy clusters above trunk top
    for (let c = 0; c < 26; c++) {
      const ang = rand() * Math.PI * 2;
      const rad = rand() * 4.6;
      const cPos = new THREE.Vector3(
        bp.x + Math.cos(ang) * rad,
        baseY + bp.trunkHeight + (rand() - 0.25) * 3.1,
        bp.z + Math.sin(ang) * rad
      );
      const s = 1.0 + rand() * 0.92;
      canopyTransforms.push({
        pos: cPos,
        scale: new THREE.Vector3(s * 1.25, s * 0.8, s * 1.2),
        rot: new THREE.Euler(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI),
        color: bp.palette[Math.floor(rand() * bp.palette.length)],
      });
    }

    scene.add(treeGroup);

    trees.push({
      id: bp.id,
      name: bp.name,
      position: new THREE.Vector3(bp.x, baseY, bp.z),
      trunkHeight: bp.trunkHeight,
      baseRadius: bp.baseRadius,
      topRadius: bp.topRadius,
      branches,
      nest: treeNest,
      foliagePalette: bp.palette,
    });

    // Add 2–3 rustleable autumn leaf piles near each tree's base
    const pileCount = 2 + (rand() > 0.5 ? 1 : 0);
    for (let p = 0; p < pileCount; p++) {
      const a = rand() * Math.PI * 2;
      const dist = bp.baseRadius + 1.8 + rand() * 3.4;
      const px = THREE.MathUtils.clamp(bp.x + Math.cos(a) * dist, -29, 29);
      const pz = THREE.MathUtils.clamp(bp.z + Math.sin(a) * dist, -12, 29);
      const py = getTerrainHeight(px, pz);
      const radius = 1.15 + rand() * 0.65;
      leafPiles.push({
        position: new THREE.Vector3(px, py, pz),
        radius,
        rustleCooldown: 0,
      });
    }
  }

  // Build InstancedMesh for ALL hero tree canopies + distant perimeter woodland!
  buildDistantForest(scene, mats, canopyTransforms, rand);

  // Stylized faceted leaf cluster geometry for crisp painterly autumn foliage
  const canopyGeo = new THREE.IcosahedronGeometry(1.0, 0);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, mats.canopyLeaf, canopyTransforms.length);
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  canopyTransforms.forEach((item, i) => {
    dummy.position.copy(item.pos);
    dummy.rotation.copy(item.rot);
    dummy.scale.copy(item.scale);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(i, dummy.matrix);
    tmpColor.setHex(item.color);
    canopyInst.setColorAt(i, tmpColor);
  });
  canopyInst.instanceMatrix.needsUpdate = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  scene.add(canopyInst);

  // 8. Instanced Stylized Swaying Grass Blades (4,500 tufts across the backyard!)
  buildInstancedGrass(scene, mats, rand);

  // 9. Instanced Fallen Autumn Leaves (3,600 ground leaves + dense leaf piles!)
  buildFallenLeaves(scene, mats, leafPiles, trees, rand);

  // 10. Slowly Drifting Autumn Leaves fluttering down from the canopy
  const driftingCount = 140;
  const driftLeafGeo = createLeafBladeGeometry(0.16);
  const driftingLeavesMesh = new THREE.InstancedMesh(driftLeafGeo, mats.fallenLeaf, driftingCount);
  const driftingLeaves: DriftingLeaf[] = [];
  const autumnColors = [0xd96b27, 0xe8a832, 0xc23824, 0xf2c94c, 0xa84b20, 0xcd5c28];
  for (let i = 0; i < driftingCount; i++) {
    const x = (rand() - 0.5) * 60;
    const z = (rand() - 0.5) * 58;
    const groundY = getTerrainHeight(x, z);
    driftingLeaves.push({
      x,
      y: groundY + 1.5 + rand() * 13,
      z,
      vx: 0.25 + rand() * 0.4,
      vy: -(0.35 + rand() * 0.4),
      vz: (rand() - 0.5) * 0.35,
      rotX: rand() * Math.PI * 2,
      rotY: rand() * Math.PI * 2,
      rotZ: rand() * Math.PI * 2,
      spinX: (rand() - 0.5) * 2.2,
      spinY: (rand() - 0.5) * 2.5,
      phase: rand() * Math.PI * 2,
      scale: 0.7 + rand() * 0.65,
    });
    tmpColor.setHex(autumnColors[Math.floor(rand() * autumnColors.length)]);
    driftingLeavesMesh.setColorAt(i, tmpColor);
  }
  if (driftingLeavesMesh.instanceColor) driftingLeavesMesh.instanceColor.needsUpdate = true;
  scene.add(driftingLeavesMesh);

  // Atmosphere update callback (drifting falling leaves + beacon bobbing)
  const updateAtmosphere = (dt: number, elapsed: number) => {
    for (let i = 0; i < driftingLeaves.length; i++) {
      const l = driftingLeaves[i];
      l.x += (l.vx + Math.sin(elapsed * 1.4 + l.phase) * 0.55) * dt;
      l.z += (l.vz + Math.cos(elapsed * 1.1 + l.phase) * 0.45) * dt;
      l.y += l.vy * dt;
      l.rotX += l.spinX * dt;
      l.rotY += l.spinY * dt;

      const floorY = getTerrainHeight(l.x, l.z);
      if (l.y < floorY + 0.08 || Math.abs(l.x) > 34 || Math.abs(l.z) > 34) {
        // Respawn gently up inside one of the backyard trees
        const t = trees[i % trees.length];
        const ang = (i * 2.39996 + elapsed) % (Math.PI * 2);
        const rad = 1.0 + (i % 5) * 0.9;
        l.x = t.position.x + Math.cos(ang) * rad;
        l.z = t.position.z + Math.sin(ang) * rad;
        l.y = t.position.y + t.trunkHeight * 0.72 + (i % 4) * 0.9;
      }

      dummy.position.set(l.x, l.y, l.z);
      dummy.rotation.set(l.rotX, l.rotY, l.rotZ);
      dummy.scale.setScalar(l.scale);
      dummy.updateMatrix();
      driftingLeavesMesh.setMatrixAt(i, dummy.matrix);
    }
    driftingLeavesMesh.instanceMatrix.needsUpdate = true;

    // Gentle cooldown tick on leaf piles
    for (const pile of leafPiles) {
      if (pile.rustleCooldown > 0) pile.rustleCooldown = Math.max(0, pile.rustleCooldown - dt);
    }
  };

  return {
    trees,
    nests,
    playerNest,
    boxes,
    leafPiles,
    climbablePosts,
    updateAtmosphere,
    driftingLeavesMesh,
  };
}

function buildNestVisual(
  scene: THREE.Scene,
  mats: GameMaterials,
  opts: {
    ownerId: string;
    ownerName: string;
    treeId: string;
    position: THREE.Vector3;
    radius: number;
    isPlayer: boolean;
  }
): NestData {
  const group = new THREE.Group();
  group.position.copy(opts.position);

  // Outer woven twig bowl
  const outerGeo = new THREE.TorusGeometry(opts.radius * 0.78, opts.radius * 0.34, 8, 18);
  outerGeo.rotateX(Math.PI / 2);
  const outerMesh = new THREE.Mesh(outerGeo, mats.nestTwig);
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  group.add(outerMesh);

  // Cozy floor pad inside the nest
  const padGeo = new THREE.CylinderGeometry(opts.radius * 0.78, opts.radius * 0.65, 0.24, 14);
  const padMesh = new THREE.Mesh(padGeo, mats.nestTwig);
  padMesh.position.y = -0.1;
  padMesh.receiveShadow = true;
  group.add(padMesh);

  // Protruding decorative twigs around rim for authentic squirrel drey silhouette
  const twigGeo = new THREE.CylinderGeometry(0.025, 0.035, opts.radius * 1.05, 5);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const twig = new THREE.Mesh(twigGeo, mats.nestTwig);
    twig.position.set(
      Math.cos(a) * opts.radius * 0.85,
      (i % 2 === 0 ? 0.05 : -0.06),
      Math.sin(a) * opts.radius * 0.85
    );
    twig.rotation.set(Math.PI / 2 + (i % 3 - 1) * 0.25, 0, a + 0.35);
    group.add(twig);
  }

  // Soft mossy/leaf inner cushion
  const linerMat = new THREE.MeshStandardNodeMaterial({
    color: opts.isPlayer ? 0xd99b38 : 0x8f6b42,
    roughness: 0.92,
  });
  const linerMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(opts.radius * 0.66, opts.radius * 0.56, 0.12, 12),
    linerMat
  );
  linerMesh.position.y = 0.03;
  group.add(linerMesh);

  // Player nest gets a warm sunlit homing beacon ring so you can always locate home!
  if (opts.isPlayer) {
    const beaconGeo = new THREE.CylinderGeometry(opts.radius * 0.95, opts.radius * 1.15, 2.6, 20, 1, true);
    const beacon = new THREE.Mesh(beaconGeo, mats.beaconRing);
    beacon.position.y = 1.35;
    group.add(beacon);
  }

  scene.add(group);
  return {
    ownerId: opts.ownerId,
    ownerName: opts.ownerName,
    treeId: opts.treeId,
    position: opts.position.clone(),
    radius: opts.radius,
    isPlayer: opts.isPlayer,
    group,
    stashedMeshes: [],
  };
}

function buildFarmhouse(
  scene: THREE.Scene,
  mats: GameMaterials,
  boxes: SolidBox[],
  climbablePosts: ClimbablePost[]
) {
  const houseGroup = new THREE.Group();
  const baseY = getTerrainHeight(0, -24);

  // Main farmhouse body: x in [-9.5, 9.5], z in [-29.5, -19.5], height 6.4m
  const mainW = 19;
  const mainH = 6.4;
  const mainD = 10;
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(mainW, mainH, mainD), mats.houseSiding);
  bodyMesh.position.set(0, baseY + mainH * 0.5, -24.5);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  houseGroup.add(bodyMesh);

  boxes.push({
    id: 'house-body',
    minX: -9.5,
    maxX: 9.5,
    minY: baseY,
    maxY: baseY + mainH,
    minZ: -29.5,
    maxZ: -19.5,
    walkableTop: false,
    surface: 'wood',
  });

  // Gabled pitched roof
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-10.4, 0);
  roofShape.lineTo(0, 4.3);
  roofShape.lineTo(10.4, 0);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 11.4, bevelEnabled: false });
  roofGeo.translate(0, 0, -5.7);
  const roofMesh = new THREE.Mesh(roofGeo, mats.houseRoof);
  roofMesh.position.set(0, baseY + mainH - 0.1, -24.5);
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  houseGroup.add(roofMesh);

  // Stone chimney
  const chimMesh = new THREE.Mesh(new THREE.BoxGeometry(1.7, 9.8, 1.7), mats.stone);
  chimMesh.position.set(5.6, baseY + 4.9, -25.2);
  chimMesh.castShadow = true;
  houseGroup.add(chimMesh);

  // Warm glowing farmhouse windows & trim
  const trimMat = new THREE.MeshStandardNodeMaterial({ color: 0xf4efe4, roughness: 0.7 });
  const winCoords = [
    [-6.0, 2.4, -19.45],
    [-2.8, 2.4, -19.45],
    [2.8, 2.4, -19.45],
    [6.0, 2.4, -19.45],
    [-5.5, 4.9, -19.45],
    [0.0, 4.9, -19.45],
    [5.5, 4.9, -19.45],
  ];
  for (const [wx, wy, wz] of winCoords) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.75, 0.16), trimMat);
    frame.position.set(wx, baseY + wy, wz);
    houseGroup.add(frame);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.48, 0.2), mats.windowGlow);
    pane.position.set(wx, baseY + wy, wz + 0.02);
    houseGroup.add(pane);
  }

  // Front Door
  const doorMat = new THREE.MeshStandardNodeMaterial({ color: 0x6f2d21, roughness: 0.7 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.45, 2.65, 0.22), doorMat);
  door.position.set(0, baseY + 0.72 + 1.32, -19.46);
  houseGroup.add(door);

  // Walkable Front Wooden Porch Deck: x in [-9.6, 9.6], z in [-19.5, -15.4], top = baseY + 0.72
  const porchH = 0.72;
  const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(19.2, porchH, 4.1), mats.porchWood);
  porchDeck.position.set(0, baseY + porchH * 0.5, -17.45);
  porchDeck.castShadow = true;
  porchDeck.receiveShadow = true;
  houseGroup.add(porchDeck);

  boxes.push({
    id: 'porch-deck',
    minX: -9.6,
    maxX: 9.6,
    minY: baseY,
    maxY: baseY + porchH,
    minZ: -19.5,
    maxZ: -15.4,
    walkableTop: true,
    surface: 'wood',
  });

  // Walkable Porch Steps (3 crisp wide steps so squirrel runs effortlessly up!)
  const stepWidths = 3.6;
  for (let s = 0; s < 3; s++) {
    const sh = porchH * ((3 - s) / 3);
    const szMin = -15.4 + s * 0.55;
    const szMax = szMin + 0.58;
    const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(stepWidths, sh, 0.58), mats.porchWood);
    stepMesh.position.set(0, baseY + sh * 0.5, (szMin + szMax) * 0.5);
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    houseGroup.add(stepMesh);
    boxes.push({
      minX: -stepWidths * 0.5,
      maxX: stepWidths * 0.5,
      minY: baseY,
      maxY: baseY + sh,
      minZ: szMin,
      maxZ: szMax,
      walkableTop: true,
      surface: 'wood',
    });
  }

  // Porch Roof Overhang (walkable! Climb any porch post to reach it for rare nuts!)
  const porchRoofY = baseY + 3.65;
  const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(19.6, 0.28, 4.6), mats.houseRoof);
  porchRoof.position.set(0, porchRoofY, -17.3);
  porchRoof.castShadow = true;
  porchRoof.receiveShadow = true;
  houseGroup.add(porchRoof);

  boxes.push({
    id: 'porch-roof',
    minX: -9.8,
    maxX: 9.8,
    minY: porchRoofY - 0.14,
    maxY: porchRoofY + 0.14,
    minZ: -19.6,
    maxZ: -15.0,
    walkableTop: true,
    surface: 'roof',
  });

  // Porch Wooden Columns (climbable!)
  const postXs = [-9.1, -5.0, -1.9, 1.9, 5.0, 9.1];
  for (const px of postXs) {
    const postH = 2.95;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, postH, 0.24), trimMat);
    post.position.set(px, baseY + porchH + postH * 0.5, -15.65);
    post.castShadow = true;
    houseGroup.add(post);

    climbablePosts.push({
      x: px,
      z: -15.65,
      minY: baseY + porchH,
      maxY: porchRoofY + 0.2,
      radius: 0.18,
    });
  }

  // Porch horizontal railing bars (walkable!)
  const railSpans = [
    [-9.1, -1.9],
    [1.9, 9.1],
  ];
  for (const [rx1, rx2] of railSpans) {
    const w = rx2 - rx1;
    const cx = (rx1 + rx2) * 0.5;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, 0.16), trimMat);
    rail.position.set(cx, baseY + porchH + 0.85, -15.65);
    houseGroup.add(rail);
    boxes.push({
      minX: rx1,
      maxX: rx2,
      minY: baseY + porchH + 0.72,
      maxY: baseY + porchH + 0.91,
      minZ: -15.74,
      maxZ: -15.56,
      walkableTop: true,
      surface: 'wood',
    });
  }

  // Porch wooden bench
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.45, 0.75), mats.porchWood);
  bench.position.set(5.4, baseY + porchH + 0.22, -18.5);
  bench.castShadow = true;
  houseGroup.add(bench);
  boxes.push({
    minX: 4.35,
    maxX: 6.45,
    minY: baseY + porchH,
    maxY: baseY + porchH + 0.45,
    minZ: -18.88,
    maxZ: -18.12,
    walkableTop: true,
    surface: 'wood',
  });

  scene.add(houseGroup);
}

function buildShedAndWoodpile(scene: THREE.Scene, mats: GameMaterials, boxes: SolidBox[]) {
  const sx = -22;
  const sz = -16;
  const baseY = getTerrainHeight(sx, sz);

  const shedGroup = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.1, 4.4), mats.shedWood);
  body.position.set(sx, baseY + 1.55, sz);
  body.castShadow = true;
  body.receiveShadow = true;
  shedGroup.add(body);

  // Shed roof (walkable!)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.35, 5.0), mats.houseRoof);
  roof.position.set(sx, baseY + 3.22, sz);
  roof.castShadow = true;
  roof.receiveShadow = true;
  shedGroup.add(roof);

  boxes.push({
    id: 'shed',
    minX: sx - 2.65,
    maxX: sx + 2.65,
    minY: baseY,
    maxY: baseY + 3.4,
    minZ: sz - 2.25,
    maxZ: sz + 2.25,
    walkableTop: true,
    surface: 'roof',
  });

  // Shed white trim door
  const trimMat = new THREE.MeshStandardNodeMaterial({ color: 0xeee8db, roughness: 0.75 });
  const sDoor = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 0.14), trimMat);
  sDoor.position.set(sx, baseY + 1.1, sz + 2.22);
  shedGroup.add(sDoor);

  // Stacked Firewood Pile right next to shed — acts as natural stairs up to shed roof!
  const logGeo = new THREE.CylinderGeometry(0.14, 0.15, 0.9, 7);
  logGeo.rotateX(Math.PI / 2);
  const tiers = [
    { x: sx + 3.3, y: 0.55, h: 1.1, w: 1.1, d: 2.6 },
    { x: sx + 4.35, y: 0.32, h: 0.65, w: 1.0, d: 2.4 },
    { x: sx + 2.85, y: 1.0, h: 2.0, w: 0.85, d: 2.2 },
  ];
  for (const tier of tiers) {
    const stackBlock = new THREE.Mesh(new THREE.BoxGeometry(tier.w, tier.h, tier.d), mats.bark);
    stackBlock.position.set(tier.x, baseY + tier.h * 0.5, sz + 0.2);
    stackBlock.castShadow = true;
    stackBlock.receiveShadow = true;
    shedGroup.add(stackBlock);

    boxes.push({
      minX: tier.x - tier.w * 0.5,
      maxX: tier.x + tier.w * 0.5,
      minY: baseY,
      maxY: baseY + tier.h,
      minZ: sz + 0.2 - tier.d * 0.5,
      maxZ: sz + 0.2 + tier.d * 0.5,
      walkableTop: true,
      surface: 'wood',
    });
  }

  scene.add(shedGroup);
}

function buildBackyardProps(
  scene: THREE.Scene,
  mats: GameMaterials,
  boxes: SolidBox[],
  rand: () => number
) {
  // 1. Wooden Picnic Table at (9.5, y, -7.5)
  const px = 9.5;
  const pz = -7.5;
  const py = getTerrainHeight(px, pz);
  const tableTop = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 1.3), mats.porchWood);
  tableTop.position.set(px, py + 0.82, pz);
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  scene.add(tableTop);
  boxes.push({
    minX: px - 1.3,
    maxX: px + 1.3,
    minY: py + 0.68,
    maxY: py + 0.89,
    minZ: pz - 0.65,
    maxZ: pz + 0.65,
    walkableTop: true,
    surface: 'wood',
  });

  // Two picnic benches (great step-up onto tabletop!)
  for (const dz of [-1.05, 1.05]) {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 0.44), mats.porchWood);
    bench.position.set(px, py + 0.45, pz + dz);
    bench.castShadow = true;
    scene.add(bench);
    boxes.push({
      minX: px - 1.25,
      maxX: px + 1.25,
      minY: py,
      maxY: py + 0.5,
      minZ: pz + dz - 0.22,
      maxZ: pz + dz + 0.22,
      walkableTop: true,
      surface: 'wood',
    });
  }
  // Table legs
  for (const dx of [-0.95, 0.95]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 1.9), mats.porchWood);
    leg.position.set(px + dx, py + 0.41, pz);
    leg.castShadow = true;
    scene.add(leg);
  }

  // 2. Stone Birdbath at (-8.5, y, -6.5) with shimmering WebGPU water
  const bx = -8.5;
  const bz = -6.5;
  const by = getTerrainHeight(bx, bz);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 0.85, 10), mats.stone);
  ped.position.set(bx, by + 0.42, bz);
  ped.castShadow = true;
  scene.add(ped);
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.45, 0.22, 14), mats.stone);
  basin.position.set(bx, by + 0.9, bz);
  basin.castShadow = true;
  basin.receiveShadow = true;
  scene.add(basin);
  const waterDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.04, 16), mats.water);
  waterDisc.position.set(bx, by + 1.0, bz);
  scene.add(waterDisc);
  boxes.push({
    minX: bx - 0.72,
    maxX: bx + 0.72,
    minY: by,
    maxY: by + 1.02,
    minZ: bz - 0.72,
    maxZ: bz + 0.72,
    walkableTop: true,
    surface: 'stone',
  });

  // 3. Raised Pumpkin & Vegetable Garden Beds at (-20, y, 5)
  const gx = -21;
  const gz = 4.5;
  const gy = getTerrainHeight(gx, gz);
  const soilMat = new THREE.MeshStandardNodeMaterial({ color: 0x453121, roughness: 0.95 });
  const pumpkinMat = new THREE.MeshStandardNodeMaterial({ color: 0xe36b1e, roughness: 0.55 });
  const stemMat = new THREE.MeshStandardNodeMaterial({ color: 0x3b5922, roughness: 0.85 });

  for (let b = 0; b < 2; b++) {
    const bzOff = gz + b * 3.6;
    const bedY = getTerrainHeight(gx, bzOff);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.38, 2.2), mats.fenceWood);
    frame.position.set(gx, bedY + 0.19, bzOff);
    frame.receiveShadow = true;
    frame.castShadow = true;
    scene.add(frame);

    const soil = new THREE.Mesh(new THREE.BoxGeometry(4.85, 0.34, 1.85), soilMat);
    soil.position.set(gx, bedY + 0.22, bzOff);
    soil.receiveShadow = true;
    scene.add(soil);

    boxes.push({
      minX: gx - 2.6,
      maxX: gx + 2.6,
      minY: bedY,
      maxY: bedY + 0.38,
      minZ: bzOff - 1.1,
      maxZ: bzOff + 1.1,
      walkableTop: true,
      surface: 'wood',
    });

    // Cute autumn pumpkins sitting in the garden beds!
    for (let p = 0; p < 4; p++) {
      const pPosX = gx - 1.7 + p * 1.15 + (rand() - 0.5) * 0.25;
      const pPosZ = bzOff + (rand() - 0.5) * 0.9;
      const pR = 0.22 + rand() * 0.14;
      const pump = new THREE.Mesh(new THREE.SphereGeometry(pR, 10, 8), pumpkinMat);
      pump.scale.set(1.15, 0.78, 1.15);
      pump.position.set(pPosX, bedY + 0.38 + pR * 0.72, pPosZ);
      pump.castShadow = true;
      scene.add(pump);

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.14, 5), stemMat);
      stem.position.set(pPosX, bedY + 0.38 + pR * 1.45, pPosZ);
      scene.add(stem);
    }
  }

  // 4. Flagstone Stepping-Stone Path from Porch Steps to Home Oak!
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const sx = THREE.MathUtils.lerp(0, 2.2, t) + Math.sin(t * Math.PI) * 0.9;
    const sz = THREE.MathUtils.lerp(-13.2, 3.8, t);
    const sy = getTerrainHeight(sx, sz);
    const stone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45 + (i % 2) * 0.12, 0.52, 0.08, 7),
      mats.stone
    );
    stone.position.set(sx, sy + 0.02, sz);
    stone.rotation.y = i * 0.9;
    stone.receiveShadow = true;
    scene.add(stone);
  }

  // 5. Cozy Backyard Wooden Stumps (fun hop-stones!)
  const stumpCoords = [
    [-4.2, -3.0, 0.55],
    [13.0, 3.0, 0.62],
    [-11.5, 6.0, 0.5],
    [5.5, 16.0, 0.58],
  ];
  for (const [cx, cz, ch] of stumpCoords) {
    const cy = getTerrainHeight(cx, cz);
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, ch, 10), mats.bark);
    stump.position.set(cx, cy + ch * 0.5, cz);
    stump.castShadow = true;
    stump.receiveShadow = true;
    scene.add(stump);

    boxes.push({
      minX: cx - 0.44,
      maxX: cx + 0.44,
      minY: cy,
      maxY: cy + ch,
      minZ: cz - 0.44,
      maxZ: cz + 0.44,
      walkableTop: true,
      surface: 'wood',
    });
  }
}

function buildSplitRailFence(scene: THREE.Scene, mats: GameMaterials, boxes: SolidBox[]) {
  const half = YARD_HALF_SIZE;
  const step = 4.0;
  const postGeo = new THREE.BoxGeometry(0.22, 1.35, 0.22);
  const railGeoX = new THREE.BoxGeometry(step + 0.1, 0.12, 0.14);
  const railGeoZ = new THREE.BoxGeometry(0.14, 0.12, step + 0.1);

  const fenceGroup = new THREE.Group();

  const addSegment = (x1: number, z1: number, x2: number, z2: number, alongX: boolean) => {
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    const y1 = getTerrainHeight(x1, z1);
    const ym = getTerrainHeight(mx, mz);

    const post = new THREE.Mesh(postGeo, mats.fenceWood);
    post.position.set(x1, y1 + 0.62, z1);
    post.castShadow = true;
    post.receiveShadow = true;
    fenceGroup.add(post);

    // Lower rail + Top walkable squirrel highway rail!
    for (const rh of [0.55, 1.08]) {
      const rail = new THREE.Mesh(alongX ? railGeoX : railGeoZ, mats.fenceWood);
      rail.position.set(mx, ym + rh, mz);
      rail.castShadow = true;
      fenceGroup.add(rail);
    }

    // Walkable top-rail AABB
    boxes.push({
      minX: Math.min(x1, x2) - 0.15,
      maxX: Math.max(x1, x2) + 0.15,
      minY: ym + 0.96,
      maxY: ym + 1.15,
      minZ: Math.min(z1, z2) - 0.15,
      maxZ: Math.max(z1, z2) + 0.15,
      walkableTop: true,
      surface: 'fence',
    });
  };

  for (let v = -half; v < half; v += step) {
    addSegment(v, half, v + step, half, true);
    addSegment(v, -half, v + step, -half, true);
    addSegment(half, v, half, v + step, false);
    addSegment(-half, v, -half, v + step, false);
  }
  scene.add(fenceGroup);
}

function buildDistantForest(
  scene: THREE.Scene,
  mats: GameMaterials,
  canopyTransforms: Array<{ pos: THREE.Vector3; scale: THREE.Vector3; rot: THREE.Euler; color: number }>,
  rand: () => number
) {
  const forestCount = 72;
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.55, 9.5, 7);
  const trunkInst = new THREE.InstancedMesh(trunkGeo, mats.bark, forestCount);
  const dummy = new THREE.Object3D();
  const palettes = [
    0x49662d, 0x6c8032, 0xc97426, 0xba3e24, 0xdca02e, 0x3b5726, 0xa85224,
  ];

  for (let i = 0; i < forestCount; i++) {
    const angle = (i / forestCount) * Math.PI * 2 + (rand() - 0.5) * 0.12;
    const dist = 42 + rand() * 44;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    const y = getTerrainHeight(x, z);
    const scaleH = 0.85 + rand() * 0.75;

    dummy.position.set(x, y + 4.5 * scaleH, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(scaleH, scaleH, scaleH);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    const col = palettes[Math.floor(rand() * palettes.length)];
    for (let k = 0; k < 3; k++) {
      const cs = (2.2 + rand() * 1.9) * scaleH;
      canopyTransforms.push({
        pos: new THREE.Vector3(
          x + (rand() - 0.5) * 2.8,
          y + (8.4 + rand() * 2.8) * scaleH,
          z + (rand() - 0.5) * 2.8
        ),
        scale: new THREE.Vector3(cs, cs * 0.82, cs),
        rot: new THREE.Euler(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI),
        color: col,
      });
    }
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  scene.add(trunkInst);
}

function buildInstancedGrass(scene: THREE.Scene, mats: GameMaterials, rand: () => number) {
  // Crossed 3-blade grass tuft geometry (height ~0.34m — right at eye-level for a squirrel!)
  const tuftGeo = createGrassTuftGeometry();
  const count = 4200;
  const inst = new THREE.InstancedMesh(tuftGeo, mats.grass, count);
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let placed = 0;

  for (let attempt = 0; attempt < count * 2 && placed < count; attempt++) {
    const x = (rand() - 0.5) * (YARD_HALF_SIZE * 2 - 1.5);
    const z = (rand() - 0.5) * (YARD_HALF_SIZE * 2 - 1.5);

    // Keep grass off farmhouse footprint & porch
    if (x > -10.5 && x < 10.5 && z < -14.2) continue;
    // Keep grass off shed & garden beds
    if (x < -17.5 && x > -25.5 && z < -12.5 && z > -19.5) continue;
    if (x < -18 && x > -24 && z > 2.8 && z < 10.2) continue;

    const y = getTerrainHeight(x, z);
    const hScale = 0.65 + rand() * 0.9;
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(0.85 + rand() * 0.5, hScale, 0.85 + rand() * 0.5);
    dummy.updateMatrix();
    inst.setMatrixAt(placed, dummy.matrix);

    // Rich meadow-to-autumn tint variation
    col.setHSL(0.2 + (rand() - 0.5) * 0.07, 0.42 + rand() * 0.16, 0.46 + rand() * 0.18);
    inst.setColorAt(placed, col);
    placed++;
  }

  inst.count = placed;
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

function buildFallenLeaves(
  scene: THREE.Scene,
  mats: GameMaterials,
  leafPiles: LeafPileData[],
  trees: TreeData[],
  rand: () => number
) {
  const leafGeo = createLeafBladeGeometry(0.14);
  const pileLeafBudget = leafPiles.length * 75;
  const scatterBudget = 2200;
  const total = pileLeafBudget + scatterBudget;

  const inst = new THREE.InstancedMesh(leafGeo, mats.fallenLeaf, total);
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const autumnPalette = [
    0xd45b22, 0xe89b2d, 0xc23824, 0xebb93c, 0x9c4820, 0xb86d28, 0xd8742a,
  ];
  let idx = 0;

  // Dense cozy mounds at each leaf pile
  for (const pile of leafPiles) {
    for (let k = 0; k < 75 && idx < total; k++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * pile.radius;
      const lx = pile.position.x + Math.cos(a) * r;
      const lz = pile.position.z + Math.sin(a) * r;
      const domeLift = (1 - r / pile.radius) * 0.28 * rand();
      const ly = getTerrainHeight(lx, lz) + 0.03 + domeLift;

      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(
        -Math.PI / 2 + (rand() - 0.5) * 0.7,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.7
      );
      dummy.scale.setScalar(0.85 + rand() * 0.8);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
      col.setHex(autumnPalette[Math.floor(rand() * autumnPalette.length)]);
      inst.setColorAt(idx, col);
      idx++;
    }
  }

  // Scattered fallen leaves clustered softly around trees and across the lawn
  while (idx < total) {
    let lx: number;
    let lz: number;
    if (rand() < 0.68) {
      const t = trees[Math.floor(rand() * trees.length)];
      const a = rand() * Math.PI * 2;
      const r = t.baseRadius + 0.4 + Math.pow(rand(), 0.7) * 9.5;
      lx = THREE.MathUtils.clamp(t.position.x + Math.cos(a) * r, -31.5, 31.5);
      lz = THREE.MathUtils.clamp(t.position.z + Math.sin(a) * r, -15.0, 31.5);
    } else {
      lx = (rand() - 0.5) * 62;
      lz = -14.5 + rand() * 46;
    }
    const ly = getTerrainHeight(lx, lz) + 0.025;
    dummy.position.set(lx, ly, lz);
    dummy.rotation.set(-Math.PI / 2 + (rand() - 0.5) * 0.22, rand() * Math.PI * 2, 0);
    dummy.scale.setScalar(0.75 + rand() * 0.65);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    col.setHex(autumnPalette[Math.floor(rand() * autumnPalette.length)]);
    inst.setColorAt(idx, col);
    idx++;
  }

  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];

  const bladeAngles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
  for (const ang of bladeAngles) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const w = 0.032;
    const h = 0.34;
    const ox = ca * 0.03;
    const oz = sa * 0.03;
    const tx = -sa * w;
    const tz = ca * w;
    const leanX = ca * 0.06;
    const leanZ = sa * 0.06;

    // Tapered blade quad + pointed tip triangle (2 segments)
    const p0 = [ox - tx, 0, oz - tz];
    const p1 = [ox + tx, 0, oz + tz];
    const p2 = [ox - tx * 0.45 + leanX * 0.4, h * 0.55, oz - tz * 0.45 + leanZ * 0.4];
    const p3 = [ox + tx * 0.45 + leanX * 0.4, h * 0.55, oz + tz * 0.45 + leanZ * 0.4];
    const p4 = [ox + leanX, h, oz + leanZ];

    const pushTri = (a: number[], b: number[], c: number[], ua: number, ub: number, uc: number) => {
      positions.push(...a, ...b, ...c);
      uvs.push(0.5, ua, 0.5, ub, 0.5, uc);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    };
    pushTri(p0, p1, p2, 0, 0, 0.55);
    pushTri(p1, p3, p2, 0, 0.55, 0.55);
    pushTri(p2, p3, p4, 0.55, 0.55, 1.0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.computeVertexNormals();
  return geo;
}

function createLeafBladeGeometry(size: number): THREE.BufferGeometry {
  // Charming maple/oak diamond-lobed leaf silhouette
  const s = size;
  const positions = new Float32Array([
    0, 0, -s * 0.9,
    s * 0.65, 0.012, -s * 0.1,
    0, 0.015, s * 1.0,
    0, 0, -s * 0.9,
    0, 0.015, s * 1.0,
    -s * 0.65, 0.012, -s * 0.1,
  ]);
  const uvs = new Float32Array([
    0.5, 0,
    1, 0.45,
    0.5, 1,
    0.5, 0,
    0.5, 1,
    0, 0.45,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}
