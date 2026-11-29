import * as THREE from 'three';
import { mulberry32 } from './util.js';
import { MAP, LAYOUT } from './config.js';

/* ------------------------------------------------------------------ *
 * 空气里的东西：浮尘 + 飞鸟
 *
 * ★为什么要单独一层：小镇已经"满"了，但空气是空的。吉卜力的空镜里永远有
 *   细小的东西在飘——花粉、尘埃、鸟。它们不能太大、不能太密，只要在动，
 *   画面就从"一张图"变成"一个下午"。
 * ------------------------------------------------------------------ */

/** 一张圆形的软点贴图（画在 canvas 上，不引外部素材） */
function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,250,225,0.95)');
  g.addColorStop(0.45, 'rgba(255,248,215,0.45)');
  g.addColorStop(1, 'rgba(255,246,210,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 浮尘：一层点云，缓慢上浮 + 侧移。白天最明显，夜里收掉。
 * @param {number} count 数量
 * @param {number} seed 随机种子（可复现）
 */
export function createMotes(count = 170, seed = 90210) {
  const rng = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const base = [];
  const x0 = MAP.x1 + 2, x1 = MAP.x2 + 2;
  const z0 = MAP.z1 + 2, z1 = MAP.z2 + 2;
  for (let i = 0; i < count; i++) {
    const x = x0 + rng() * (x1 - x0);
    const z = z0 + rng() * (z1 - z0);
    const y = 0.4 + rng() * 3.4;
    base.push({ x, y, z, phase: rng() * 6.28, speed: 0.10 + rng() * 0.22, amp: 0.25 + rng() * 0.5 });
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.075 * (LAYOUT > 1 ? 1.15 : 1),
    map: dotTexture(),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return {
    object: points,
    /** @param {number} daylight 0=夜里 1=大白天 */
    update(time, daylight) {
      const attr = geo.getAttribute('position');
      for (let i = 0; i < count; i++) {
        const b = base[i];
        const n = time * b.speed + b.phase;
        attr.setX(i, b.x + Math.sin(n) * b.amp);
        attr.setY(i, b.y + Math.sin(n * 0.7 + 1.3) * 0.35);
        attr.setZ(i, b.z + Math.cos(n * 0.85) * b.amp);
      }
      attr.needsUpdate = true;
      // 白天最明显；夜里几乎看不见（夜里另有萤火虫）
      mat.opacity = 0.42 * Math.max(0, daylight);
    },
  };
}

/** 鸟：远处几片小剪影，绕着镇子慢慢转，俯视看是两翼在扇 */
export function createBirds(count = 5, seed = 4242) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-0.26, 0);
  shape.quadraticCurveTo(-0.12, 0.10, 0, 0.02);
  shape.quadraticCurveTo(0.12, 0.10, 0.26, 0);
  shape.quadraticCurveTo(0.12, 0.03, 0, -0.03);
  shape.quadraticCurveTo(-0.12, 0.03, -0.26, 0);
  const geo = new THREE.ShapeGeometry(shape);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x3a3a44, transparent: true, opacity: 0.6,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const birds = [];
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.setScalar(0.8 + rng() * 0.5);
    m.rotation.x = -Math.PI / 2;
    group.add(m);
    birds.push({
      mesh: m,
      r: 7 + rng() * 9,
      h: 5.5 + rng() * 2.2,
      cx: (rng() - 0.5) * 10,
      cz: (rng() - 0.5) * 8,
      speed: 0.05 + rng() * 0.05,
      phase: rng() * 6.28,
      flap: 5 + rng() * 3,
    });
  }
  group.frustumCulled = false;

  return {
    object: group,
    update(time, daylight) {
      mat.opacity = 0.12 + 0.5 * Math.max(0, daylight);
      for (const b of birds) {
        const a = time * b.speed + b.phase;
        b.mesh.position.set(
          b.cx + Math.cos(a) * b.r,
          b.h + Math.sin(a * 1.7) * 0.3,
          b.cz + Math.sin(a) * b.r,
        );
        b.mesh.rotation.z = -a + Math.PI / 2;
        const f = 0.68 + Math.abs(Math.sin(time * b.flap + b.phase)) * 0.5;
        b.mesh.scale.set(0.8 * f, 0.8, 0.8);
      }
    },
  };
}
