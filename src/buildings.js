import * as THREE from 'three';
import { C } from './config.js';
import { addRectCollider, addCircleCollider } from './collision.js';

/* ------------------------------------------------------------------ *
 * 建筑与街具
 *
 * ★为什么几乎把所有 addBox 都换掉：体素小镇读起来像 Minecraft，问题不在配色，
 *   在「形」。吉卜力的房子是圆的：屋脊是一条微微下凹的弧、墙面被圆木柱包住、
 *   窗是拱的、木桶是鼓的、喷泉是八角加两重碗。所以这里只用三类几何：
 *     addSkin         自由曲面（屋面、雨棚、山墙、水面影子、桶身）
 *     Ellipsoid 系列  圆润体块（拱窗、花团、球顶、柱头）
 *     addBox          只留给「板」——木板、瓦条、石板、门槛，它们本来就是方的
 *   全部仍然写进同一个 MeshBatch，合并网格与 draw call 不变。
 * ------------------------------------------------------------------ */

const FOUNDATION = 0x97836a;
const TIMBER = C.woodDark;          // 承重木压深一档，远看是一条深色骨架
const TIMBER_LIGHT = C.woodMid;
const IRON = 0x565149;
const STONE = C.stoneBase;
const STONE_LIGHT = 0xd8ccb6;
const STONE_DARK = 0x8b8172;
const SOFFIT = 0x5c4032;            // 檐底：比木头再深，读作「檐下的阴影」
const GLASS_WARM = 0xf2d8a4;
const LEAF_DARK = 0x4f7448;
const LEAF_LIGHT = 0x7a9c5e;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (a, b, t) => {
  const x = clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};

/** 两色插值 + 单色明暗，用来做瓦垄和石块的色差（都是 0xRRGGBB） */
function mixHex(a, b, t) {
  const k = clamp01(t);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (((ar + (br - ar) * k) << 16) | ((ag + (bg - ag) * k) << 8) | (ab + (bb - ab) * k)) & 0xffffff;
}
function shadeHex(hex, k) {
  const r = Math.min(255, Math.max(0, ((hex >> 16) & 255) * k)) | 0;
  const g = Math.min(255, Math.max(0, ((hex >> 8) & 255) * k)) | 0;
  const b = Math.min(255, Math.max(0, (hex & 255) * k)) | 0;
  return (r << 16) | (g << 8) | b;
}
/** 确定性伪随机：同一块石头/瓦片永远同一个深浅，不会随帧闪 */
function hash01(a, b) {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/* ------------------------------------------------------------------ *
 * 自由曲面
 * ★为什么不用 util 的 addSurface：它的三角形绕序与写入的法线方向相反，
 *   正面朝上的屋面拿到的却是朝下的法线，一上屋顶整片发黑（实测）。
 *   这里在同一份顶点缓冲里补一个「绕序与法线一致」的版本：
 *   仍然是合并网格、零额外 draw call，还能逐顶点画瓦垄的深浅。
 * ------------------------------------------------------------------ */
const _skinCol = new THREE.Color();

function addSkin(batch, fn, nu, nv, colorAt, flip = false) {
  const base = batch.vertCount;
  const pts = [];
  for (let iv = 0; iv <= nv; iv++) {
    const row = [];
    for (let iu = 0; iu <= nu; iu++) row.push(fn(iu / nu, iv / nv));
    pts.push(row);
  }
  for (let iv = 0; iv <= nv; iv++) {
    for (let iu = 0; iu <= nu; iu++) {
      const p = pts[iv][iu];
      const du = pts[iv][Math.min(iu + 1, nu)];
      const dv = pts[Math.min(iv + 1, nv)][iu];
      const ax = du[0] - p[0], ay = du[1] - p[1], az = du[2] - p[2];
      const bx = dv[0] - p[0], by = dv[1] - p[1], bz = dv[2] - p[2];
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz);
      if (!(nl > 1e-6)) { nx = 0; ny = 1; nz = 0; }
      else { nx /= nl; ny /= nl; nz /= nl; }
      if (flip) { nx = -nx; ny = -ny; nz = -nz; }
      const hex = typeof colorAt === 'function' ? colorAt(iu / nu, iv / nv) : colorAt;
      _skinCol.setHex(hex);
      batch.pos.push(p[0], p[1], p[2]);
      batch.nor.push(nx, ny, nz);
      batch.col.push(_skinCol.r, _skinCol.g, _skinCol.b);
    }
  }
  for (let iv = 0; iv < nv; iv++) {
    for (let iu = 0; iu < nu; iu++) {
      const a = base + iv * (nu + 1) + iu;
      const b = a + 1;
      const c = a + (nu + 1);
      const d = c + 1;
      // 非 flip 的绕序 (a,b,d)(a,d,c) 的法线正好是 +N，与上面写入的一致
      if (flip) batch.idx.push(a, d, b, a, c, d);
      else batch.idx.push(a, b, d, a, d, c);
    }
  }
  batch.vertCount += (nu + 1) * (nv + 1);
}

/* ------------------------------------------------------------------ *
 * 通用小件
 * ------------------------------------------------------------------ */

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const _bm = new THREE.Matrix4();
const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bp = new THREE.Vector3();
const _bs = new THREE.Vector3();

/** 任意朝向的木梁：addBox 只能绕 y 转，斜撑和椽条还要绕 z */
function addBeam(batch, cx, cy, cz, sx, sy, sz, hex, rotZ = 0, rotY = 0) {
  _bp.set(cx, cy, cz);
  _be.set(0, rotY, rotZ, 'YZX');
  _bq.setFromEuler(_be);
  _bs.set(sx, sy, sz);
  _bm.compose(_bp, _bq, _bs);
  return batch.addGeometry(UNIT_BOX, _bm, hex);
}

/** 圆拱窗/门：方底 + 半圆顶。face='z' 朝 +z，'x' 朝 +x */
function archPanel(batch, x, yBase, z, w, h, t, hex, face = 'z') {
  if (face === 'z') {
    batch.addBox(x, yBase + h / 2, z, w, h, t, hex);
    batch.addEllipsoid(x, yBase + h, z, w / 2, w / 2, t / 2, hex, { seg: 10, rings: 6 });
  } else {
    batch.addBox(x, yBase + h / 2, z, t, h, w, hex);
    batch.addEllipsoid(x, yBase + h, z, t / 2, w / 2, w / 2, hex, { seg: 10, rings: 6 });
  }
}

/**
 * 假阴影（贴地的一层深色，代替 AO，让物件「落」在地上）。
 * ★改成一枚椭圆而不是方片：方片的四个直角在石板上会露出「硬边」。
 * 相邻影子重叠时仍按坐标错开 0~4mm，避免和地面共面。
 */
function blob(batch, x, z, w, d) {
  const jitter = ((Math.abs(x * 13.7 + z * 7.3) % 1) * 0.004);
  const y = 0.052 + jitter;
  const rx = w * 0.5 + 0.42;
  const rz = d * 0.5 + 0.42;
  addSkin(batch, (u, v) => {
    const a = u * Math.PI * 2;
    const r = Math.sqrt(v);
    return [x + Math.cos(a) * rx * r, y, z + Math.sin(a) * rz * r];
  }, 10, 2, 0x314d46);
}

/* ------------------------------------------------------------------ *
 * 曲面屋顶
 * ------------------------------------------------------------------ */

/**
 * 一条「脊 → 檐」的弧线屋面：中段微微下凹、檐口上翘、四角再抬一点。
 * 檐下单独翻一层，读作深檐投影。
 * @returns {{yAt:Function, z1:number, z2:number, halfW:number, thick:number, ridgeY:number}}
 */
const ROOF_DETAIL_LOW = /[?&]detail=low/.test(typeof location !== 'undefined' ? location.search : '')
  || (typeof window !== 'undefined' && window.__SUTADYU_CONFIG__ && window.__SUTADYU_CONFIG__.lowQuality === true);

function addCurvedRoof(batch, cfg) {
  let {
    x, z, width, depth, eaveY, ridgeY,
    overhangX = 0.72, overhangZ = 0.62,
    roofC, roofAltC, trimC = TIMBER,
    nu = 40, nv = 12, rows = 7, thick = 0.16,
  } = cfg;
  // 低细节档：屋面细分减半（弧线还是弧线，只是少几段）
  if (ROOF_DETAIL_LOW) { nu = Math.min(nu, 24); nv = Math.min(nv, 7); rows = Math.min(rows, 5); }
  const halfW = width / 2 + overhangX;
  const z1 = z - depth / 2 - overhangZ;
  const z2 = z + depth / 2 + overhangZ;
  const sag = cfg.sag ?? Math.min(0.2, (ridgeY - eaveY) * 0.13);
  const lift = cfg.lift ?? 0.1;
  const corner = cfg.corner ?? 0.13;

  /** u 沿屋脊（0..1），t 0=脊 1=檐 */
  const yAt = (u, t) => {
    const base = ridgeY + (eaveY - ridgeY) * t;
    const bow = sag * Math.sin(Math.PI * t);
    const tip = lift * smooth01(0.55, 1, t);
    const up = corner * Math.pow(Math.abs(u - 0.5) * 2, 3) * smooth01(0.7, 1, t);
    return base - bow + tip + up;
  };
  const zAt = (u) => z1 + (z2 - z1) * u;
  const xAt = (s, t) => x + s * halfW * t;

  // 瓦垄：顺着坡向排，行间错缝；檐口压暗、屋脊受光，让弧面读出来
  /* 瓦片：按"列/行"取整，每一格一个色 —— 顶点色虽然会被插值，
     但把格子切得够细（沿脊 26 列、顺坡 11 行），远看就是一片有颗粒的瓦面。
     ★关键是"行"的深浅：檐口那几行要暗下去，屋脊那几行提亮，
       屋面才会像一条弧，而不是一块布。 */
  const tileCol = (u, t) => {
    const col = Math.floor(u * 40);
    const row = Math.floor(t * rows);
    const stagger = (col % 2) * 0.5;                 // 错缝
    const cellRow = Math.floor(t * rows + stagger);
    const base = cellRow % 2 ? roofAltC : roofC;
    const f = hash01(col * 7.13 + 0.37, cellRow * 3.71);
    const wear = f > 0.93 ? 0.86 : 1.0;              // 偶尔一片旧瓦
    return shadeHex(mixHex(base, roofAltC, f * 0.55),
      (0.86 + 0.18 * (1 - t) + (f - 0.5) * 0.13) * wear);
  };

  for (const s of [-1, 1]) {
    // 屋面
    addSkin(batch, (u, v) => [xAt(s, v), yAt(u, v), zAt(u)], nu, nv, tileCol, s < 0);
    // 檐底（翻面，深棕）
    addSkin(batch, (u, v) => [xAt(s, v), yAt(u, v) - thick, zAt(u)], nu, nv,
      (u, t) => shadeHex(SOFFIT, 0.9 + 0.16 * t), s > 0);
    // 檐口封边，侧面看是一条深色木线
    addSkin(batch, (u, v) => [xAt(s, 1), yAt(u, 1) - thick * v, zAt(u)], nu, 1,
      () => shadeHex(trimC, 0.86), s < 0);
    // 两端封头：不加的话从山墙一侧能看进屋顶空腔
    for (const end of [0, 1]) {
      addSkin(batch, (u, v) => [xAt(s, u), yAt(end, u) - thick * v, zAt(end)], nu, 1,
        () => shadeHex(SOFFIT, 0.82), (s > 0) === (end === 1));
    }
    // 椽头：檐下一排小木条，圆角屋檐才有「构造」
    for (let i = 0; i < 5; i++) {
      const u = 0.14 + i * 0.18;
      batch.addBox(xAt(s, 0.94), yAt(u, 0.94) - 0.16, zAt(u), 0.26, 0.1, 0.09, TIMBER);
    }
  }

  /* 檐口的一排瓦当：小圆片压在檐边，远看就是一条断断续续的亮线。
     ★为什么值得加：弧面屋面现在是一整片，檐口没有"收边"，
       远看像一块布盖在房子上。有了瓦当，屋面的边缘才落到木构上。 */
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      const x = xAt(s, 1) - s * 0.06;
      batch.addCylinder(x, yAt(u, 1) - 0.20, zAt(u), 0.085, 0.075, 0.07,
        i % 2 ? shadeHex(roofAltC, 1.06) : shadeHex(roofC, 1.12), { sides: 8, rotY: Math.PI / 2 });
    }
  }
  /* 檐下木构：椽子之间再压一道深色，读作"檐底的黑" */
  for (const s of [-1, 1]) {
    const x = xAt(s, 0.97);
    batch.addCapsule(x, yAt(0.5, 0.97) - 0.26, z, 0.05, (z2 - z1) - 0.5, 0x4a3527, { axis: 'z', seg: 6 });
  }

  // 屋脊：一根圆木 + 一排脊瓦，剪影是一条起伏的线
  batch.addCapsule(x, ridgeY + 0.03, z, 0.13, (z2 - z1) - 0.3, roofAltC, { axis: 'z', seg: 8 });
  for (let i = 0; i < 5; i++) {
    const u = 0.12 + i * 0.19;
    batch.addEllipsoid(x, ridgeY + 0.1, zAt(u), 0.2, 0.09, 0.17, roofAltC, { seg: 8, rings: 5 });
  }
  return { yAt, z1, z2, halfW, thick, ridgeY };
}

/** 山墙：补上「墙顶 → 屋面」那块曲面三角，并压上木构 */
function addGableWalls(batch, glass, o) {
  const { x, z, width, depth, wallTop, wallC, roof, trimC, face = 1, fancy = false, oculus = true } = o;
  const zf = z + face * (depth / 2 - 0.01);
  const uF = (zf - roof.z1) / (roof.z2 - roof.z1);
  for (const s of [-1, 1]) {
    const fn = (u, v) => {
      const top = Math.max(wallTop + 0.01, roof.yAt(uF, u) - roof.thick);
      return [x + s * (width / 2) * u, wallTop + (top - wallTop) * v, zf];
    };
    addSkin(batch, fn, 6, 3, (u) => shadeHex(wallC, 0.94 + 0.06 * (1 - u)), (face > 0) === (s < 0));
  }
  if (face < 0) return;
  const zOut = zf + 0.07;
  const topY = roof.yAt(uF, 0) - roof.thick;
  const yEave = roof.yAt(uF, 1) - roof.thick;
  // 中柱 + 横梁 + 顺着屋面下来的椽
  batch.addCylinder(x, wallTop, zOut, 0.11, 0.085, Math.max(0.12, topY - wallTop - 0.02), TIMBER, { sides: 6 });
  const collarY = wallTop + (topY - wallTop) * 0.46;
  batch.addCapsule(x, collarY, zOut, 0.065, width * 0.42, TIMBER_LIGHT, { axis: 'x', seg: 7 });
  const ang = Math.atan2(topY - yEave, width / 2);
  const rakeLen = Math.hypot(width / 2, topY - yEave) * 0.94;
  for (const s of [-1, 1]) {
    addBeam(batch, x + s * width / 4, (topY + yEave) / 2 - 0.07, zOut,
      rakeLen, 0.1, 0.09, TIMBER, -s * ang);
  }
  if (fancy) {
    // 半木构造：横梁下的三根短立柱
    for (const s of [-1, 0, 1]) {
      batch.addBox(x + s * width * 0.22, (wallTop + collarY) / 2, zOut,
        0.09, Math.max(0.1, collarY - wallTop), 0.08, TIMBER);
    }
  }
  if (oculus) {
    const oy = wallTop + (topY - wallTop) * 0.62;
    batch.addEllipsoid(x, oy, zOut + 0.01, 0.27, 0.27, 0.06, TIMBER, { seg: 10, rings: 6 });
    glass.addEllipsoid(x, oy, zOut + 0.05, 0.18, 0.18, 0.05, 0xffcf82, { seg: 10, rings: 6 });
    batch.addBox(x, oy, zOut + 0.08, 0.05, 0.34, 0.03, TIMBER);
    batch.addBox(x, oy, zOut + 0.08, 0.34, 0.05, 0.03, TIMBER);
  }
}

/* ------------------------------------------------------------------ *
 * 窗、花箱、烟囱
 * ------------------------------------------------------------------ */

/** 花箱：木槽 + 几枝探出来的花，窗下有它，墙才不像墙纸 */
function addFlowerBox(batch, x, z, y, face, w) {
  const isZ = face === 'z';
  const out = 0.3;
  if (isZ) {
    batch.addBox(x, y + 0.12, z + out, w, 0.24, 0.3, TIMBER);
    batch.addBox(x, y + 0.25, z + out, w - 0.14, 0.05, 0.2, 0x59422f);
  } else {
    batch.addBox(x + out, y + 0.12, z, 0.3, 0.24, w, TIMBER);
    batch.addBox(x + out, y + 0.25, z, 0.2, 0.05, w - 0.14, 0x59422f);
  }
  const n = Math.max(3, Math.min(6, Math.round(w / 0.24)));
  for (let i = 0; i < n; i++) {
    const l = (i / (n - 1) - 0.5) * (w - 0.26);
    const sway = (hash01(i, x + z) - 0.5) * 0.08;
    const yy = y + 0.26;
    const stem = 0.17 + hash01(i * 1.7, x) * 0.12;
    const col = C.flowers[i % C.flowers.length];
    if (isZ) {
      batch.addCylinder(x + l, yy, z + out + sway, 0.019, 0.013, stem, LEAF_DARK, { sides: 5 });
      batch.addEllipsoid(x + l, yy + stem + 0.035, z + out + sway, 0.08, 0.07, 0.08, col, { seg: 6, rings: 5 });
      batch.addEllipsoid(x + l + 0.06, yy + stem * 0.52, z + out + 0.08, 0.07, 0.028, 0.05, LEAF_LIGHT, { seg: 5, rings: 4 });
    } else {
      batch.addCylinder(x + out + sway, yy, z + l, 0.019, 0.013, stem, LEAF_DARK, { sides: 5 });
      batch.addEllipsoid(x + out + sway, yy + stem + 0.035, z + l, 0.08, 0.07, 0.08, col, { seg: 6, rings: 5 });
      batch.addEllipsoid(x + out + 0.08, yy + stem * 0.52, z + l + 0.06, 0.05, 0.028, 0.07, LEAF_LIGHT, { seg: 5, rings: 4 });
    }
  }
}

/**
 * 一扇拱窗。
 * ★窗是脸上最重要的东西：外框做圆拱、玻璃收进去一档、窗棂用圆木条，
 *   再挂两扇百叶和一只花箱，远看也是「画出来的窗」而不是墙上的方块。
 */
function addWindow(batch, glass, x, yBase, z, shutterC, style, face, w = 0.8) {
  const isZ = face === 'z';
  const h = 0.55;
  const P = (l, out) => (isZ ? [x + l, z + out] : [x + out, z + l]);
  const box = (l, yc, out, bw, bh, bd, hex) => {
    const [px, pz] = P(l, out);
    if (isZ) batch.addBox(px, yc, pz, bw, bh, bd, hex);
    else batch.addBox(px, yc, pz, bd, bh, bw, hex);
  };

  const [ax, az] = P(0, 0.03);
  archPanel(batch, ax, yBase, az, w + 0.2, h + 0.03, 0.15, TIMBER, face);
  const [gx, gz] = P(0, 0.1);
  archPanel(glass, gx, yBase, gz, w, h, 0.08, GLASS_WARM, face);
  // 窗棂
  const [mvx, mvz] = P(0, 0.155);
  batch.addCapsule(mvx, yBase + h * 0.56, mvz, 0.03, h * 0.95, TIMBER_LIGHT, { axis: 'y', seg: 6 });
  if (style !== 1) {
    const [mhx, mhz] = P(0, 0.155);
    batch.addCapsule(mhx, yBase + h * 0.56, mhz, 0.028, w * 0.9, TIMBER_LIGHT,
      { axis: isZ ? 'x' : 'z', seg: 6 });
  }
  if (style === 2) {
    for (const yy of [yBase + h * 0.26, yBase + h * 0.84]) {
      const [mhx, mhz] = P(0, 0.155);
      batch.addCapsule(mhx, yy, mhz, 0.024, w * 0.9, TIMBER_LIGHT, { axis: isZ ? 'x' : 'z', seg: 6 });
    }
  }
  // 百叶：两扇，横板压出层次
  for (const s of [-1, 1]) {
    const [sx, sz] = P(s * (w / 2 + 0.19), 0.06);
    if (isZ) batch.addBox(sx, yBase + h * 0.62, sz, 0.28, h * 1.02, 0.08, shutterC);
    else batch.addBox(sx, yBase + h * 0.62, sz, 0.08, h * 1.02, 0.28, shutterC);
    for (let i = 0; i < 3; i++) {
      const yy = yBase + h * (0.3 + i * 0.32);
      if (isZ) batch.addBox(sx, yy, sz + 0.045, 0.25, 0.05, 0.035, shadeHex(shutterC, 0.8));
      else batch.addBox(sx + 0.045, yy, sz, 0.035, 0.05, 0.25, shadeHex(shutterC, 0.8));
    }
  }
  // 石窗台
  const [tx, tz] = P(0, 0.14);
  if (isZ) batch.addBox(tx, yBase - 0.05, tz, w + 0.36, 0.1, 0.26, STONE_LIGHT);
  else batch.addBox(tx, yBase - 0.05, tz, 0.26, 0.1, w + 0.36, STONE_LIGHT);
  addFlowerBox(batch, x, z, yBase - 0.2, face, w + 0.08);
}

/** 烟囱：上细下粗的圆台，两道石箍 + 一个往外翻的帽 */
function addChimney(batch, x, z, baseY, topY) {
  const h = topY - baseY;
  batch.addCylinder(x, baseY, z, 0.36, 0.28, h, 0x9b6854, { sides: 8 });
  for (const t of [0.3, 0.66]) {
    batch.addCylinder(x, baseY + h * t, z, 0.36, 0.35, 0.09, mixHex(0x9b6854, STONE_LIGHT, 0.4), { sides: 8 });
  }
  batch.addCylinder(x, topY, z, 0.3, 0.45, 0.12, mixHex(0x9b6854, STONE_DARK, 0.35), { sides: 8 });
  batch.addCylinder(x, topY + 0.12, z, 0.45, 0.43, 0.07, STONE_DARK, { sides: 8 });
  batch.addCylinder(x, topY + 0.19, z, 0.22, 0.2, 0.04, 0x2f2620, { sides: 8 });
}

/** 石基：一排高矮不一、缝错开的乱石，房脚不是一条灰带 */
function addStoneCourse(batch, x, z, width, depth) {
  const front = z + depth / 2;
  const right = x + width / 2;
  const cols = Math.max(4, Math.round(width / 0.66));
  const sw = width / cols;
  for (let i = 0; i < cols; i++) {
    const px = x - width / 2 + sw * (i + 0.5);
    const h = 0.24 + hash01(i * 2.3, x) * 0.12;
    batch.addBox(px, 0.06 + h / 2, front + 0.1, sw * 0.92, h, 0.18,
      mixHex(STONE, STONE_LIGHT, hash01(i * 1.7, z) * 0.7), (hash01(i, z) - 0.5) * 0.08);
  }
  const rows = Math.max(3, Math.round(depth / 0.66));
  const sd = depth / rows;
  for (let i = 0; i < rows; i++) {
    const pz = z - depth / 2 + sd * (i + 0.5);
    const h = 0.22 + hash01(i * 3.1, z) * 0.12;
    batch.addBox(right + 0.1, 0.06 + h / 2, pz, 0.18, h, sd * 0.92,
      mixHex(STONE, STONE_LIGHT, hash01(i * 2.9, x) * 0.7), (hash01(i, x) - 0.5) * 0.08);
  }
}

/** 木屋的原木墙：一层层圆木叠上去，转角露出咬合的木头端头 */
function addLogWalls(batch, x, z, width, depth, baseTop, wallTop) {
  const front = z + depth / 2 + 0.04;
  const right = x + width / 2 + 0.04;
  const n = 7;
  const step = (wallTop - baseTop - 0.12) / (n - 1);
  for (let i = 0; i < n; i++) {
    const y = baseTop + 0.08 + i * step;
    const col = i % 2 ? C.woodLight[1] : C.woodLight[0];
    batch.addCapsule(x, y, front, 0.1, width - 0.1, col, { axis: 'x', seg: 7 });
    batch.addCapsule(right, y, z, 0.1, depth - 0.1, shadeHex(col, 0.94), { axis: 'z', seg: 7 });
  }
  for (let i = 0; i < n; i += 2) {
    const y = baseTop + 0.1 + i * step;
    batch.addCylinder(x + width / 2 + 0.03, y - 0.06, z + depth / 2 + 0.03, 0.11, 0.11, 0.18, 0x7a5738, { sides: 6 });
    batch.addCylinder(x + width / 2 + 0.03, y - 0.06, z - depth / 2 - 0.03, 0.11, 0.11, 0.18, 0x7a5738, { sides: 6 });
  }
}

/** 木屋的门廊：圆木柱 + 一块轻轻下垂的单坡顶，檐口压深 */
function addPorch(batch, x, z, width, depth, roofC, roofAltC) {
  const front = z + depth / 2;
  const deckZ = front + 1.15;
  batch.addBox(x, 0.2, deckZ, width + 0.5, 0.24, 1.6, 0x8b6543);
  for (let i = -3; i <= 3; i++) batch.addBox(x + i * 0.56, 0.33, deckZ, 0.08, 0.05, 1.52, 0xc0965e);
  for (const s of [-1, 1]) {
    batch.addCylinder(x + s * width * 0.43, 0.3, front + 1.35, 0.09, 0.075, 2.6, 0x674b35, { sides: 7 });
    batch.addEllipsoid(x + s * width * 0.43, 0.3, front + 1.35, 0.13, 0.07, 0.13, STONE, { seg: 7, rings: 4 });
    // 矮栏：两根本地木条，把门廊围成一个坐得住的角落
    const lx = x + s * width * 0.43;
    batch.addCapsule(lx, 0.86, front + 0.95, 0.045, 0.62, TIMBER_LIGHT, { axis: 'z', seg: 6 });
    batch.addCapsule(lx, 0.52, front + 0.95, 0.04, 0.62, TIMBER, { axis: 'z', seg: 6 });
  }
  const pz1 = front - 0.06;
  const pz2 = front + 1.62;
  const yEdge = 2.96;
  const yOut = 2.64;
  addSkin(batch, (u, v) => {
    const zz = pz1 + (pz2 - pz1) * v;
    const yy = yEdge + (yOut - yEdge) * v - 0.07 * Math.sin(Math.PI * v);
    return [x + (u - 0.5) * (width + 0.4), yy, zz];
  }, 10, 3, (u, v) => (Math.floor(u * 9) % 2 ? roofAltC : roofC), true);
  addSkin(batch, (u, v) => {
    const zz = pz1 + (pz2 - pz1) * v;
    return [x + (u - 0.5) * (width + 0.4), yEdge + (yOut - yEdge) * v - 0.07 * Math.sin(Math.PI * v) - 0.07, zz];
  }, 10, 3, () => SOFFIT, false);
  addSkin(batch, (u, v) => [x + (u - 0.5) * (width + 0.4), yOut - v * 0.13, pz2], 10, 1,
    () => shadeHex(TIMBER, 0.9), true);
  batch.addBox(x, 0.09, front + 1.9, 1.1, 0.18, 0.5, STONE);
}

/* ------------------------------------------------------------------ *
 * 一栋房子
 * ------------------------------------------------------------------ */

/**
 * @param {import('./util.js').MeshBatch} batch 不发光部件
 * @param {import('./util.js').MeshBatch} glass 发光部件（窗、灯）
 */
export function buildHouse(batch, glass, cfg) {
  const {
    x, z, width, depth, wall, roof, roofAlt, trim, door, shutter,
    awning = false, roofLayers = 6, roofRise = 0.29,
    dormer = false, gable = false, cabin = false, windowStyle = 0,
  } = cfg;
  const front = z + depth / 2;
  const right = x + width / 2;
  const cv = (v) => (typeof v === 'string' ? parseInt(v.replace('#', ''), 16) : v);
  const wallC = cv(wall), roofC = cv(roof), roofAltC = cv(roofAlt), trimC = cv(trim);
  const doorC = cv(door), shutterC = cv(shutter);

  const baseTop = 0.34;
  const wallTop = 3.16;
  const wallH = wallTop - baseTop;

  blob(batch, x, z, width, depth);

  // ---- 石基 ----
  batch.addBox(x, 0.19, z, width + 0.3, 0.38, depth + 0.3, FOUNDATION);
  batch.addBox(x, 0.39, z, width + 0.16, 0.08, depth + 0.16, shadeHex(STONE, 0.9));
  addStoneCourse(batch, x, z, width, depth);

  // ---- 墙 ----
  batch.addBox(x, (baseTop + wallTop) / 2, z, width, wallH, depth, wallC);

  // ---- 木骨架：四个硬角换成圆木柱，加圆木上槛/下槛 ----
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      batch.addCylinder(x + sx * (width / 2 - 0.09), baseTop - 0.02, z + sz * (depth / 2 - 0.09),
        0.15, 0.13, wallH + 0.06, TIMBER, { sides: 8 });
    }
  }
  if (!cabin) {
    for (const side of [1, -1]) {
      const zf = z + side * (depth / 2 + 0.04);
      batch.addCapsule(x, wallTop - 0.1, zf, 0.1, width - 0.26, TIMBER_LIGHT, { axis: 'x', seg: 8 });
      batch.addCapsule(x, baseTop + 0.14, zf, 0.09, width - 0.3, TIMBER, { axis: 'x', seg: 8 });
    }
    const xf = right + 0.04;
    batch.addCapsule(xf, wallTop - 0.1, z, 0.1, depth - 0.26, TIMBER_LIGHT, { axis: 'z', seg: 8 });
    batch.addCapsule(xf, baseTop + 0.14, z, 0.09, depth - 0.3, TIMBER, { axis: 'z', seg: 8 });
    // 斜撑只放在上部墙角，避开拱窗
    for (const s of [-1, 1]) {
      addBeam(batch, x + s * (width / 2 - 0.44), 2.55, front + 0.07, 0.92, 0.11, 0.1, TIMBER, -s * 0.72);
      addBeam(batch, right + 0.07, 2.55, z + s * (depth / 2 - 0.44), 0.92, 0.11, 0.1, TIMBER, -s * 0.72, Math.PI / 2);
    }
  }

  // ---- 门：拱顶 + 竖板 ----
  const doorW = 0.9;
  const doorH = 1.0;
  archPanel(batch, x, baseTop + 0.02, front + 0.03, doorW + 0.18, doorH + 0.04, 0.16, trimC);
  archPanel(batch, x, baseTop + 0.06, front + 0.1, doorW, doorH, 0.12, doorC);
  for (let i = -1; i <= 1; i++) {
    batch.addBox(x + i * 0.26, baseTop + 0.06 + doorH * 0.5, front + 0.17,
      0.05, doorH * 0.94, 0.03, shadeHex(doorC, i === 0 ? 1.1 : 0.92));
  }
  for (const t of [0.3, 0.74]) {
    batch.addBox(x, baseTop + 0.06 + doorH * t, front + 0.18, doorW * 0.92, 0.05, 0.03, IRON);
  }
  batch.addEllipsoid(x + 0.26, baseTop + 0.06 + doorH * 0.55, front + 0.2,
    0.06, 0.06, 0.045, 0xd6a94f, { seg: 8, rings: 5 });
  glass.addEllipsoid(x, baseTop + 0.06 + doorH + 0.02, front + 0.19,
    0.24, 0.2, 0.05, 0xffcf82, { seg: 8, rings: 6 });
  // 半圆石阶
  batch.addCylinder(x, 0.02, front + 0.62, 0.72, 0.68, 0.2, STONE_LIGHT, { sides: 12 });
  batch.addBox(x, 0.09, front + 0.28, 1.4, 0.18, 0.6, STONE);

  // ---- 窗 ----
  const winY = 1.0;
  if (width > 4.2) {
    addWindow(batch, glass, x - width * 0.29, winY, front, shutterC, windowStyle, 'z', 0.78);
    addWindow(batch, glass, x + width * 0.29, winY, front, shutterC, windowStyle, 'z', 0.78);
  } else {
    addWindow(batch, glass, x - width * 0.3, winY, front, shutterC, windowStyle, 'z', 0.72);
  }
  addWindow(batch, glass, right, winY + 0.02, z + 0.12, shutterC, windowStyle, 'x', 0.72);

  // ---- 屋顶 ----
  const rise = (roofLayers - 1) * roofRise + 0.5;
  const roofCfg = {
    x, z, width, depth,
    eaveY: wallTop - 0.02, ridgeY: wallTop - 0.02 + rise,
    overhangX: 0.72, overhangZ: 0.62,
    roofC, roofAltC, trimC, rows: Math.max(5, roofLayers + 1),
  };
  const roofGeo = addCurvedRoof(batch, roofCfg);
  addGableWalls(batch, glass, {
    x, z, width, depth, wallTop, wallC, roof: roofGeo, trimC, face: 1,
    fancy: gable, oculus: gable || dormer || width > 4.2,
  });
  addGableWalls(batch, glass, {
    x, z, width, depth, wallTop, wallC, roof: roofGeo, trimC, face: -1, oculus: false,
  });

  // ---- 烟囱 ----
  const chimneyX = x + width * 0.28;
  const chimneyZ = z - depth * 0.2;
  const cu = (chimneyZ - roofGeo.z1) / (roofGeo.z2 - roofGeo.z1);
  const seatY = roofGeo.yAt(cu, clamp01(Math.abs(chimneyX - x) / roofGeo.halfW));
  const chimneyTopY = seatY + 1.25;
  addChimney(batch, chimneyX, chimneyZ, seatY - 0.3, chimneyTopY);
  const chimney = { x: chimneyX, y: chimneyTopY + 0.15, z: chimneyZ };

  // ---- 老虎窗 ----
  if (dormer) {
    const bx = x - width * 0.2;
    const bz = front - 0.06;
    const dt = clamp01(Math.abs(bx - x) / roofGeo.halfW);
    const seat = roofGeo.yAt(0.5, dt);
    const baseY = seat - 0.55;
    batch.addBox(bx, baseY + 0.58, bz, 1.12, 1.16, 0.98, wallC);
    // 小拱窗
    archPanel(batch, bx, baseY + 0.66, bz + 0.5, 0.72, 0.2, 0.1, TIMBER);
    archPanel(glass, bx, baseY + 0.68, bz + 0.56, 0.56, 0.16, 0.07, 0xffd88a);
    addCurvedRoof(batch, {
      x: bx, z: bz, width: 1.16, depth: 0.92,
      eaveY: baseY + 1.12, ridgeY: baseY + 1.46,
      overhangX: 0.16, overhangZ: 0.14, roofC, roofAltC, trimC,
      nu: 8, nv: 4, rows: 4, sag: 0.05, lift: 0.03, corner: 0.03,
    });
  }

  // ---- 原木墙 + 门廊（木屋）----
  if (cabin) {
    addLogWalls(batch, x, z, width, depth, baseTop, wallTop);
    addPorch(batch, x, z, width, depth, roofC, roofAltC);
    glass.addBox(x - 0.7, 1.86, front + 0.3, 0.28, 0.36, 0.24, 0xffd17a);
  }

  // ---- 雨棚（面包房）----
  if (awning) {
    const span = width * 0.92;
    const zWall = front + 0.06;
    const zOut = front + 1.18;
    const yWall = 3.0;
    const yOut = 2.58;
    const wave = (u, v) => -0.06 * Math.sin(Math.PI * v) - 0.05 * Math.abs(Math.sin(u * Math.PI * 7)) * smooth01(0.8, 1, v);
    addSkin(batch, (u, v) => [
      x + (u - 0.5) * span,
      yWall + (yOut - yWall) * v + wave(u, v),
      zWall + (zOut - zWall) * v,
    ], 14, 4, (u, v) => shadeHex(Math.floor(u * 8) % 2 ? 0xf3dcb0 : roofC, 0.92 + 0.1 * v), true);
    addSkin(batch, (u, v) => [
      x + (u - 0.5) * span,
      yWall + (yOut - yWall) * v + wave(u, v) - 0.06,
      zWall + (zOut - zWall) * v,
    ], 14, 4, () => SOFFIT, false);
    // 檐口垂边：下缘做成扇贝形
    addSkin(batch, (u, v) => [
      x + (u - 0.5) * span,
      yOut + wave(u, 1) - v * (0.2 + 0.06 * Math.abs(Math.sin(u * Math.PI * 7))),
      zOut,
    ], 14, 1, (u) => shadeHex(Math.floor(u * 8) % 2 ? 0xf3dcb0 : roofC, 0.86), true);
    batch.addCapsule(x, yOut - 0.02, zOut - 0.06, 0.05, span - 0.1, TIMBER, { axis: 'x', seg: 7 });
    for (const s of [-1, 1]) {
      batch.addCylinder(x + s * span / 2, 0.04, zOut - 0.08, 0.07, 0.06, yOut - 0.1, TIMBER, { sides: 7 });
      // 侧帘：把雨棚的两头收住
      addSkin(batch, (u, w) => [
        x + s * span / 2,
        yWall + (yOut - yWall) * u + wave(1, u) - w * (0.16 + 0.1 * u),
        zWall + (zOut - zWall) * u,
      ], 1, 5, () => shadeHex(0xf3dcb0, 0.9), s > 0);
    }
    // 门边的小木架：面包上的小招牌
    batch.addBox(x + width / 2 + 0.5, 2.45, front - 0.45, 0.85, 0.72, 0.16, 0x76503a);
    batch.addBox(x + width / 2 + 0.5, 2.46, front - 0.34, 0.52, 0.28, 0.16, 0xe3aa57);
    batch.addBox(x + width / 2 + 0.35, 2.57, front - 0.23, 0.18, 0.12, 0.08, 0xf5d284);
  }

  addRectCollider(x, z, width + 0.5, depth + 0.5);

  /* ---- 店招 ----
     牌面仍是 canvas 纹理（体素字模在 45° 俯视下会糊），板子换成上下两根圆木、
     墙上伸铁钩、短链吊着，读作「挂出去的招牌」而不是贴在墙上的字条。 */
  let signFace = null;
  if (cfg.sign) {
    const signY = awning ? 2.42 : cabin ? 2.38 : 2.5;
    const signZ = front + (awning ? 0.32 : 0.24);
    batch.addBox(x, signY, signZ, 2.0, 0.78, 0.14, 0x53381f);
    for (const s of [-1, 1]) {
      batch.addCapsule(x, signY + s * 0.42, signZ, 0.09, 1.92, 0x6d4a2b, { axis: 'x', seg: 7 });
      batch.addBox(x + s * 0.95, signY, signZ + 0.02, 0.08, 0.84, 0.15, 0xb8894f);
      if (awning) {
        batch.addCylinder(x + s * 0.8, signY + 0.48, signZ - 0.02, 0.022, 0.022, 0.18, IRON, { sides: 5 });
      } else {
        addBeam(batch, x + s * 0.8, 3.0, front + 0.16, 0.07, 0.07, 0.38, IRON);
        batch.addBox(x + s * 0.8, (3.0 + signY + 0.45) / 2, signZ, 0.05, 3.0 - signY - 0.45, 0.05, IRON);
      }
    }
    const tex = makeTextTexture(cfg.sign, 0x3d2817, 0xffefc4, { tight: true });
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(1.86, 0.68),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, transparent: false })
    );
    face.position.set(x, signY, signZ + 0.085);
    face.name = 'house-sign';
    face.userData.signText = cfg.sign;
    signFace = face;
  }

  return { roofTop: roofGeo.ridgeY, signFace, chimney };
}

/* ------------------------------------------------------------------ *
 * 广场喷泉
 * ------------------------------------------------------------------ */

/** 八角石栏 + 两重水碗 + 顶上一只铜鸭子 */


/* ------------------------------------------------------------------ *
 * 镇内高台：3 级台阶 + 一圈矮挡土墙
 *
 * ★为什么要它：镇内地面本来是纯平的，镜头一拉远整张图就是一张贴纸。
 *   一处 0.55 米的高台（比人矮、比膝盖高）能把前后景分开，
 *   也让"走上台阶"成为镇子里唯一的地形动作。
 * ★可行性靠两条：config 的 groundHeightAt 已经把台面和台阶坡度算进去，
 *   这里的挡土墙只在四周压碰撞，台阶口留空——不会出现"看得见上不去"。
 * ------------------------------------------------------------------ */
export function buildTerrace(batch, t) {
  const { x: cx, z: cz, w, d, h, stepD, stepW } = t;
  const x1 = cx - w / 2, x2 = cx + w / 2;
  const z1 = cz - d / 2, z2 = cz + d / 2;

  // 台面：石板铺地，两档色错开
  const tiles = [0xd6c9b0, 0xcdbfa4, 0xdacdb5, 0xc9bb9f];
  for (let ix = 0; ix < 5; ix++) {
    for (let iz = 0; iz < 3; iz++) {
      const tx = x1 + (ix + 0.5) * (w / 5);
      const tz = z1 + (iz + 0.5) * (d / 3);
      batch.addBox(tx, h - 0.03, tz, w / 5 - 0.05, 0.06, d / 3 - 0.05,
        tiles[(ix + iz * 2) % tiles.length]);
    }
  }

  // 挡土墙：三面 + 南面留出台阶口。顶上一圈圆石压顶
  const T = 0.24;
  const wall = (wx, wz, ww, wd) => {
    batch.addCylinder(wx, 0.1, wz, 0.0, 0.0, 0, 0x000000, { sides: 3 }); // 占位（不绘制）
    batch.addBox(wx, h / 2 + 0.1, wz, ww, h, wd, 0xa79a83);
    // 石缝：沿墙身压两道浅色横线
    batch.addBox(wx, h * 0.42 + 0.1, wz, ww + 0.02, 0.05, wd + 0.02, 0xbbae96);
    batch.addBox(wx, h * 0.78 + 0.1, wz, ww + 0.02, 0.05, wd + 0.02, 0xbbae96);
  };
  wall(cx, z1 + T / 2, w, T);                        // 北
  wall(x1 + T / 2, cz, T, d);                        // 西
  wall(x2 - T / 2, cz, T, d);                        // 东
  const southSeg = (w - stepW) / 2;
  wall(x1 + southSeg / 2, z2 - T / 2, southSeg, T);  // 南（左）
  wall(x2 - southSeg / 2, z2 - T / 2, southSeg, T);  // 南（右）

  // 压顶圆石：让墙顶不是一条硬直线
  for (let i = 0; i <= 8; i++) {
    const tx = x1 + (i / 8) * w;
    batch.addEllipsoid(tx, h + 0.12, z1 + T / 2, 0.16, 0.10, 0.16, 0xd2c6ae, { seg: 8, rings: 6, lump: 0.2, seed: 11 + i });
  }
  for (const sx of [x1 + T / 2, x2 - T / 2]) {
    for (let i = 0; i <= 6; i++) {
      const tz = z1 + (i / 6) * d;
      batch.addEllipsoid(sx, h + 0.12, tz, 0.16, 0.10, 0.16, 0xd2c6ae, { seg: 8, rings: 6, lump: 0.2, seed: 23 + i + sx });
    }
  }

  // 台阶：三级，踏面与坡道对得上（每级 0.95/3 深、抬 0.15）
  /* ★台阶的"下"在外侧：z2 是台地南缘，往外（+z）越走越低。
     第一版把高度算反了（最外面一级最高），楼梯看着是倒装的。 */
  const rise = (h - 0.1) / 3;
  for (let s = 0; s < 3; s++) {
    const sz = z2 + stepD * (1 - (s + 0.5) / 3);   // s=0 最外，s=2 贴台地
    const topY = 0.1 + rise * (s + 1);
    batch.addBox(cx, topY - 0.055, sz, stepW, topY - 0.05, stepD / 3 + 0.04, 0xbfb096);
    batch.addBox(cx, topY - 0.055, sz, stepW - 0.12, topY - 0.11, stepD / 3 + 0.02, 0xcabca1);
  }

  // 台面上的矮篱笆：沿北侧与西侧各一道，挡住"从台地边缘掉下去"的视线
  for (let i = 0; i <= 6; i++) {
    const fx = x1 + T + 0.12 + (i / 6) * (w - T * 2 - 0.24);
    batch.addCylinder(fx, h, z1 + T + 0.12, 0.045, 0.04, 0.42, C.woodMid, { sides: 6 });
  }
  batch.addCapsule((x1 + x2) / 2, h + 0.40, z1 + T + 0.12, 0.04, w - T * 2 - 0.2, C.woodDark, { axis: 'x', seg: 6 });
  for (let i = 0; i <= 5; i++) {
    const fz = z1 + T + 0.12 + (i / 5) * (d - T * 2 - 0.24);
    batch.addCylinder(x1 + T + 0.12, h, fz, 0.045, 0.04, 0.42, C.woodMid, { sides: 6 });
  }
  batch.addCapsule(x1 + T + 0.12, h + 0.40, (z1 + z2) / 2, 0.04, d - T * 2 - 0.2, C.woodDark, { axis: 'z', seg: 6 });

  // 台面上的花池：矮石沿 + 一圈花
  const bx = cx - w * 0.24, bz = z1 + d * 0.3;
  batch.addCylinder(bx, h + 0.02, bz, 0.62, 0.58, 0.16, 0xb7a992, { sides: 10 });
  batch.addEllipsoid(bx, h + 0.14, bz, 0.5, 0.10, 0.5, 0x5d7f4a, { seg: 10, rings: 6, lump: 0.2, seed: 31 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    batch.addEllipsoid(bx + Math.cos(a) * 0.28, h + 0.26, bz + Math.sin(a) * 0.28,
      0.075, 0.075, 0.075, [0xe88783, 0xf0c45e, 0xb39aca, 0xf5dfac, 0xdc7894, 0xe88783][i], { seg: 7, rings: 5 });
  }

  // 台面上的长椅：两根圆木脚 + 三根座条，朝着广场
  const sx2 = cx + w * 0.22, sz2 = z1 + d * 0.34;
  for (const dx of [-0.42, 0.42]) {
    batch.addCylinder(sx2 + dx, h, sz2, 0.06, 0.05, 0.34, C.woodDark, { sides: 6 });
  }
  for (let i = -1; i <= 1; i++) {
    batch.addCapsule(sx2, h + 0.34, sz2 + i * 0.15, 0.05, 1.1, C.woodLight[1], { axis: 'x', seg: 6 });
  }
  batch.addCapsule(sx2, h + 0.62, sz2 - 0.26, 0.05, 1.1, C.woodDark, { axis: 'x', seg: 6 });
}

/* ------------------------------------------------------------------ *
 * 喷泉
 * ★保留原版的叠层做法：这一版试过八角柱 + 两重碗，但在正交俯视下
 *   池壁内外两面互相穿插，读成一坨石头，水盘还会被池沿盖住。
 *   喷泉在天井正中，是整张图的锚点，稳比花俏重要。
 * ------------------------------------------------------------------ */

export function buildFountain(batch, waterBatch, x, z, ripples) {
  /* 喷泉：八角（12 边）的三级台阶 + 一个圆池 + 中央柱上的浅盘。
     ★为什么把方池换成圆池：广场四周的房子、路灯、长椅已经是圆的了，
       只有正中这个方块池子还是 1.x 的体素做法，俯视下去像一块铺错地方的砖。
       圆形在这个 45° 正交视角下也更好读——不会有半截被自己挡住的直角。
     ★水仍写进 waterBatch（和窗灯同一批）：夜里它会自己亮，这是主题的老规矩。 */
  batch.addCylinder(x, 0.02, z, 2.04, 2.0, 0.14, 0xa99c86, { sides: 12 });
  batch.addCylinder(x, 0.16, z, 1.88, 1.84, 0.22, 0xb4a68c, { sides: 12 });
  // 池壁 + 一圈稍宽的沿口，压出"水在下面一点"的层次
  batch.addCylinder(x, 0.38, z, 1.72, 1.68, 0.34, 0xcfc2a6, { sides: 12 });
  waterBatch.addCylinder(x, 0.75, z, 1.60, 1.60, 0.05, 0x3e9fa8, { sides: 12 });
  waterBatch.addCylinder(x, 0.79, z, 1.05, 1.02, 0.03, 0x54b0ad, { sides: 12 });
  /* 池沿：12 块石头围一圈。
     ★为什么不用"环形柱"：addCylinder 是实心的，顶盖会把水面盖掉——
       第一版就是这么把水藏起来的。用小石块围边既保住了水面，又有一圈手工感。 */
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.26;
    batch.addBox(x + Math.cos(a) * 1.80, 0.86, z + Math.sin(a) * 1.80,
      0.28, 0.12, 0.24, i % 2 ? 0xdccfb0 : 0xd2c4a6, a);
  }

  // 中央柱：柱脚用压扁的球，接缝不露直角
  batch.addCylinder(x, 0.72, z, 0.34, 0.26, 0.95, 0xb0a084, { sides: 10 });
  batch.addEllipsoid(x, 0.78, z, 0.52, 0.14, 0.52, 0xb9a98c, { seg: 12, rings: 6 });

  // 上盘：一条浅碟，外沿微微翻起
  batch.addCylinder(x, 1.60, z, 0.88, 0.80, 0.13, 0xd3c6a8, { sides: 12 });
  batch.addEllipsoid(x, 1.73, z, 0.82, 0.11, 0.82, 0xddd0b2, { seg: 12, rings: 6 });
  waterBatch.addCylinder(x, 1.80, z, 0.62, 0.62, 0.05, 0x63b9b4, { sides: 12 });

  // 顶饰：金球 + 一小截尖顶
  batch.addEllipsoid(x, 1.96, z, 0.17, 0.15, 0.17, 0xd7b562, { seg: 10, rings: 7 });
  batch.addEllipsoid(x, 2.16, z, 0.085, 0.15, 0.085, 0xe5c977, { seg: 8, rings: 6 });

  // 池外一圈石板：贴着台阶散开，免得喷泉像"摆"在草地上
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.31;
    const d = 2.34 + (i % 2) * 0.12;
    batch.addCylinder(x + Math.cos(a) * d, 0.03, z + Math.sin(a) * d,
      0.34, 0.32, 0.07, i % 2 ? 0xc4b299 : 0xd0bfa4, { sides: 8 });
  }

  addRectCollider(x, z, 3.5, 3.5);

  // 环形小水柱（水花由 world.js 的 fountainJets 逐帧驱动）
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ripples.push({ x: x + Math.cos(a) * 0.62, z: z + Math.sin(a) * 0.62, angle: a, phase: i / 12 });
  }
}

/* ------------------------------------------------------------------ *
 * 告示牌（带 canvas 文字）
 * ------------------------------------------------------------------ */

function makeTextTexture(text, bg = 0x6f4934, fg = 0xffe0a0, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  const toCss = (n) => '#' + n.toString(16).padStart(6, '0');
  ctx.fillStyle = toCss(bg);
  ctx.fillRect(0, 0, 512, 192);
  // ★描边与字号都要按「实际显示像素」定：牌面在标准档下约 70px 宽，
  //   10px 描边 + 96px 字会让四个字挤在中间发糊。招牌文字留出更小边距、加粗。
  const inset = opts.tight ? 7 : 14;
  ctx.strokeStyle = toCss(fg);
  ctx.lineWidth = opts.tight ? 6 : 10;
  ctx.strokeRect(inset, inset, 512 - inset * 2, 192 - inset * 2);
  ctx.fillStyle = toCss(fg);
  // 字宽随字数自适应：四个字用 104px，五个字降到 88px，避免贴边
  const n = [...String(text)].length;
  const size = opts.tight ? Math.min(112, Math.floor(430 / Math.max(1, n)) + 40) : 96;
  ctx.font = `bold ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 99);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function buildSignTexture(text) {
  return makeTextTexture(text);
}

export function buildSign(batch, x, z) {
  // 石脚 + 两根圆木柱
  batch.addCylinder(x, 0.02, z, 0.78, 0.72, 0.18, STONE, { sides: 10 });
  for (const s of [-1, 1]) {
    batch.addCylinder(x + s * 0.58, 0.12, z, 0.1, 0.085, 1.86, TIMBER, { sides: 7 });
    batch.addEllipsoid(x + s * 0.58, 2.0, z, 0.12, 0.09, 0.12, TIMBER_LIGHT, { seg: 7, rings: 5 });
  }
  // 板面：上下圆木压边
  batch.addBox(x, 1.62, z + 0.06, 1.7, 1.02, 0.18, 0x9c7045);
  for (const s of [-1, 1]) {
    batch.addCapsule(x, 1.62 + s * 0.48, z + 0.06, 0.08, 1.58, 0x7d5738, { axis: 'x', seg: 7 });
  }
  // 薄薄的绿檐：拱形压顶，和前后的木牌区分开
  batch.addBox(x, 2.2, z + 0.06, 1.78, 0.1, 0.5, 0x7b8f59);
  batch.addEllipsoid(x, 2.27, z + 0.06, 0.89, 0.13, 0.26, 0x91a66a, { seg: 10, rings: 5 });
  // 小铁钉
  for (const s of [-1, 1]) batch.addBox(x + s * 0.7, 1.95, z + 0.17, 0.05, 0.05, 0.03, IRON);
  addRectCollider(x, z, 1.9, 0.7);
  const tex = makeTextTexture('公告', 0x6f4934, 0xffe0a0);
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 0.56),
    new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
  );
  panel.position.set(x, 1.69, z + 0.2);
  panel.scale.set(1, 1, 1);
  return panel;
}


/* ------------------------------------------------------------------ *
 * 生活杂物
 *
 * ★为什么单独做这一组：房子和街具都"对"了，但广场还是像刚建成、没人住。
 *   吉卜力的村子是靠这些小东西撑起来的：门口的坛子、墙根的柴垛、随手靠着的扫帚。
 *   全是低面数的圆柱/椭圆，几十个加起来也就几千个顶点。
 * ------------------------------------------------------------------ */

/** 一小堆杂物：坛子 / 柴垛 / 木箱 / 麻袋 / 靠墙的扫帚，按 seed 决定摆哪几样 */
export function buildDoorClutter(batch, x, z, seed = 1, face = 1) {
  const r = (n) => hash01(seed * 13.7 + n * 7.1, seed * 5.3 + n * 3.9);
  const fx = x;
  const fz = z + face * (0.55 + r(1) * 0.28);

  // 坛子：收口圆台 + 一圈草绳
  batch.addCylinder(fx - 0.62, 0.02, fz, 0.17, 0.13, 0.34, 0xb07a52, { sides: 9 });
  batch.addCylinder(fx - 0.62, 0.30, fz, 0.13, 0.16, 0.10, 0xc08a5e, { sides: 9 });
  batch.addCylinder(fx - 0.62, 0.16, fz, 0.19, 0.19, 0.04, 0x8a6a44, { sides: 9 });
  // 坛口插的绿枝
  batch.addEllipsoid(fx - 0.62, 0.46, fz, 0.19, 0.16, 0.18, 0x6f9448, { seg: 8, rings: 5, lump: 0.35, seed: seed + 2 });

  // 柴垛：几根横放的小圆木
  const wood = [0x8a6240, 0x7b573a, 0x96704a];
  for (let i = 0; i < 4; i++) {
    const w = 0.34 + r(i + 3) * 0.12;
    batch.addCapsule(fx + 0.52, 0.10 + (i % 2) * 0.16, fz + (i - 1.5) * 0.13, 0.075, w,
      wood[i % 3], { axis: 'x', seg: 7 });
  }

  // 木箱：两只叠着，略微错开
  const cx = fx + 0.02;
  batch.addBox(cx, 0.16, fz - 0.42, 0.36, 0.30, 0.34, 0xa87c4f, 0.06);
  batch.addBox(cx + 0.05, 0.44, fz - 0.40, 0.28, 0.24, 0.27, 0xb98a58, -0.12);

  // 麻袋：压扁的球，口上用绳扎一道
  batch.addEllipsoid(fx - 0.14, 0.20, fz + 0.40, 0.19, 0.21, 0.17, 0xd2bb8e, { seg: 9, rings: 6, lump: 0.22, seed: seed + 5 });
  batch.addCylinder(fx - 0.14, 0.38, fz + 0.40, 0.07, 0.05, 0.07, 0x9a7b52, { sides: 6 });

  // 靠墙的扫帚：斜着的一根杆 + 一撮草
  if (r(9) > 0.35) {
    batch.addCylinder(fx + 0.30, 0.02, fz + 0.30, 0.022, 0.022, 1.15, 0x9a7248, { sides: 5 });
    batch.addEllipsoid(fx + 0.24, 0.10, fz + 0.28, 0.10, 0.12, 0.10, 0xc9a86a, { seg: 7, rings: 5, lump: 0.3, seed: seed + 8 });
  }
}

/** 一只猫：身子一个蛋、头一个小球、尾巴一根细圆柱，蹲着 */
export function buildCat(batch, x, z, rot = 0, hex = 0xc98f5e) {
  const dx = Math.cos(rot), dz = Math.sin(rot);
  batch.addEllipsoid(x, 0.105, z, 0.17, 0.10, 0.13, hex, { seg: 10, rings: 7, lump: 0.12, seed: 31 });
  batch.addEllipsoid(x + dx * 0.16, 0.155, z + dz * 0.16, 0.085, 0.08, 0.085, hex, { seg: 10, rings: 7 });
  // 耳朵
  batch.addEllipsoid(x + dx * 0.16 - dz * 0.05, 0.215, z + dz * 0.16 + dx * 0.05, 0.028, 0.038, 0.028, hex, { seg: 6, rings: 4 });
  batch.addEllipsoid(x + dx * 0.16 + dz * 0.05, 0.215, z + dz * 0.16 - dx * 0.05, 0.028, 0.038, 0.028, hex, { seg: 6, rings: 4 });
  // 尾巴：贴地卷过去
  batch.addCapsule(x - dx * 0.16, 0.075, z - dz * 0.16 + 0.10, 0.028, 0.22, hex, { axis: 'z', seg: 6 });
}

/* ------------------------------------------------------------------ *
 * 长椅 / 路灯 / 花箱 / 木箱 / 木桶 / 栅栏
 * ------------------------------------------------------------------ */

export function buildBench(batch, x, z, rot = 0) {
  const longX = Math.abs(Math.sin(rot)) < 0.5;   // 与旧版同一套朝向：rot=0 时长边沿 x
  const col = x > 10 ? 0x8f6a43 : 0xa97b4a;
  const light = x > 10 ? 0xb18a54 : 0xc3955b;
  const along = longX ? 'x' : 'z';
  const L = 1.72;
  const seatY = 0.66;
  const off = (a, p) => (longX ? [x + a, z + p] : [x + p, z + a]);
  blob(batch, x, z, longX ? 1.9 : 0.7, longX ? 0.7 : 1.9);

  // 座面：三根圆木条
  for (let i = -1; i <= 1; i++) {
    const [px, pz] = off(0, i * 0.17);
    batch.addCapsule(px, seatY, pz, 0.06, L - 0.12, light, { axis: along, seg: 7 });
  }
  // 靠背两根
  for (const y of [0.98, 1.2]) {
    const [px, pz] = off(0, -0.24);
    batch.addCapsule(px, y, pz, 0.055, L - 0.2, col, { axis: along, seg: 7 });
  }
  // 凳腿：圆木 + 铁脚
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      const [px, pz] = off(s * 0.72, t * 0.2);
      batch.addCylinder(px, 0.08, pz, 0.075, 0.065, 0.56, 0x675441, { sides: 7 });
      batch.addCylinder(px, 0.02, pz, 0.09, 0.08, 0.07, IRON, { sides: 6 });
    }
    // 靠背立柱
    const [bx, bz] = off(s * 0.76, -0.24);
    batch.addCylinder(bx, 0.6, bz, 0.055, 0.045, 0.66, 0x675441, { sides: 6 });
    // 扶手：前端一小段圆木
    const [ax, az] = off(s * 0.78, 0.06);
    batch.addCapsule(ax, 1.02, az, 0.05, 0.46, col, { axis: longX ? 'z' : 'x', seg: 6 });
    const [px, pz] = off(s * 0.78, 0.26);
    batch.addCylinder(px, seatY, pz, 0.045, 0.04, 0.34, 0x675441, { sides: 6 });
  }
  // 座面下的一根横撑
  const [rx, rz] = off(0, 0);
  batch.addCapsule(rx, 0.4, rz, 0.045, L - 0.4, TIMBER, { axis: along, seg: 6 });
  addRectCollider(x, z, longX ? 1.9 : 0.7, longX ? 0.7 : 1.9);
}

export function buildLamp(batch, glass, x, z, withLight = false) {
  // 八角石座
  batch.addCylinder(x, 0.02, z, 0.36, 0.32, 0.14, STONE, { sides: 8 });
  batch.addCylinder(x, 0.16, z, 0.3, 0.26, 0.12, mixHex(STONE, STONE_LIGHT, 0.4), { sides: 8 });
  // 铁灯柱：上细下粗
  batch.addCylinder(x, 0.28, z, 0.075, 0.055, 2.62, 0x5f5847, { sides: 8 });
  for (const y of [0.9, 1.9]) {
    batch.addCylinder(x, y, z, 0.1, 0.1, 0.07, IRON, { sides: 8 });
  }
  // 横担 + 挂钩
  batch.addCapsule(x, 2.93, z, 0.05, 0.44, IRON, { axis: 'x', seg: 6 });
  for (const s of [-1, 1]) batch.addCylinder(x + s * 0.22, 2.88, z, 0.025, 0.025, 0.1, IRON, { sides: 5 });
  // 灯笼：四角木骨 + 玻璃芯
  glass.addBox(x, 3.1, z, 0.36, 0.56, 0.36, 0xffd894);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      batch.addBox(x + sx * 0.2, 3.1, z + sz * 0.2, 0.055, 0.62, 0.055, 0x6c5943);
    }
  }
  batch.addBox(x, 2.78, z, 0.52, 0.07, 0.52, 0x6b5a45);
  batch.addBox(x, 3.42, z, 0.52, 0.07, 0.52, 0x6b5a45);
  // 四坡灯帽 + 宝顶
  batch.addCylinder(x, 3.46, z, 0.34, 0.28, 0.06, 0x6b5a45, { sides: 4, rotY: Math.PI / 4 });
  batch.addCylinder(x, 3.52, z, 0.28, 0.02, 0.26, 0x6e5b45, { sides: 4, rotY: Math.PI / 4 });
  batch.addCylinder(x, 3.78, z, 0.09, 0.02, 0.08, 0x5f5847, { sides: 6 });
  batch.addEllipsoid(x, 3.88, z, 0.075, 0.075, 0.075, 0xd8b56f, { seg: 7, rings: 5 });
  addRectCollider(x, z, 0.5, 0.5);
  if (withLight) {
    return new THREE.PointLight(0xffc875, 1.2, 5.5, 2);
  }
  return null;
}

export function buildCrate(batch, x, z, size = 0.75, rot = 0) {
  // 按 rot 旋转整只木箱的构图（旧版只转方块自身，横板还留在原方向）
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const at = (ox, oz) => [x + ox * cs - oz * sn, z + ox * sn + oz * cs];
  const box = (ox, oy, oz, sx, sy, sz, hex) => {
    const [px, pz] = at(ox, oz);
    batch.addBox(px, oy, pz, sx, sy, sz, hex, rot);
  };
  blob(batch, x, z, size, size);
  const h = size * 0.9;
  const y0 = 0.1;
  // 内胆 + 四面外贴的横板
  box(0, y0 + h / 2, 0, size * 0.92, h, size * 0.92, 0xa87546);
  for (const t of [0.22, 0.52, 0.82]) {
    box(0, y0 + h * t, size * 0.48, size * 0.9, h * 0.12, size * 0.05, 0xb9824e);
    box(size * 0.48, y0 + h * t, 0, size * 0.05, h * 0.12, size * 0.9, 0xb27d4a);
  }
  // 四角竖木
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(sx * size * 0.43, y0 + h / 2, sz * size * 0.43, size * 0.13, h * 1.03, size * 0.13, 0x8c603c);
    }
  }
  // 顶盖：两块板，留一道缝
  for (const s of [-1, 1]) {
    box(s * size * 0.22, y0 + h + 0.02, 0, size * 0.4, 0.08, size * 0.99, s > 0 ? 0xc18c51 : 0xb9834b);
  }
  // 吊牌 + 铁包角
  box(0, y0 + h * 0.55, size * 0.5, size * 0.2, size * 0.22, size * 0.02, 0xd1b06b);
  box(0, y0 + h * 0.55, size * 0.52, size * 0.08, size * 0.09, size * 0.012, 0x6c6254);
  for (const sx of [-1, 1]) box(sx * size * 0.43, y0 + 0.03, size * 0.44, size * 0.15, 0.06, size * 0.06, 0x5e5347);
  addRectCollider(x, z, size + 0.1, size + 0.1, rot);
}

/** 木桶：鼓着肚子的桶身（一圈竖条木板）+ 三道铁箍 */
export function buildBarrel(batch, x, z) {
  blob(batch, x, z, 0.66, 0.66);
  const y0 = 0.04;
  const h = 0.82;
  const r0 = 0.29;
  const bulge = 0.065;
  const rad = (v) => r0 + bulge * Math.sin(Math.PI * v);
  const staveC = [0x9b6a42, 0xa8744a, 0x8f6039, 0xa16f44];
  addSkin(batch, (u, v) => {
    const a = u * Math.PI * 2;
    const r = rad(v);
    return [x + Math.cos(a) * r, y0 + h * v, z + Math.sin(a) * r];
  }, 14, 5, (u, v) => shadeHex(staveC[Math.floor(u * 8) % 4], 0.9 + v * 0.12), true);
  // 桶盖 / 桶底
  batch.addCylinder(x, y0 + h, z, r0 - 0.01, r0 - 0.03, 0.05, 0xbd8c54, { sides: 12 });
  batch.addCylinder(x, y0 - 0.03, z, r0 + 0.005, r0 + 0.005, 0.06, 0x7a5335, { sides: 12 });
  for (const t of [0.18, 0.5, 0.82]) {
    batch.addCylinder(x, y0 + h * t - 0.035, z, rad(t) + 0.016, rad(t) + 0.016, 0.07, IRON, { sides: 12 });
  }
  addRectCollider(x, z, 0.72, 0.72);
}

export function buildFence(batch, x1, z1, x2, z2, n) {
  const axisX = Math.abs(x2 - x1) > Math.abs(z2 - z1);
  const len = Math.abs(axisX ? x2 - x1 : z2 - z1);
  const seg = Math.max(1, n);
  // 圆木柱：高矮略有出入，是一根根栽下去的
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const x = x1 + (x2 - x1) * t;
    const z = z1 + (z2 - z1) * t;
    const h = 1.24 + Math.sin(i * 2.3) * 0.06;
    batch.addCylinder(x, 0.02, z, 0.1, 0.085, h, 0x8a6544, { sides: 7 });
    batch.addEllipsoid(x, h + 0.04, z, 0.105, 0.07, 0.105, 0xb38a56, { seg: 7, rings: 4 });
  }
  // 两道圆木横杆
  const cx = (x1 + x2) / 2;
  const cz = (z1 + z2) / 2;
  for (const y of [0.52, 0.94]) {
    batch.addCapsule(cx, y, cz, 0.055, Math.max(0.12, len - 0.08), 0xb48a56,
      { axis: axisX ? 'x' : 'z', seg: 7 });
  }
  addRectCollider(cx, cz, axisX ? len : 0.3, axisX ? 0.3 : len);
}

/** 花箱：厚木槽 + 四个小柱脚 + 一丛小花 */
export function buildPlanter(batch, x, z, w, d, rng, flowerColor) {
  blob(batch, x, z, w, d);
  // 槽身：四面外鼓的木板，转角用小方柱包住
  batch.addBox(x, 0.17, z, w - 0.12, 0.3, d - 0.12, 0x866244);
  batch.addBox(x, 0.18, z, w + 0.04, 0.24, d + 0.04, 0x9c7449);
  batch.addBox(x, 0.33, z, w - 0.22, 0.06, d - 0.22, 0x66523d);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = x + sx * (w / 2 - 0.04);
      const pz = z + sz * (d / 2 - 0.04);
      batch.addCylinder(px, 0.02, pz, 0.075, 0.065, 0.36, 0x7a5a3d, { sides: 6 });
      batch.addEllipsoid(px, 0.4, pz, 0.085, 0.05, 0.085, 0xa47a4e, { seg: 6, rings: 4 });
    }
  }
  // 花：茎 + 花团 + 两片叶，数量按面积，但封顶 8 株
  const count = Math.max(3, Math.min(8, Math.floor(w * d * 4)));
  for (let i = 0; i < count; i++) {
    const fx = x + (rng() - 0.5) * (w - 0.34);
    const fz = z + (rng() - 0.5) * (d - 0.3);
    const h = 0.26 + rng() * 0.16;
    const col = i === 0 ? flowerColor : [0xf1bd58, 0xe88783, 0xb39aca][i % 3];
    batch.addCylinder(fx, 0.34, fz, 0.02, 0.014, h, LEAF_DARK, { sides: 5 });
    batch.addEllipsoid(fx, 0.35 + h + 0.05, fz, 0.095, 0.085, 0.095, col, { seg: 6, rings: 5 });
    batch.addEllipsoid(fx, 0.37 + h + 0.12, fz, 0.04, 0.035, 0.04, 0xfdf2cf, { seg: 5, rings: 4 });
    batch.addEllipsoid(fx + 0.1, 0.38 + h * 0.5, fz + 0.03, 0.1, 0.032, 0.06, LEAF_LIGHT, { seg: 5, rings: 4 });
    batch.addEllipsoid(fx - 0.09, 0.36 + h * 0.38, fz - 0.04, 0.09, 0.03, 0.055, LEAF_DARK, { seg: 5, rings: 4 });
  }
  addRectCollider(x, z, w, d);
}

export { makeTextTexture };
