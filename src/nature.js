import * as THREE from 'three';
import { MeshBatch, mulberry32 } from './util.js';
import { C, MAP, P, LAYOUT, TREES, BUSHES, isInRiver } from './config.js';
import { addCircleCollider } from './collision.js';
import { paintMaterial } from './paint.js';

/* ------------------------------------------------------------------ *
 * 树、灌木、花草、蘑菇、石头、倒木、云、蝴蝶
 * 树冠是独立的 Group，会轻轻摇摆
 * ------------------------------------------------------------------ */

const LEAF_SETS = C.leaves.map((arr) => arr.map((h) => parseInt(h.slice(1), 16)));

const DETAIL_LOW = /[?&]detail=low/.test(typeof location !== 'undefined' ? location.search : '')
  || (typeof window !== 'undefined' && window.__SUTADYU_CONFIG__ && window.__SUTADYU_CONFIG__.lowQuality === true);

function buildTreeCanopy(palette, seed) {
  const b = new MeshBatch();
  const r = mulberry32(seed);
  /* 树冠 = 几团揉皱的球叠在一起。
     ★不再是方块：方块树冠是「体素」，球团才有吉卜力那种蓬松的叶量。
     每团按高度取色（下暗上亮），再把最上面两团收小一点，轮廓就是一朵云。 */
  /* 树冠：外圈一圈大团定轮廓，里面塞几团更暗的作体积，
     顶上再挑几团受光的亮叶。"内暗外亮"是吉卜力树冠最好认的一条。 */
  const clumps = [
    [0, 1.20, 0, 1.12, 1],
    [-0.86, 0.80, 0.10, 0.80, 1],
    [0.88, 0.78, -0.12, 0.82, 1],
    [0.02, 0.74, 0.88, 0.86, 1],
    [-0.04, 0.84, -0.88, 0.82, 1],
    [-0.30, 1.55, -0.16, 0.78, 2],
    [0.42, 1.50, 0.22, 0.74, 2],
    [-0.62, 1.16, 0.52, 0.62, 0],
    [0.58, 1.10, -0.54, 0.60, 0],
    [-0.10, 2.02, 0.06, 0.52, 3],
  ];
  const useClumps = DETAIL_LOW ? clumps.slice(0, 7) : clumps;
  for (const [cx, cy, cz, rad, tone] of useClumps) {
    // tone: 0=内暗 1=轮廓 2=中间 3=顶亮
    const color = palette[Math.min(palette.length - 1, tone)];
    b.addEllipsoid(cx, cy * 1.02, cz, rad * 1.04, rad * 0.92, rad, color, {
      seg: 12, rings: 9, lump: 0.30, seed: 1 + Math.floor(r() * 7),
    });
  }
  // 外形上的碎叶：让剪影有缺口，不像一个规整的球
  /* 外形上的碎叶：让剪影有缺口。低细节档直接不给这张表。 */
  const extraLeaves = DETAIL_LOW ? [] : [
    [-1.16, 1.42, 0.22, 0.34], [1.10, 1.30, -0.30, 0.32], [0.30, 1.84, 0.92, 0.30],
    [-0.42, 1.10, 1.18, 0.28], [0.86, 0.52, 0.72, 0.26],
  ];
  for (const [ax, ay, az, ar] of extraLeaves) {
    b.addEllipsoid(ax, ay, az, ar, ar * 0.8, ar, palette[3], {
      seg: 8, rings: 6, lump: 0.45, seed: 9 + Math.floor(r() * 5),
    });
  }
  // 叶子的小团：只做轮廓，不占体积
  for (let i = 0; i < 5; i++) {
    const a = r() * Math.PI * 2;
    const d = 0.85 + r() * 0.35;
    b.addEllipsoid(Math.cos(a) * d, 1.15 + r() * 0.9, Math.sin(a) * d, 0.3, 0.26, 0.3,
      palette[2 + (i % 2)], { seg: 8, rings: 6, lump: 0.4, seed: 2 + i });
  }
  return b.buildGeometry();
}

function addTree(trunkBatch, parent, x, z, scale, rng, withFruit) {
  const r = withFruit ? 0x8a6440 : 0x7b5a3f;
  /* 树干改成圆台 + 两根分叉：方块树的「柱子」感全在这里。
     底部再加一圈浅浅的根瘤（压扁的球），树才像是长在土里。 */
  trunkBatch.addCylinder(x, 0, z, 0.34 * scale, 0.2 * scale, 2.15 * scale, r, { sides: 9 });
  trunkBatch.addEllipsoid(x, 0.1 * scale, z, 0.42 * scale, 0.18 * scale, 0.42 * scale, 0x6b4f39,
    { seg: 9, rings: 5, lump: 0.3, seed: 3 });
  trunkBatch.addCylinder(x - 0.18 * scale, 1.5 * scale, z + 0.02 * scale, 0.11 * scale, 0.06 * scale,
    0.85 * scale, 0x6f5139, { sides: 7, rotY: 0.4 });
  trunkBatch.addCylinder(x + 0.16 * scale, 1.3 * scale, z - 0.05 * scale, 0.1 * scale, 0.05 * scale,
    0.75 * scale, 0x6f5139, { sides: 7, rotY: -0.5 });

  const variant = Math.abs(Math.floor(x * 13 + z * 7)) % 4;
  const palette = LEAF_SETS[variant];
  const g = new THREE.Group();
  const geo = buildTreeCanopy(palette, Math.abs(Math.floor(x * 31 + z * 17)) + 7);
  const mesh = new THREE.Mesh(geo, NATURE_MATERIAL);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  if (withFruit) {
    const fruitBatch = new MeshBatch();
    for (const [fx, fy, fz] of [[-0.8, 0.55, 0.9], [0.75, 0.7, 0.85], [-0.95, 0.8, -0.45], [0.45, 1.45, 0.82], [0.1, 0.4, -1]]) {
      fruitBatch.addBox(fx * scale, fy * scale, fz * scale, 0.24 * scale, 0.26 * scale, 0.24 * scale, 0xe8a04f);
    }
    const fruitMesh = fruitBatch.build(NATURE_MATERIAL);
    fruitMesh.castShadow = true;
    g.add(fruitMesh);
  }
  g.position.set(x, 2 * scale, z);
  g.scale.set(
    [0.86, 1.08, 0.94, 1.14][variant] * scale,
    [1.22, 0.9, 1.1, 0.82][variant] * scale,
    [0.88, 1.04, 1.12, 0.92][variant] * scale
  );
  g.rotation.y = (variant * Math.PI) / 2;
  parent.add(g);
  addCircleCollider(x, z, 0.55 * scale);
  void rng;
  return g;
}

let NATURE_MATERIAL = null;

export function buildNature(voxelMaterial, keepouts = []) {
  NATURE_MATERIAL = voxelMaterial;
  const rng = mulberry32(13572468);
  const group = new THREE.Group();
  const trunkBatch = new MeshBatch();
  const decorBatch = new MeshBatch();
  const swayers = [];

  const blocked = (x, z, pad = 0.6) =>
    Math.abs(x) > MAP.x2 - 0.4 || Math.abs(z) > MAP.z2 - 0.4 ||
    isInRiver(x, z) || isInRiver(x + pad, z) || isInRiver(x - pad, z) ||
    keepouts.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + pad);

  // ---- 固定的树 ----
  for (const [x, z, s] of TREES) {
    if (blocked(x, z)) continue;
    const g = addTree(trunkBatch, group, x, z, s, rng, rng() < 0.2);
    swayers.push({ group: g, phase: rng() * 6.28, amount: 0.012 + rng() * 0.012 });
  }

  // ---- 东边树林里的随机树 ----
  let placed = 0;
  const wantTrees = Math.round(22 * LAYOUT);
  for (let attempts = 0; attempts < 400 * LAYOUT && placed < wantTrees; attempts++) {
    const x = P(12.2) + rng() * P(8.5);
    const z = P(-16.8) + rng() * P(33.4);
    if (x < P(16.4) && Math.abs(z) < P(4.1)) continue;
    if (Math.abs(x - P(15.2)) < 2.75 && z < P(1.8) && z > P(-10.2)) continue;
    if (Math.abs(x - P(16.3)) < 5.5 && z > P(-14.5) && z < P(1)) continue;
    if (Math.hypot(x - P(16), z - P(5)) < 5) continue;
    if (blocked(x, z)) continue;
    const s = 0.75 + rng() * 0.45;
    const g = addTree(trunkBatch, group, x, z, s, rng, placed % 8 === 0);
    swayers.push({ group: g, phase: rng() * 6.28, amount: 0.012 + rng() * 0.012 });
    placed++;
  }

  /* ---- 外圈防护林 ----
     ★地图是有边的：镜头拉到标准档时，四边会看到草地直接切断成天空色，
       像一块浮在纸上的方蛋糕。沿边界外侧种一圈树，把切口挡住，
       画面读起来就是「被林子围住的一片小镇」——吉卜力正片里最常见的取景。
       这些树在可行走范围之外，不加碰撞体。 */
  {
    const ring = [];   // [x, z, scale]
    const stepX = DETAIL_LOW ? 2.6 : 1.55;
    const stepZ = DETAIL_LOW ? 2.4 : 1.45;
    for (let x = -MAP.x2 - 2.4; x <= MAP.x2 + 2.4; x += stepX) {
      ring.push([x + (rng() - 0.5) * 0.8, -MAP.z2 - 2.2 - rng() * 1.6, 1.15 + rng() * 0.45]);
      ring.push([x + (rng() - 0.5) * 0.8, MAP.z2 + 2.2 + rng() * 1.6, 1.15 + rng() * 0.45]);
    }
    for (let z = -MAP.z2 - 1.2; z <= MAP.z2 + 1.2; z += stepZ) {
      ring.push([-MAP.x2 - 2.4 - rng() * 1.6, z + (rng() - 0.5) * 0.8, 1.12 + rng() * 0.4]);
      ring.push([MAP.x2 + 2.4 + rng() * 1.6, z + (rng() - 0.5) * 0.8, 1.12 + rng() * 0.4]);
    }
    /* 两排：外侧一排更高更密，内侧一排矮一点，剪影才有厚度 */
    for (const [x, z, sc] of ring) {
      const g = addTree(trunkBatch, group, x, z, sc, rng, false);
      swayers.push({ group: g, phase: rng() * 6.28, amount: 0.01 + rng() * 0.01 });
      if (rng() < 0.55) {
        const dx = Math.sign(x) * (0.9 + rng() * 1.2);
        const dz = Math.sign(z) * (0.9 + rng() * 1.2);
        const g2 = addTree(trunkBatch, group, x + dx, z + dz, sc * (0.72 + rng() * 0.25), rng, false);
        swayers.push({ group: g2, phase: rng() * 6.28, amount: 0.008 + rng() * 0.008 });
      }
    }
  }

  // ---- 灌木 ----
  const bushPalette = [0x4f7a52, 0x668c56, 0x4b7660, 0x72935b];
  BUSHES.forEach(([x, z], i) => {
    const s = 0.75 + (i % 3) * 0.18;
    /* 灌木也是球团：三团错开，比一个方块更像"一丛" */
    decorBatch.addEllipsoid(x, 0.42 * s, z, 0.62 * s, 0.44 * s, 0.58 * s, bushPalette[i % 4],
      { seg: 9, rings: 6, lump: 0.34, seed: 4 + i });
    decorBatch.addEllipsoid(x - 0.38 * s, 0.3 * s, z + 0.14 * s, 0.4 * s, 0.3 * s, 0.38 * s, bushPalette[(i + 1) % 4],
      { seg: 8, rings: 5, lump: 0.36, seed: 9 + i });
    decorBatch.addEllipsoid(x + 0.36 * s, 0.32 * s, z - 0.12 * s, 0.38 * s, 0.32 * s, 0.36 * s, bushPalette[(i + 2) % 4],
      { seg: 8, rings: 5, lump: 0.36, seed: 14 + i });
    if (i % 3 === 0) decorBatch.addEllipsoid(x + 0.1, 0.72 * s, z + 0.22, 0.1, 0.1, 0.1, 0xe9b181, { seg: 6, rings: 4 });
    addCircleCollider(x, z, 0.45 * s);
  });

  // ---- 野花与草丛 ----
  const flowerPalette = C.flowers;
  /* ★野花从"均匀撒点"改成"一簇一簇"：吉卜力的草坡上花是成片开的，
     均匀随机会撒成一张胡椒面。这里先挑 40 来个花心，每个花心周围再散 6~14 朵。 */
  const clusters = Math.round((DETAIL_LOW ? 13 : 38) * LAYOUT * LAYOUT);
  for (let c = 0; c < clusters; c++) {
    const cx = P(-20.5) + rng() * P(41);
    const cz = P(-17.5) + rng() * P(35);
    if ((cx > P(6.5) && cx < P(11.5)) || blocked(cx, cz, 0.4)) continue;
    const color = flowerPalette[Math.floor(rng() * flowerPalette.length)];
    const count = 6 + Math.floor(rng() * 9);
    const spread = 0.7 + rng() * 1.4;
    for (let k = 0; k < count; k++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * spread;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (blocked(x, z, 0.35)) continue;
      const s = 0.55 + rng() * 0.6;
      decorBatch.addCylinder(x, 0.02, z, 0.02, 0.016, 0.26 * s, 0x547c4c, { sides: 5 });
      const col = rng() < 0.75 ? color : flowerPalette[Math.floor(rng() * flowerPalette.length)];
      for (let q = 0; q < 4; q++) {
        const pa = (q / 4) * Math.PI * 2 + s;
        decorBatch.addEllipsoid(x + Math.cos(pa) * 0.07 * s, 0.29 * s, z + Math.sin(pa) * 0.07 * s,
          0.055 * s, 0.03 * s, 0.055 * s, col, { seg: 6, rings: 4 });
      }
      decorBatch.addEllipsoid(x, 0.295 * s, z, 0.032 * s, 0.026 * s, 0.032 * s, 0xf6e3b4, { seg: 6, rings: 4 });
    }
    // 花心周围配几丛草，免得花"浮"在草地上
    for (let k = 0; k < 3; k++) {
      const a = rng() * Math.PI * 2;
      const d = spread * (0.5 + rng() * 0.6);
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (blocked(x, z, 0.35)) continue;
      const g = C.grass[Math.floor(rng() * 3)];
      decorBatch.addCylinder(x, 0.02, z, 0.026, 0.005, 0.3 + rng() * 0.2, g, { sides: 4 });
    }
  }

  // ---- 石头（东边）----
  for (let i = 0; i < Math.round(18 * LAYOUT); i++) {
    const x = P(12.3) + rng() * P(8);
    const z = P(-16) + rng() * P(32);
    if (Math.abs(z) < P(1.8) || blocked(x, z, 0.3)) continue;
    const s = 0.35 + rng() * 0.45;
    /* 石头：压扁的揉皱球，一半埋进地里 */
    decorBatch.addEllipsoid(x, 0.16 + rng() * 0.06, z, s * 0.86, s * 0.62, s * 0.8,
      [0x8d8b79, 0xa09b84, 0x7d8172][i % 3], { seg: 9, rings: 6, lump: 0.42, seed: 20 + i, rotY: rng() * 3 });
  }

  // ---- 蘑菇 ----
  for (let i = 0; i < Math.round(30 * LAYOUT); i++) {
    const x = P(12.4) + P((i * 3.73) % 8.1);
    const z = P(-16) + P((i * 7.17) % 32);
    if (Math.abs(z) < P(1.8) || blocked(x, z, 0.3)) continue;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const mx = x + Math.cos(a) * 0.18;
      const mz = z + Math.sin(a) * 0.18;
      decorBatch.addCylinder(mx, 0.02, mz, 0.05, 0.045, 0.22, 0xe8dfc4, { sides: 6 });
      decorBatch.addEllipsoid(mx, 0.24, mz, 0.16, 0.11, 0.16, k % 2 ? 0x9c5a56 : 0xc06d5e,
        { seg: 8, rings: 5, lump: 0.18, seed: 30 + k });
    }
  }

  // ---- 倒木 ----
  for (const [x, z, rot] of [[P(19), P(9), 0], [P(13), P(-12), 1.57], [P(19), P(-14), 0]]) {
    decorBatch.addCapsule(x, 0.32, z, 0.3, 1.5, 0x6f5139, { axis: 'x', seg: 8, rotY: rot });
    decorBatch.addEllipsoid(x - 0.7, 0.36, z + 0.2, 0.12, 0.1, 0.12, 0x98704a, { seg: 6, rings: 4 });
    decorBatch.addEllipsoid(x + 0.62, 0.3, z - 0.16, 0.1, 0.09, 0.1, 0xb08a5b, { seg: 6, rings: 4 });
    addCircleCollider(x, z, 1.0);
  }

  // ---- 野餐草地（桥东）----
  const pikX = P(16.3);
  const pikZ = P(5);
  decorBatch.addBox(pikX, 0.07, pikZ, 3.6, 0.09, 2.6, 0xd98478);
  for (let i = -3; i <= 3; i++) decorBatch.addBox(pikX + i * 0.5, 0.125, pikZ, 0.1, 0.025, 2.55, 0xf4dfb4);
  for (let i = -2; i <= 2; i++) decorBatch.addBox(pikX, 0.13, pikZ + i * 0.5, 3.55, 0.025, 0.09, 0xf4dfb4);
  decorBatch.addBox(pikX - 1.35, 0.18, pikZ - 1, 0.75, 0.24, 0.75, 0x8ea2b7);
  decorBatch.addBox(pikX + 1.25, 0.18, pikZ - 1, 0.75, 0.24, 0.75, 0xd6b068);
  for (const [x, z] of [[pikX - 0.75, pikZ - 0.35], [pikX + 0.25, pikZ + 0.65]]) {
    decorBatch.addBox(x, 0.17, z, 0.58, 0.08, 0.52, 0xf3ead2);
    decorBatch.addBox(x, 0.225, z, 0.36, 0.035, 0.3, 0xd9e0d2);
  }
  decorBatch.addBox(pikX - 0.75, 0.35, pikZ - 0.35, 0.58, 0.22, 0.26, 0xdfa45d);
  for (let i = -1; i <= 1; i++) decorBatch.addBox(pikX - 0.75 + i * 0.17, 0.47, pikZ - 0.35, 0.05, 0.04, 0.22, 0xf3cf83);
  for (const [x, z] of [[pikX + 0.15, pikZ + 0.6], [pikX + 0.4, pikZ + 0.48], [pikX - 0.05, pikZ + 0.72]]) {
    decorBatch.addBox(x, 0.34, z, 0.24, 0.26, 0.24, 0xc85f4e);
    decorBatch.addBox(x, 0.5, z, 0.06, 0.1, 0.06, 0x64804e);
  }

  // ---- 桥头石阶 ----
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const x = P(15.2) - t;
    const y = 0.9 + t * 2.5;
    decorBatch.addBox(x, 0.095, y, 0.58 + (i % 2) * 0.12, 0.07, 0.42, i % 2 ? 0xc4b28e : 0xd5c29b);
  }

  const trunkMesh = trunkBatch.build(voxelMaterial);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  group.add(trunkMesh);

  const decorMesh = decorBatch.build(voxelMaterial);
  decorMesh.castShadow = true;
  decorMesh.receiveShadow = true;
  group.add(decorMesh);

  // ---- 蝴蝶 ----
  const butterflies = [];
  const butterflySpecs = [[-5.3, 1.2, 0xf1c863], [1.4, 1.1, 0xd894b3], [-12.7, 7.2, 0xf3dd8a], [18.4, 5.2, 0xb6a2dc], [-8.2, 12.2, 0xedaa65]];
  for (const [x, z, color] of butterflySpecs) {
    const g = new THREE.Group();
    const wingMat = paintMaterial({ vertexColors: false, color, side: THREE.DoubleSide });
    const left = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.24), wingMat);
    const right = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.24), wingMat);
    left.position.x = -0.1;
    right.position.x = 0.1;
    g.add(left, right);
    g.position.set(x, 1, z);
    group.add(g);
    butterflies.push({ group: g, left, right, x, z, phase: rng() * 6.28, speed: 0.65 + rng() * 0.4 });
  }

  return {
    group,
    update(time) {
      for (const s of swayers) {
        s.group.rotation.z = Math.sin(time * 0.8 + s.phase) * s.amount;
        s.group.rotation.x = Math.cos(time * 0.63 + s.phase) * s.amount * 0.7;
      }
      for (const b of butterflies) {
        const n = time * b.speed + b.phase;
        b.group.position.set(b.x + Math.cos(n) * 0.65, 0.85 + Math.sin(n * 2.1) * 0.22, b.z + Math.sin(n) * 0.55);
        b.group.rotation.y = -n;
        b.left.rotation.z = Math.sin(time * 13 + b.phase) * 0.75;
        b.right.rotation.z = -Math.sin(time * 13 + b.phase) * 0.75;
      }
    },
  };
}
