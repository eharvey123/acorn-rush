import * as THREE from 'three/webgpu';
import type { BranchData, ClimbablePost, LeafPileData, NestData, SolidBox, TreeData } from './types';

export const YARD_HALF_SIZE = 32;

/**
 * Deterministic rolling autumn backyard terrain height.
 * Flattest around the farmhouse footprint (z < -13, |x| < 16) and shed (-22, -16),
 * with gentle organic grassy mounds across the yard and scenic hills outside the fence.
 */
export function getTerrainHeight(x: number, z: number): number {
  const raw =
    Math.sin(x * 0.065 + 0.4) * Math.cos(z * 0.055 - 0.3) * 0.55 +
    Math.sin(x * 0.14 - z * 0.11) * 0.18 +
    Math.cos((x + z) * 0.04) * 0.22;

  // Flatten smoothly around farmhouse + porch area
  const houseDist = Math.hypot((x - 0) / 17, (z + 23) / 13);
  const houseFlatten = THREE.MathUtils.smoothstep(houseDist, 0.72, 1.35);

  // Flatten slightly around shed
  const shedDist = Math.hypot((x + 22) / 7, (z + 16) / 7);
  const shedFlatten = THREE.MathUtils.smoothstep(shedDist, 0.7, 1.35);

  let h = raw * houseFlatten * shedFlatten;

  // Gentle rolling meadow hills beyond the fence perimeter
  const edgeDist = Math.max(Math.abs(x), Math.abs(z)) - (YARD_HALF_SIZE + 2);
  if (edgeDist > 0) {
    const hillFactor = Math.min(1, edgeDist / 38);
    h +=
      hillFactor *
      hillFactor *
      (4.5 + Math.sin(x * 0.05) * 2.4 + Math.cos(z * 0.045 + 1.1) * 2.2);
  }
  return h;
}

export interface WorldCollider {
  trees: TreeData[];
  nests: NestData[];
  playerNest: NestData;
  boxes: SolidBox[];
  leafPiles: LeafPileData[];
  climbablePosts: ClimbablePost[];
}

export interface SupportQueryResult {
  height: number;
  surface: 'grass' | 'leaves' | 'wood' | 'stone' | 'roof' | 'fence' | 'branch';
  branch?: BranchData;
  branchCenterXZ?: THREE.Vector2;
}

/**
 * Computes trunk radius at a given world height y along a tree's tapered trunk.
 */
export function getTrunkRadiusAtY(tree: TreeData, worldY: number): number {
  const t = THREE.MathUtils.clamp((worldY - tree.position.y) / tree.trunkHeight, 0, 1);
  // Subtle root flare near base
  const flare = Math.pow(1 - Math.min(1, t * 5), 2) * 0.16;
  return THREE.MathUtils.lerp(tree.baseRadius, tree.topRadius, t) + flare;
}

/**
 * Closest point on a 3D line segment to a point (XZ or 3D projection for walkable branches).
 */
export function projectOntoBranchXZ(
  x: number,
  z: number,
  branch: BranchData
): { t: number; point: THREE.Vector3; radius: number; distXZ: number } {
  const dx = branch.end.x - branch.start.x;
  const dz = branch.end.z - branch.start.z;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-5) {
    t = ((x - branch.start.x) * dx + (z - branch.start.z) * dz) / lenSq;
  }
  t = THREE.MathUtils.clamp(t, 0, 1);
  const px = branch.start.x + dx * t;
  const py = THREE.MathUtils.lerp(branch.start.y, branch.end.y, t);
  const pz = branch.start.z + dz * t;
  const radius = THREE.MathUtils.lerp(branch.startRadius, branch.endRadius, t);
  const distXZ = Math.hypot(x - px, z - pz);
  return { t, point: new THREE.Vector3(px, py, pz), radius, distXZ };
}

/**
 * Finds the highest walkable support surface at (x, z) that the entity's feet (at currentY)
 * can stand on or step up onto (up to stepHeight above currentY).
 */
export function querySupportSurface(
  world: WorldCollider,
  x: number,
  currentY: number,
  z: number,
  entityRadius: number,
  stepHeight: number
): SupportQueryResult {
  let bestY = getTerrainHeight(x, z);
  let bestSurface: SupportQueryResult['surface'] = 'grass';
  let bestBranch: BranchData | undefined;
  let bestBranchCenterXZ: THREE.Vector2 | undefined;

  // Check if standing in a leaf pile on the ground
  for (const pile of world.leafPiles) {
    const d = Math.hypot(x - pile.position.x, z - pile.position.z);
    if (d < pile.radius) {
      bestSurface = 'leaves';
      break;
    }
  }

  // Check walkable boxes (porch, stairs, fence rails, picnic table, shed roof, woodpile)
  for (const box of world.boxes) {
    if (!box.walkableTop) continue;
    if (
      x >= box.minX - entityRadius * 0.7 &&
      x <= box.maxX + entityRadius * 0.7 &&
      z >= box.minZ - entityRadius * 0.7 &&
      z <= box.maxZ + entityRadius * 0.7
    ) {
      if (box.maxY <= currentY + stepHeight && box.maxY > bestY) {
        bestY = box.maxY;
        bestSurface = box.surface;
        bestBranch = undefined;
      }
    }
  }

  // Check walkable tree branches (generous margin so canopy running feels effortless!)
  for (const tree of world.trees) {
    // Quick radial cull
    if (Math.hypot(x - tree.position.x, z - tree.position.z) > 10.5) continue;
    for (const branch of tree.branches) {
      const proj = projectOntoBranchXZ(x, z, branch);
      const walkableWidth = proj.radius + 0.36;
      if (proj.distXZ <= walkableWidth) {
        const topY = proj.point.y + proj.radius * 0.88;
        if (topY <= currentY + stepHeight + 0.25 && topY > bestY) {
          bestY = topY;
          bestSurface = 'branch';
          bestBranch = branch;
          bestBranchCenterXZ = new THREE.Vector2(proj.point.x, proj.point.z);
        }
      }
    }
  }

  // Check walkable nest bowls (cozy perch at top of each nest!)
  for (const nest of world.nests) {
    const d = Math.hypot(x - nest.position.x, z - nest.position.z);
    if (d <= nest.radius + 0.28) {
      const topY = nest.position.y + 0.08;
      if (topY <= currentY + stepHeight + 0.55 && topY > bestY) {
        bestY = topY;
        bestSurface = 'branch';
        bestBranch = undefined;
      }
    }
  }

  return {
    height: bestY,
    surface: bestSurface,
    branch: bestBranch,
    branchCenterXZ: bestBranchCenterXZ,
  };
}

/**
 * Resolves horizontal collisions against solid boxes, tree trunks, and yard bounds.
 * Returns the resolved (x, z) and whether we bumped into a climbable tree or post.
 */
export function resolveHorizontalCollisions(
  world: WorldCollider,
  pos: THREE.Vector3,
  radius: number,
  entityHeight: number,
  stepHeight: number
): { hitTree: TreeData | null; hitPost: ClimbablePost | null } {
  let hitTree: TreeData | null = null;
  let hitPost: ClimbablePost | null = null;

  // Keep inside yard fence perimeter (with slight allowance to walk along the fence rail!)
  const maxBound = YARD_HALF_SIZE + 0.25;
  pos.x = THREE.MathUtils.clamp(pos.x, -maxBound, maxBound);
  pos.z = THREE.MathUtils.clamp(pos.z, -maxBound, maxBound);

  // Solid boxes (only collide horizontally if we cannot step onto their top)
  for (const box of world.boxes) {
    if (pos.y + entityHeight <= box.minY + 0.02) continue;
    if (box.walkableTop && pos.y + stepHeight >= box.maxY) continue;
    if (!box.walkableTop && pos.y >= box.maxY) continue;

    const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
    const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < radius * radius) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Inside box: push out along nearest edge
        const dLeft = Math.abs(pos.x - box.minX);
        const dRight = Math.abs(box.maxX - pos.x);
        const dFront = Math.abs(pos.z - box.minZ);
        const dBack = Math.abs(box.maxZ - pos.z);
        const m = Math.min(dLeft, dRight, dFront, dBack);
        if (m === dLeft) pos.x = box.minX - radius;
        else if (m === dRight) pos.x = box.maxX + radius;
        else if (m === dFront) pos.z = box.minZ - radius;
        else pos.z = box.maxZ + radius;
      }
    }
  }

  // Tree trunks
  for (const tree of world.trees) {
    if (pos.y < tree.position.y - 0.5 || pos.y > tree.position.y + tree.trunkHeight + 0.2) continue;
    const trunkR = getTrunkRadiusAtY(tree, pos.y);
    const dx = pos.x - tree.position.x;
    const dz = pos.z - tree.position.z;
    const dist = Math.hypot(dx, dz);
    const minDist = trunkR + radius;
    if (dist < minDist) {
      hitTree = tree;
      const nx = dist > 1e-4 ? dx / dist : 1;
      const nz = dist > 1e-4 ? dz / dist : 0;
      pos.x = tree.position.x + nx * minDist;
      pos.z = tree.position.z + nz * minDist;
    } else if (dist < minDist + 0.16) {
      hitTree = tree;
    }
  }

  // Climbable porch posts
  for (const post of world.climbablePosts) {
    if (pos.y < post.minY - 0.2 || pos.y > post.maxY) continue;
    const dx = pos.x - post.x;
    const dz = pos.z - post.z;
    const dist = Math.hypot(dx, dz);
    const minDist = post.radius + radius;
    if (dist < minDist) {
      hitPost = post;
      const nx = dist > 1e-4 ? dx / dist : 1;
      const nz = dist > 1e-4 ? dz / dist : 0;
      pos.x = post.x + nx * minDist;
      pos.z = post.z + nz * minDist;
    } else if (dist < minDist + 0.14) {
      hitPost = post;
    }
  }

  return { hitTree, hitPost };
}
