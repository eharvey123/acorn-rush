import * as THREE from 'three/webgpu';
import {
  color,
  cos,
  dot,
  float,
  instanceColor,
  instanceIndex,
  max,
  mix,
  normalView,
  normalWorld,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  triNoise3D,
  uv,
  vec3,
} from 'three/tsl';

export interface GameMaterials {
  terrain: THREE.MeshStandardNodeMaterial;
  grass: THREE.MeshStandardNodeMaterial;
  canopyLeaf: THREE.MeshStandardNodeMaterial;
  fallenLeaf: THREE.MeshStandardNodeMaterial;
  bark: THREE.MeshStandardNodeMaterial;
  birchBark: THREE.MeshStandardNodeMaterial;
  nestTwig: THREE.MeshStandardNodeMaterial;
  houseSiding: THREE.MeshStandardNodeMaterial;
  houseRoof: THREE.MeshStandardNodeMaterial;
  porchWood: THREE.MeshStandardNodeMaterial;
  fenceWood: THREE.MeshStandardNodeMaterial;
  stone: THREE.MeshStandardNodeMaterial;
  shedWood: THREE.MeshStandardNodeMaterial;
  windowGlow: THREE.MeshBasicNodeMaterial;
  water: THREE.MeshStandardNodeMaterial;
  sky: THREE.MeshBasicNodeMaterial;
  acornBody: THREE.MeshStandardNodeMaterial;
  acornCap: THREE.MeshStandardNodeMaterial;
  hazelnutBody: THREE.MeshStandardNodeMaterial;
  walnutBody: THREE.MeshStandardNodeMaterial;
  goldenNut: THREE.MeshStandardNodeMaterial;
  beaconRing: THREE.MeshBasicNodeMaterial;
}

/**
 * Creates all WebGPU TSL node materials (compiled natively to WGSL on WebGPU,
 * with automatic GLSL fallback when running on WebGL2).
 */
export function createGameMaterials(): GameMaterials {
  // 1. Dappled rural autumn backyard terrain (procedural multi-scale noise)
  const terrain = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.0,
  });
  {
    const worldXZ = vec3(positionWorld.x.mul(0.055), float(0.0), positionWorld.z.mul(0.055));
    const nLarge = triNoise3D(worldXZ, 0.0, 0.0);
    const nFine = triNoise3D(positionWorld.mul(0.35), 0.0, 0.0);

    const meadowGreen = color(0x638c3c);
    const sunlitOlive = color(0x8fa344);
    const autumnOchre = color(0xa68342);
    const richLoam = color(0x735b3f);

    const baseMix = mix(meadowGreen, sunlitOlive, smoothstep(0.18, 0.72, nLarge));
    const patched = mix(baseMix, autumnOchre, smoothstep(0.55, 0.88, nFine).mul(0.45));
    // Subtle slope dirt tint
    const slopeDirt = smoothstep(0.88, 0.72, normalWorld.y);
    terrain.colorNode = mix(patched, richLoam, slopeDirt.mul(0.55));
  }

  // 2. GPU Wind-Swaying Grass Blades (InstancedMesh + TSL vertex wind displacement)
  const grass = new THREE.MeshStandardNodeMaterial({
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  {
    const heightFactor = uv().y.clamp(0.0, 1.0);
    const phase = float(instanceIndex).mul(0.713).add(positionLocal.x.mul(2.0));
    const gust = sin(time.mul(2.1).add(phase)).mul(0.11).add(
      cos(time.mul(3.4).add(phase.mul(1.7))).mul(0.045)
    );
    const sway = gust.mul(heightFactor.mul(heightFactor));
    grass.positionNode = positionLocal.add(vec3(sway, sway.abs().mul(-0.18), sway.mul(0.65)));

    const rootCol = color(0x304a1e);
    const tipCol = color(0xb6c656);
    grass.colorNode = instanceColor.mul(mix(rootCol, tipCol, heightFactor));
  }

  // 3. GPU Wind-Rustling Autumn Tree Canopy Foliage (InstancedMesh)
  const canopyLeaf = new THREE.MeshStandardNodeMaterial({
    roughness: 0.78,
    metalness: 0.0,
  });
  {
    const phase = float(instanceIndex).mul(1.13).add(positionLocal.x.mul(1.4)).add(positionLocal.z.mul(1.2));
    const flutterX = sin(time.mul(1.75).add(phase)).mul(0.085);
    const flutterY = cos(time.mul(2.25).add(phase.mul(1.3))).mul(0.055);
    const flutterZ = sin(time.mul(1.45).add(phase.mul(0.8))).mul(0.07);
    canopyLeaf.positionNode = positionLocal.add(vec3(flutterX, flutterY, flutterZ));

    // Warm backlit autumn canopy translucency so sunlit & shadowed leaves glow vividly
    const topLight = smoothstep(-0.35, 0.85, normalWorld.y);
    canopyLeaf.colorNode = instanceColor.mul(mix(float(0.84), float(1.24), topLight));
    canopyLeaf.emissiveNode = instanceColor.mul(0.14);
  }

  // 4. Fallen Autumn Leaves on the Yard Floor (InstancedMesh)
  const fallenLeaf = new THREE.MeshStandardNodeMaterial({
    roughness: 0.76,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  {
    const phase = float(instanceIndex).mul(0.53);
    const gentleLift = max(float(0.0), sin(time.mul(1.6).add(phase)).sub(0.65)).mul(0.04);
    fallenLeaf.positionNode = positionLocal.add(vec3(gentleLift.mul(0.5), gentleLift, float(0.0)));
    fallenLeaf.colorNode = instanceColor;
  }

  // 5. Procedural Ridged Tree Bark (TSL)
  const bark = new THREE.MeshStandardNodeMaterial({
    roughness: 0.94,
    metalness: 0.0,
  });
  {
    const ridgeCoord = vec3(
      positionWorld.x.mul(5.0),
      positionWorld.y.mul(1.1),
      positionWorld.z.mul(5.0)
    );
    const ridge = triNoise3D(ridgeCoord, 0.0, 0.0);
    const mossBand = smoothstep(1.8, 0.25, positionWorld.y).mul(0.32);
    const darkBark = color(0x5b4231);
    const lightBark = color(0x8c6a50);
    const mossColor = color(0x5e783a);
    const barkTone = mix(darkBark, lightBark, smoothstep(0.2, 0.8, ridge));
    bark.colorNode = mix(barkTone, mossColor, mossBand);
    bark.emissiveNode = color(0x1f1610);
  }

  // 6. Silver Birch Bark (for variety tree)
  const birchBark = new THREE.MeshStandardNodeMaterial({
    roughness: 0.88,
    metalness: 0.0,
  });
  {
    const bands = triNoise3D(
      vec3(positionWorld.x.mul(2.5), positionWorld.y.mul(9.5), positionWorld.z.mul(2.5)),
      0.0,
      0.0
    );
    const cream = color(0xdcd4c6);
    const streak = color(0x3a322c);
    birchBark.colorNode = mix(cream, streak, smoothstep(0.68, 0.86, bands));
  }

  // 7. Woven Twig Nest Material
  const nestTwig = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.0,
  });
  {
    const weave = triNoise3D(positionWorld.mul(8.5), 0.0, 0.0);
    nestTwig.colorNode = mix(color(0x523922), color(0x88643c), weave);
  }

  // 8. Farmhouse Clapboard Siding (horizontal plank striping via positionWorld.y)
  const houseSiding = new THREE.MeshStandardNodeMaterial({
    roughness: 0.82,
    metalness: 0.0,
  });
  {
    const plankWave = sin(positionWorld.y.mul(26.0)).mul(0.5).add(0.5);
    houseSiding.colorNode = mix(color(0xded3be), color(0xf2ead9), smoothstep(0.15, 0.7, plankWave));
  }

  // 9. Farmhouse & Shed Shingled Roof
  const houseRoof = new THREE.MeshStandardNodeMaterial({
    roughness: 0.85,
    metalness: 0.05,
  });
  {
    const shingle = triNoise3D(positionWorld.mul(3.2), 0.0, 0.0);
    houseRoof.colorNode = mix(color(0x523934), color(0x754b40), shingle);
  }

  // 10. Porch Decking Wood
  const porchWood = new THREE.MeshStandardNodeMaterial({
    roughness: 0.84,
    metalness: 0.0,
  });
  {
    const grain = triNoise3D(
      vec3(positionWorld.x.mul(1.8), positionWorld.y.mul(4.0), positionWorld.z.mul(8.0)),
      0.0,
      0.0
    );
    porchWood.colorNode = mix(color(0x7d5738), color(0x9f734c), grain);
  }

  // 11. Rustic Split-Rail Fence Wood
  const fenceWood = new THREE.MeshStandardNodeMaterial({
    roughness: 0.9,
    metalness: 0.0,
  });
  {
    const grain = triNoise3D(positionWorld.mul(3.6), 0.0, 0.0);
    fenceWood.colorNode = mix(color(0x6d5642), color(0x8e7459), grain);
  }

  // 12. Rural Chimney & Birdbath Stone
  const stone = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.02,
  });
  {
    const speckle = triNoise3D(positionWorld.mul(4.2), 0.0, 0.0);
    stone.colorNode = mix(color(0x6e6a63), color(0x9a9488), speckle);
  }

  // 13. Barn-Red Garden Shed Wood
  const shedWood = new THREE.MeshStandardNodeMaterial({
    roughness: 0.84,
    metalness: 0.0,
  });
  {
    const grain = triNoise3D(
      vec3(positionWorld.x.mul(7.0), positionWorld.y.mul(1.5), positionWorld.z.mul(7.0)),
      0.0,
      0.0
    );
    shedWood.colorNode = mix(color(0x7c2d23), color(0xa13f30), grain);
  }

  // 14. Cozy Warm Farmhouse Windows
  const windowGlow = new THREE.MeshBasicNodeMaterial({});
  windowGlow.colorNode = color(0xffdf99);

  // 15. Shimmering Birdbath Water (TSL Animated Ripples)
  const water = new THREE.MeshStandardNodeMaterial({
    roughness: 0.14,
    metalness: 0.15,
    transparent: true,
    opacity: 0.88,
  });
  {
    const ripple = sin(positionLocal.x.mul(18.0).add(time.mul(3.2)))
      .mul(cos(positionLocal.z.mul(18.0).sub(time.mul(2.6))))
      .mul(0.5)
      .add(0.5);
    water.colorNode = mix(color(0x4b87a8), color(0x9cd2e6), ripple);
  }

  // 16. Sunlit Golden-Hour Autumn Sky Dome (fog disabled so crisp blue sky + sun halo shine!)
  const sky = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  {
    const dir = positionLocal.normalize();
    const elev = dir.y.clamp(0.0, 1.0);
    const horizonCol = color(0xfce0b2);
    const midSkyCol = color(0x7db9e8);
    const zenithCol = color(0x2d6bb3);
    const skyBase = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.24, elev));
    const skyGrad = mix(skyBase, zenithCol, smoothstep(0.18, 0.78, elev));

    // Sun direction matching main DirectionalLight
    const sunDir = vec3(0.52, 0.56, 0.64).normalize();
    const sunAlign = max(float(0.0), dot(dir, sunDir));
    const sunHalo = pow(sunAlign, 12.0).mul(0.6);
    const sunCore = smoothstep(0.996, 0.999, sunAlign).mul(1.8);
    const sunTint = color(0xfff3c9);

    sky.colorNode = skyGrad.add(sunTint.mul(sunHalo.add(sunCore)));
  }

  // 17. Collectible Nut Materials with subtle TSL Fresnel Rim Glint so they pop in grass & leaves!
  const makeNutMaterial = (
    baseHex: number,
    rimHex: number,
    roughness: number,
    metalness: number,
    glintStrength: number
  ): THREE.MeshStandardNodeMaterial => {
    const mat = new THREE.MeshStandardNodeMaterial({ roughness, metalness });
    const ndotv = max(float(0.0), dot(normalView.normalize(), positionViewDirection.normalize()));
    const fresnel = pow(float(1.0).sub(ndotv), 2.6);
    const pulse = sin(time.mul(3.6).add(positionWorld.x.mul(1.3)).add(positionWorld.z.mul(1.3)))
      .mul(0.3)
      .add(0.7);
    mat.colorNode = color(baseHex);
    mat.emissiveNode = color(rimHex).mul(fresnel.mul(glintStrength).mul(pulse));
    return mat;
  };

  const acornBody = makeNutMaterial(0xb96d2b, 0xffd27d, 0.34, 0.08, 0.75);
  const acornCap = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0.0 });
  acornCap.colorNode = color(0x5b3b20);

  const hazelnutBody = makeNutMaterial(0x8d4822, 0xffb366, 0.3, 0.06, 0.85);
  const walnutBody = makeNutMaterial(0x523925, 0xffe099, 0.52, 0.05, 0.95);

  // Gleaming Golden Acorn
  const goldenNut = new THREE.MeshStandardNodeMaterial({
    roughness: 0.16,
    metalness: 0.85,
  });
  {
    const ndotv = max(float(0.0), dot(normalView.normalize(), positionViewDirection.normalize()));
    const fresnel = pow(float(1.0).sub(ndotv), 1.9);
    const pulse = sin(time.mul(5.5)).mul(0.35).add(0.65);
    goldenNut.colorNode = color(0xffd242);
    goldenNut.emissiveNode = color(0xffb700).mul(float(0.45).add(fresnel.mul(1.35)).mul(pulse));
  }

  // Soft pulsing nest home beacon
  const beaconRing = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  {
    const pulse = sin(time.mul(2.8)).mul(0.22).add(0.55);
    beaconRing.colorNode = color(0xffe07d);
    beaconRing.opacityNode = pulse.mul(float(1.0).sub(uv().y));
  }

  return {
    terrain,
    grass,
    canopyLeaf,
    fallenLeaf,
    bark,
    birchBark,
    nestTwig,
    houseSiding,
    houseRoof,
    porchWood,
    fenceWood,
    stone,
    shedWood,
    windowGlow,
    water,
    sky,
    acornBody,
    acornCap,
    hazelnutBody,
    walnutBody,
    goldenNut,
    beaconRing,
  };
}
