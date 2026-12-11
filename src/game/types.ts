import * as THREE from 'three/webgpu';

export type NutKind = 'acorn' | 'hazelnut' | 'walnut' | 'golden';

export interface NutSpec {
  kind: NutKind;
  label: string;
  points: number;
  color: string;
  weight: number; // relative spawn weight for normal spawns
}

export const NUT_SPECS: Record<NutKind, NutSpec> = {
  acorn: { kind: 'acorn', label: 'Acorn', points: 1, color: '#b7793f', weight: 62 },
  hazelnut: { kind: 'hazelnut', label: 'Hazelnut', points: 2, color: '#8d5524', weight: 25 },
  walnut: { kind: 'walnut', label: 'Black Walnut', points: 3, color: '#5c422c', weight: 13 },
  golden: { kind: 'golden', label: 'Golden Acorn', points: 5, color: '#f7c948', weight: 0 },
};

export interface BranchData {
  id: string;
  treeId: string;
  start: THREE.Vector3;
  end: THREE.Vector3;
  startRadius: number;
  endRadius: number;
  isNestBranch?: boolean;
}

export interface NestData {
  ownerId: string; // 'player' | rival id
  ownerName: string;
  treeId: string;
  position: THREE.Vector3; // center top surface of nest
  radius: number;
  isPlayer: boolean;
  group: THREE.Group;
  stashedMeshes: THREE.Object3D[];
}

export interface TreeData {
  id: string;
  name: string;
  position: THREE.Vector3; // base on terrain (x, groundY, z)
  trunkHeight: number;
  baseRadius: number;
  topRadius: number;
  branches: BranchData[];
  nest?: NestData;
  foliagePalette: number[];
}

export interface SolidBox {
  id?: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  walkableTop: boolean;
  surface: 'wood' | 'stone' | 'roof' | 'fence';
  climbableSides?: boolean;
}

export interface LeafPileData {
  position: THREE.Vector3;
  radius: number;
  rustleCooldown: number;
}

export interface ClimbablePost {
  x: number;
  z: number;
  minY: number;
  maxY: number;
  radius: number;
}

export interface CompetitorScore {
  id: string;
  name: string;
  color: string;
  isPlayer: boolean;
  stashedPoints: number;
  stashedCount: number;
  carryingCount: number;
  carryingPoints: number;
}

export type PlayerMoveState = 'ground' | 'air' | 'climbing' | 'gliding';

export interface PlayerHudSnapshot {
  moveState: PlayerMoveState;
  stamina: number; // 0..1
  carrying: NutKind[];
  carryingPoints: number;
  maxCarry: number;
  zoomiesTimer: number;
  chatterCooldown: number;
  nearNest: boolean;
  nestDistance: number;
  nestBearingRad: number; // relative to player look yaw (0 = straight ahead)
  nestElevationDelta: number;
  activePrompt: string | null;
}

export interface GameStats {
  collectedByKind: Record<NutKind, number>;
  stashedByKind: Record<NutKind, number>;
  biggestSingleStash: number;
  rivalsSpooked: number;
  treesClimbed: Set<string>;
}
