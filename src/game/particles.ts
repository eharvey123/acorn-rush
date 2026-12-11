import * as THREE from 'three/webgpu';

interface BurstParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rotVx: number;
  rotVy: number;
  gravity: number;
  life: number;
  maxLife: number;
  startScale: number;
}

/**
 * Lightweight pooled 3D particle emitter for rustled autumn leaves,
 * golden nut sparkles, nest stash celebrations, and rival startle pops.
 */
export class ParticleSystem {
  private readonly scene: THREE.Scene;
  private readonly active: BurstParticle[] = [];
  private readonly leafGeo: THREE.BufferGeometry;
  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly leafMats: THREE.MeshStandardNodeMaterial[];
  private readonly sparkMat: THREE.MeshBasicNodeMaterial;
  private readonly chatterMat: THREE.MeshBasicNodeMaterial;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.leafGeo = new THREE.PlaneGeometry(0.16, 0.16);
    this.sparkGeo = new THREE.OctahedronGeometry(0.065, 0);

    const leafHexes = [0xd45b22, 0xe8a432, 0xc23824, 0xf2cb49, 0xa84b20];
    this.leafMats = leafHexes.map(
      (hex) =>
        new THREE.MeshStandardNodeMaterial({
          color: hex,
          roughness: 0.78,
          side: THREE.DoubleSide,
        })
    );

    this.sparkMat = new THREE.MeshBasicNodeMaterial({
      color: 0xffe47a,
    });

    this.chatterMat = new THREE.MeshBasicNodeMaterial({
      color: 0xfff5d1,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
  }

  emitLeafRustle(pos: THREE.Vector3, count = 14) {
    for (let i = 0; i < count; i++) {
      const mat = this.leafMats[Math.floor(Math.random() * this.leafMats.length)];
      const mesh = new THREE.Mesh(this.leafGeo, mat);
      const a = Math.random() * Math.PI * 2;
      const spd = 1.2 + Math.random() * 2.6;
      mesh.position.set(
        pos.x + (Math.random() - 0.5) * 0.7,
        pos.y + 0.15 + Math.random() * 0.2,
        pos.z + (Math.random() - 0.5) * 0.7
      );
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const startScale = 0.7 + Math.random() * 0.7;
      mesh.scale.setScalar(startScale);
      this.scene.add(mesh);

      this.active.push({
        mesh,
        vx: Math.cos(a) * spd,
        vy: 1.6 + Math.random() * 2.3,
        vz: Math.sin(a) * spd,
        rotVx: (Math.random() - 0.5) * 9,
        rotVy: (Math.random() - 0.5) * 9,
        gravity: 4.5,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.55,
        startScale,
      });
    }
  }

  emitNutSparkle(pos: THREE.Vector3, golden = false) {
    const count = golden ? 22 : 10;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, this.sparkMat);
      const a = Math.random() * Math.PI * 2;
      const spd = (golden ? 2.4 : 1.3) + Math.random() * 1.8;
      mesh.position.copy(pos);
      const startScale = golden ? 1.45 : 0.85;
      mesh.scale.setScalar(startScale);
      this.scene.add(mesh);

      this.active.push({
        mesh,
        vx: Math.cos(a) * spd,
        vy: 1.4 + Math.random() * (golden ? 3.2 : 1.9),
        vz: Math.sin(a) * spd,
        rotVx: 6,
        rotVy: 8,
        gravity: 5.5,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
        startScale,
      });
    }
  }

  emitChatterRing(pos: THREE.Vector3, forward: THREE.Vector3) {
    const ringGeo = new THREE.RingGeometry(0.14, 0.22, 18);
    const mesh = new THREE.Mesh(ringGeo, this.chatterMat);
    mesh.position.copy(pos).addScaledVector(forward, 0.45);
    mesh.lookAt(pos.clone().addScaledVector(forward, 3));
    this.scene.add(mesh);

    this.active.push({
      mesh,
      vx: forward.x * 6.5,
      vy: forward.y * 6.5,
      vz: forward.z * 6.5,
      rotVx: 0,
      rotVy: 0,
      gravity: 0,
      life: 0,
      maxLife: 0.35,
      startScale: 1.0,
    });
  }

  update(dt: number) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        this.active.splice(i, 1);
        continue;
      }
      const frac = p.life / p.maxLife;
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rotVx * dt;
      p.mesh.rotation.y += p.rotVy * dt;

      if (p.gravity === 0) {
        // Expanding sound ring
        p.mesh.scale.setScalar(p.startScale + frac * 4.5);
      } else {
        p.mesh.scale.setScalar(Math.max(0.01, p.startScale * (1 - frac * frac)));
      }
    }
  }
}
