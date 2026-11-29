import * as THREE from 'three';
import { MeshBatch, mulberry32, hash2, lerp, clamp, smoothstep } from './util.js';
import { C, MAP, RIVER, PATHS } from './config.js';

/* ------------------------------------------------------------------ *
 * 地面：手绘风草地 + 被踩毛的土路 + 石板广场
 *
 * 原来这里是「一张格子 + 每格随机色块」：远看是数码迷彩，近看是硬边矩形。
 * 绘本里的地表不长这样——色块边界是化开的，路沿是被踩秃又被草啃过的。
 * 因此这里把「逐格取色」换成「按世界坐标采连续噪声」，路和草地画在同一张
 * 顶点色网格上；几何仍是一整块平地，碰撞、可行走区域、地图范围都没动。
 * ------------------------------------------------------------------ */

/* ---------------------------- 连续噪声 ---------------------------- */

/** 平滑值噪声：要在几个世界单位里缓慢渐变，不能逐格 hash（那正是数码斑点） */
function vnoise(x, z, seed = 0) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const s = seed * 17.13;
  const a = hash2(xi + s, zi + s * 0.37);
  const b = hash2(xi + 1 + s, zi + s * 0.37);
  const c = hash2(xi + s, zi + 1 + s * 0.37);
  const d = hash2(xi + 1 + s, zi + 1 + s * 0.37);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/** 三个倍频叠出「大色块 + 中色斑」，权重压得很低，免得又变成噪点 */
function fbm(x, z, seed) {
  return vnoise(x, z, seed) * 0.60
    + vnoise(x * 2.07 + 3.1, z * 2.07 - 1.7, seed + 1) * 0.28
    + vnoise(x * 4.3 - 5.3, z * 4.3 + 2.9, seed + 2) * 0.12;
}

/** 只改明度不改色相（乘法压暗/提亮），用来做"大片受光/背光" */
function scaleHex(c, k) {
  const r = clamp(Math.round(((c >> 16) & 255) * k), 0, 255);
  const g = clamp(Math.round(((c >> 8) & 255) * k), 0, 255);
  const b = clamp(Math.round((c & 255) * k), 0, 255);
  return (r << 16) | (g << 8) | b;
}

/** sRGB 空间混色：色板是按眼睛挑的，混在 sRGB 里最接近「调颜料」 */
function mixHex(a, b, t) {
  const k = clamp(t, 0, 1);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(lerp(ar, br, k)) << 16)
    | (Math.round(lerp(ag, bg, k)) << 8)
    | Math.round(lerp(ab, bb, k));
}

/* ---------------------------- 地表曲面 ---------------------------- */

/**
 * 往 MeshBatch 里铺一张「画好的曲面」。
 * ★为什么不直接用 batch.addSurface 的产物：它写入的法线是 du×dv，
 *   正好和三角形绕序的正面法线相反；而且最后一列/最后一行的差分退化成零，
 *   边上会留一整圈 (0,0,0) 法线（平行光下就是一条黑边）。
 *   这里借它的顶点 / 索引 / 取色，随后按网格邻点把法线重算一遍。
 *   不改 util.js：那是别的 agent 的文件，只在本文件里修自己的网格。
 * @param {boolean} flip 需要的法线朝向：false = 与 u→x、v→z 同向（朝上）
 */
function addPaintedSurface(batch, fn, nu, nv, color, flip = false) {
  const start = batch.vertCount;
  batch.addSurface(fn, nu, nv, color, flip);
  const P = batch.pos;
  const N = batch.nor;
  const stride = nu + 1;
  const at = (iu, iv) => (start + iv * stride + iu) * 3;
  for (let iv = 0; iv <= nv; iv++) {
    for (let iu = 0; iu <= nu; iu++) {
      const i0 = at(Math.max(iu - 1, 0), iv);
      const i1 = at(Math.min(iu + 1, nu), iv);
      const j0 = at(iu, Math.max(iv - 1, 0));
      const j1 = at(iu, Math.min(iv + 1, nv));
      const ax = P[i1] - P[i0], ay = P[i1 + 1] - P[i0 + 1], az = P[i1 + 2] - P[i0 + 2];
      const bx = P[j1] - P[j0], by = P[j1 + 1] - P[j0 + 1], bz = P[j1 + 2] - P[j0 + 2];
      // 正面法线 = dv × du；flip 时绕序反过来，法线也跟着翻
      let nx = by * az - bz * ay;
      let ny = bz * ax - bx * az;
      let nz = bx * ay - by * ax;
      if (flip) { nx = -nx; ny = -ny; nz = -nz; }
      const len = Math.hypot(nx, ny, nz) || 1;
      const o = at(iu, iv);
      N[o] = nx / len;
      N[o + 1] = ny / len;
      N[o + 2] = nz / len;
    }
  }
  return batch;
}

/** 朝镜头的一片草叶。相机是固定的 45° 正交机位，叶片做成「面向镜头」的薄片最省也最像手绘 */
const BLADE_RX = 0.7071, BLADE_RZ = -0.7071;   // 屏幕横向
const BLADE_NX = 0.7071, BLADE_NZ = 0.7071;    // 朝镜头
function addBlade(batch, x, y, z, height, width, lean, hexBase, hexTip) {
  addPaintedSurface(batch, (u, v) => {
    const t = Math.pow(v, 0.92);
    const w = width * (1 - t * 0.9);
    const off = (u - 0.5) * w;
    return [
      x + off * BLADE_RX + BLADE_NX * lean * t * t,
      y + height * t,
      z + off * BLADE_RZ + BLADE_NZ * lean * t * t,
    ];
  }, 1, 3, (u, v) => mixHex(hexBase, hexTip, v), true);
}

/* ------------------------------ 色板 ------------------------------ */

const GRASS_COOL = 0x6d8656;
const GRASS_MID = 0x7e975e;
const GRASS_WARM = 0x9db268;
const GRASS_DRY = 0xc3ca8c;
const GRASS_SHADE = 0x556f47;
const MOSS = 0x7d935c;
const DIRT_WARM = 0xc7a87e;
const DIRT_PALE = 0xd2b98d;
const DIRT_DARK = 0xb08a63;
const STONE_COOL = 0xb6a893;
const STONE_WARM = 0xdacdb6;
const STONE_DARK = 0x9c8f7c;

/** 草地：大色块决定冷暖，中频扰动打散边界，再撒一点干草黄 */
function grassHex(x, z) {
  const broad = fbm(x * 0.043, z * 0.043, 11);
  const mid = fbm(x * 0.115 + 4.3, z * 0.115 - 2.1, 12);
  const tint = vnoise(x * 0.32, z * 0.32, 13);
  let c = mixHex(GRASS_COOL, GRASS_WARM, smoothstep(0.24, 0.74, broad));
  c = mixHex(c, GRASS_MID, 0.40 * (1 - Math.abs(mid - 0.5) * 2));
  c = mixHex(c, GRASS_DRY, 0.24 * clamp((tint - 0.60) / 0.40, 0, 1));
  /* ★大块受光/背光：没有这一层，整片草地都停在同一个明度上，
     远看就是"一块绿"。吉卜力的原野永远有大面积的亮面和压在树下的暗面。 */
  const broadLight = smoothstep(0.22, 0.80, fbm(x * 0.017 + 21.3, z * 0.017 - 9.7, 14));
  c = scaleHex(c, 0.80 + broadLight * 0.34);
  return c;
}

/* ---------------------------- 路径形状 ---------------------------- */

/** 圆角矩形的有符号距离：负数在内部。圆角让路的四个直角先化掉 */
const PATH_RECTS = PATHS.map((p) => ({
  x: p.x, z: p.z, w: p.w, d: p.d,
  r: Math.min(0.55, p.w * 0.3, p.d * 0.3),
  stone: !!p.stone,
}));

/** 某点到路网的「带揉皱的」有符号距离 + 占路比例 */
function pathInfo(x, z) {
  let best = Infinity;
  let stone = false;
  for (const p of PATH_RECTS) {
    const qx = Math.abs(x - p.x) - (p.w / 2 - p.r);
    const qz = Math.abs(z - p.z) - (p.d / 2 - p.r);
    const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0))
      + Math.min(Math.max(qx, qz), 0) - p.r;
    if (d < best) { best = d; stone = p.stone; }
  }
  /* 边沿揉皱：低频让整条路微微拐，高频啃出缺口。
     幅度卡在 0.35 以内——再大就吃掉路面宽度，看起来像路被啃穿了。 */
  const wob = (fbm(x * 0.34 + 7.1, z * 0.34 - 3.6, 7) - 0.5) * 0.62
    + (vnoise(x * 1.15, z * 1.15, 8) - 0.5) * 0.10;
  const d = best + wob;
  return { d, stone, t: 1 - smoothstep(-0.30, 0.55, d) };
}

/** 土路：暖色夯土 + 湿泥/石子斑，最外一圈混进苔绿 */
function dirtHex(x, z, edge) {
  const n = fbm(x * 0.28, z * 0.28, 21);
  const fine = vnoise(x * 0.9, z * 0.9, 22);
  let c = mixHex(DIRT_WARM, DIRT_PALE, n * 0.62);
  c = mixHex(c, DIRT_DARK, 0.26 * clamp((0.5 - fine) * 2, 0, 1));
  c = mixHex(c, MOSS, edge * 0.5);
  return c;
}

/** 广场：大块暖灰石色，不画格子（格子会和逐格色斑一样显数码） */
function stoneHex(x, z) {
  const n = fbm(x * 0.22, z * 0.22, 31);
  const m = vnoise(x * 0.65, z * 0.65, 32);
  let c = mixHex(STONE_COOL, STONE_WARM, 0.32 + n * 0.48);
  c = mixHex(c, STONE_DARK, 0.20 * clamp((0.5 - m) * 2, 0, 1));
  return c;
}

/** 地表取色：草 + 路 + 岸边湿气 */
function groundHex(x, z, info, bankDist) {
  let c = grassHex(x, z);
  if (bankDist < 1.3) c = mixHex(c, GRASS_SHADE, (1 - smoothstep(0, 1.3, bankDist)) * 0.30);
  if (info.t > 0.002) {
    const edge = 1 - smoothstep(0.0, 0.55, Math.abs(info.d));
    const p = info.stone ? stoneHex(x, z) : dirtHex(x, z, edge);
    c = mixHex(c, p, info.t);
  }
  return c;
}

/** 城外田野：更大更暖的色区 + 一道被压扁的割草带，远看才有乡下感 */
function fieldHex(x, z) {
  const n = fbm(x * 0.028, z * 0.028, 61);
  const n2 = fbm(x * 0.011 + 9.4, z * 0.011 - 5.2, 62);
  let c = mixHex(0x82985f, 0xa9b878, smoothstep(0.22, 0.78, n));
  c = mixHex(c, 0x93a86a, n2 * 0.55);
  const band = Math.sin((z + fbm(x * 0.03 + 2.2, z * 0.03, 63) * 12) * 0.34);
  c = mixHex(c, 0x9aab6d, 0.15 * smoothstep(0.0, 0.9, band));
  c = scaleHex(c, 0.82 + smoothstep(0.20, 0.82, fbm(x * 0.013 - 4.2, z * 0.013 + 6.8, 64)) * 0.32);
  return c;
}

/* --------------------------- 河岸摆动线 --------------------------- */

/**
 * 河岸的草地边缘不是直线：按 z 轻轻摆动，让水面和草地互相咬合。
 * 只摆动 ±0.35，水面仍然有 3 个多单位宽（河宽本身没变）。
 */
function bankX(z, side, riverL, riverR) {
  const w = (fbm(z * 0.22 + side * 4.7, 3.1, 51) - 0.5) * 0.64
    + (vnoise(z * 0.9, side * 2.3, 52) - 0.5) * 0.16;
  return (side < 0 ? riverL : riverR) + w;
}

/* ------------------------------------------------------------------ */

export function buildTerrain(voxelMaterial) {
  const rng = mulberry32(987654321);
  const batch = new MeshBatch();

  const W = MAP.x2 - MAP.x1;
  const D = MAP.z2 - MAP.z1;
  /* 岛的「裙边」：地图外再铺一圈低饱和草地，让镜头贴边时看到的是延伸的田野，
     而不是这块板子的切边 + 空背景。
     为什么不做「把视口夹在板子里」：标准档（视高 24）的视口在地面的脚印就有
     56.6 世界单位，比地图短边（47.1）还大——夹取会退化成「锁死中心」，
     整座镇子不能跟手。所以改成把**地面铺得比视口更大**，边界永远在屏幕外。 */
  const APRON = 46;
  const groundW = W + APRON * 2;
  const groundD = D + APRON * 2;
  const baseW = W + 1.5;                 // 基座比地图大一圈：边上才有「立体模型」的土埂
  const baseD = D + 1.8;
  const left = -baseW / 2;
  const right = baseW / 2;
  const riverL = RIVER.centerX - RIVER.halfWidth - 0.02;
  const riverR = RIVER.centerX + RIVER.halfWidth + 0.02;

  /* ---- 外圈田野 + 台地过渡 ----
     台阶落差不能拍小：45° 正交下世界落差 h 在屏幕上只有 h×0.766×37.5 px，
     降 0.16 只等于 4.6 px——肉眼完全看不出「有台地」。这里每级降 0.34，
     并且每级边缘留一圈土色断面，让「这是坡」有明确线索。
     镇内草地 y=0 → 土色裙边 -0.10 → 台地一 -0.44 → 台地二 -0.78 → 田野 -1.10 */
  batch.addBox(0, -1.56, 0, groundW, 0.92, groundD, 0x6c8f66);          // 田野（顶面 -1.10）

  /* ---- 台地一/二与贴镇边的土色裙边 ----
     ★必须给河让路：水面在 y=-0.22，而内圈台地的草面 -0.10、土坡 -0.20 都比它高——
       一整块横跨全图的板子会把河完全盖住。所以每级台地拆成「河西 / 河东 + 两端补实」。 */
  const RIVER_Z = D / 2 + 0.95;   // 与 river.js 的水面长度一致
  const step = (margin, topY, grass, soil) => {
    const w = baseW + margin * 2;
    const d = baseD + margin * 2;
    const layers = [
      { y: topY - 0.10 - 0.5, h: 1.0, x0: -(w + 1.1) / 2, x1: (w + 1.1) / 2, d: d + 1.1, col: soil },
      { y: topY - 0.5, h: 1.0, x0: -w / 2, x1: w / 2, d, col: grass },
    ];
    for (const L of layers) {
      const leftW = riverL - L.x0;
      if (leftW > 0.01) batch.addBox(L.x0 + leftW / 2, L.y, 0, leftW, L.h, L.d, L.col);
      const rightW = L.x1 - riverR;
      if (rightW > 0.01) batch.addBox(riverR + rightW / 2, L.y, 0, rightW, L.h, L.d, L.col);
      const cap = L.d / 2 - RIVER_Z;
      if (cap > 0.01) {
        const cw = riverR - riverL;
        const cx = (riverL + riverR) / 2;
        for (const s of [-1, 1]) {
          batch.addBox(cx, L.y, s * (RIVER_Z + cap / 2), cw, L.h, cap, L.col);
        }
      }
    }
  };
  step(6.5, -0.78, 0x6f9268, 0x7d6247);   // 台地二
  step(3.0, -0.44, 0x749768, 0x866a4d);   // 台地一
  step(0.6, -0.10, 0x78a06c, 0x8c6f50);   // 贴镇边的土色裙边

  /** 站在田野上时脚下的高度：跟着台地走，别让树浮空/陷进土里 */
  const fieldY = (x, z) => {
    const mx = Math.abs(x) - baseW / 2;
    const mz = Math.abs(z) - baseD / 2;
    const m = Math.max(mx, mz);
    if (m <= 0.6) return -0.10;      // 土色裙边
    if (m <= 3.0) return -0.44;      // 台地一
    if (m <= 6.5) return -0.78;      // 台地二
    return -1.10;                    // 田野
  };

  /* ---- 交界处的一圈「树篱 + 杂物」 ----
     ★这是让衔接不突兀的主力手段，不是台阶。45° 下垂直落差被压扁，
       真正读得出层次的是**遮挡**：树冠把草地的直边切成参差。
     ★这些几何并进 terrain 的合并网格，那张网格 castShadow=false，
       所以它们不投阴影，层次全靠遮挡与色差。 */
  const hedgeColors = [0x4f7350, 0x5d8358, 0x6b9159, 0x53805f];
  const hedgeRing = (count) => {
    for (let i = 0; i < count; i++) {
      // 沿「镇边矩形」均匀撒点：按周长参数化，四边都能覆盖
      const t = i / count;
      const per = 2 * (baseW + baseD);
      let d = t * per;
      let x, z;
      if (d < baseW) { x = -baseW / 2 + d; z = -baseD / 2; }
      else if ((d -= baseW) < baseD) { x = baseW / 2; z = -baseD / 2 + d; }
      else if ((d -= baseD) < baseW) { x = baseW / 2 - d; z = baseD / 2; }
      else { d -= baseW; x = -baseW / 2; z = baseD / 2 - d; }
      // 往外挪 0.4~6.5（跨过台地），并沿边线抖动，把直角啃出参差
      const out = 0.4 + rng() * 6.1;
      const jitter = (rng() - 0.5) * 3.4;
      const nx = x === baseW / 2 ? x + out : x === -baseW / 2 ? x - out : x + jitter;
      const nz = z === baseD / 2 ? z + out : z === -baseD / 2 ? z - out : z + jitter;
      const base = fieldY(nx, nz);
      const s = 0.9 + rng() * 0.9;
      const col = hedgeColors[Math.floor(rng() * hedgeColors.length)];
      const tall = rng() < 0.45;
      if (tall) {
        // 两团叠在一起：底下一团宽的、上面一团小的，比单个球更像灌木
        batch.addEllipsoid(
          nx, base + 0.62 * s, nz, 0.95 * s, 0.78 * s, 0.9 * s,
          col, { seg: 7, rings: 5, lump: 0.24, seed: 1.7 + i * 0.13 }
        );
        batch.addEllipsoid(
          nx + (rng() - 0.5) * 0.9 * s, base + 1.28 * s, nz + (rng() - 0.5) * 0.8 * s,
          0.56 * s, 0.46 * s, 0.54 * s,
          mixHex(col, 0x9bb06d, 0.35), { seg: 6, rings: 4, lump: 0.28, seed: 3.1 + i * 0.21 }
        );
      } else {
        batch.addEllipsoid(
          nx, base + 0.34 * s, nz, 0.8 * s, 0.46 * s, 0.76 * s,
          col, { seg: 7, rings: 5, lump: 0.26, seed: 2.3 + i * 0.17 }
        );
      }
    }
  };
  hedgeRing(56);

  /* 外圈的稀疏植被：远看是连片的野地，不是一块刷了绿的板。
     成簇的树丛（现在用圆团而不是方块），允许跨过边线生长，把直角啃出参差。 */
  const OUT = 2.2;   // 允许越界多少：把边线打散
  const outsideMap = (x, z) =>
    x < MAP.x1 - OUT || x > MAP.x2 + OUT || z < MAP.z1 - OUT || z > MAP.z2 + OUT;
  const bushColors = [0x5d8358, 0x6b9159, 0x53805f, 0x749a63];
  for (let i = 0; i < 78; i++) {
    const cx = (rng() - 0.5) * (groundW - 10);
    const cz = (rng() - 0.5) * (groundD - 10);
    if (!outsideMap(cx, cz)) continue;
    const near = Math.max(Math.abs(cx) / (W / 2 + APRON * 0.55), Math.abs(cz) / (D / 2 + APRON * 0.55));
    // 贴着镇子的一圈留一半空地：太密会像围栏、也不给「远看还有乡下」留呼吸
    if (near < 1.05 && rng() < 0.45) continue;
    // 一簇 2~3 团：矮的围着高的，远看是树丛而不是孤零零的球
    const n = 2 + Math.floor(rng() * 2);
    const tall = rng() < 0.6;
    for (let k = 0; k < n; k++) {
      const a = rng() * Math.PI * 2;
      const r = rng() * 2.2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!outsideMap(x, z)) continue;
      const base = fieldY(x, z);
      const s = 0.75 + rng() * 0.7;
      const col = bushColors[Math.floor(rng() * bushColors.length)];
      const isTall = tall && k === 0;
      batch.addEllipsoid(
        x, base + (isTall ? 0.8 : 0.34) * s, z,
        (isTall ? 0.86 : 0.62) * s,
        (isTall ? 0.82 : 0.36) * s,
        (isTall ? 0.78 : 0.58) * s,
        col, { seg: 6, rings: 4, lump: 0.28, seed: 4.1 + i * 0.31 + k * 0.7 }
      );
    }
  }

  // ---- 泥土基座 ----
  batch.addBox(0, -1.22, 0, baseW, 1.15, baseD, C.dirtBase);

  // ---- 东西两块草地（中间给河让位）----
  batch.addBox((left + riverL) / 2, -0.53, 0, riverL - left, 1.05, baseD, C.grassWest);
  batch.addBox((riverR + right) / 2, -0.53, 0, right - riverR, 1.05, baseD, C.grassEast);

  // ---- 河床 ----
  batch.addBox(RIVER.centerX, -0.69, 0, RIVER.halfWidth * 2, 0.18, baseD, C.riverbed);

  // ---- 地图边缘的土埂 ----
  const rimZ = baseD / 2 - 0.15;
  for (let t = left + 0.5; t <= right - 0.5; t += 1) {
    if (t > riverL - 0.2 && t < riverR + 0.2) continue;   // 河面上不铺土埂
    const col = C.edge[Math.floor(rng() * C.edge.length)];
    batch.addBox(t, -0.72, -rimZ, 0.96, 0.55, 0.35, col);
    batch.addBox(t, -0.72, rimZ, 0.96, 0.55, 0.35, col);
  }
  const rimX = baseW / 2 - 0.15;
  for (let t = -baseD / 2 + 0.9; t <= baseD / 2 - 0.9; t += 1) {
    const col = C.edge[Math.floor(rng() * 2)];
    batch.addBox(-rimX, -0.72, t, 0.35, 0.55, 0.96, col);
    batch.addBox(rimX, -0.72, t, 0.35, 0.55, 0.96, col);
  }

  /* ---- 田野的手绘顶面 ----
     只铺一层很薄的顶点色曲面（在田野盒顶上方 0.025），把原来那块死绿的板
     换成大片色区 + 一道压扁的割草带。2.2 单位一格：远处不需要更细。 */
  const fieldNu = Math.max(8, Math.round(groundW / 2.2));
  const fieldNv = Math.max(8, Math.round(groundD / 2.2));
  const fieldPoint = (u, v) => [
    -groundW / 2 + u * groundW,
    -1.075,
    -groundD / 2 + v * groundD,
  ];
  addPaintedSurface(batch, fieldPoint, fieldNu, fieldNv, (u, v) => {
    const p = fieldPoint(u, v);
    return fieldHex(p[0], p[2]);
  });

  /* ---- 镇内草地 + 路：一整张连续的画 ----
     ★一张网格同时画草和路，就没有「路是贴上去的矩形」这回事了：
       路的边沿直接由噪声决定，草可以从缝里长进去。
     ★水面以上的两块必须按河岸摆动线裁开，否则草会盖住河。 */
  const townPoint = (side) => (u, v) => {
    const z = -baseD / 2 + v * baseD;
    const bx = bankX(z, side, riverL, riverR);
    const x = side < 0 ? left + u * (bx - left) : bx + u * (right - bx);
    return [x, 0.014, z];
  };
  const townColor = (side) => (u, v) => {
    const z = -baseD / 2 + v * baseD;
    const bx = bankX(z, side, riverL, riverR);
    const x = side < 0 ? left + u * (bx - left) : bx + u * (right - bx);
    const info = pathInfo(x, z);
    return groundHex(x, z, info, Math.abs(x - bx));
  };
  const westNu = Math.max(10, Math.round((riverL - left) / 1.0));
  const eastNu = Math.max(6, Math.round((right - riverR) / 1.0));
  const townNv = Math.max(12, Math.round(baseD / 1.0));
  addPaintedSurface(batch, townPoint(-1), westNu, townNv, townColor(-1));
  addPaintedSurface(batch, townPoint(1), eastNu, townNv, townColor(1));

  /* ---- 路沿的野草 ----
     路画得再软，边线本身还是"一条线"。真正让它变毛的是探出路面的草叶。
     只在路沿外侧 0.05~0.75 的带上撒，太靠里会挡路、太靠外看不出来。 */
  let tuftCount = 0;
  for (let i = 0; i < 1800 && tuftCount < 130; i++) {
    const x = MAP.x1 + rng() * W;
    const z = MAP.z1 + rng() * D;
    const info = pathInfo(x, z);
    if (info.d < 0.04 || info.d > 0.72) continue;
    if (x > riverL - 0.9 && x < riverR + 0.9) continue;
    const s = 0.32 + rng() * 0.34;
    const blades = 2 + Math.floor(rng() * 2);
    for (let b = 0; b < blades; b++) {
      addBlade(
        batch,
        x + (rng() - 0.5) * 0.22, 0.02, z + (rng() - 0.5) * 0.22,
        0.20 + s * (0.45 + rng() * 0.5), 0.10 + s * 0.1,
        (rng() - 0.5) * 0.18,
        0x5c7846, 0xa7b973
      );
    }
    tuftCount++;
  }

  const mesh = batch.build(voxelMaterial);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

export { MAP };
