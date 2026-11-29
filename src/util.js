import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 * 数学小工具
 * ------------------------------------------------------------------ */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

/** 与帧率无关的平滑跟随 */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 确定性伪随机（同一格子永远同一个值），用于地块颜色变化 */
export function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** 可复现的随机数发生器 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 取两个角度之间的最短差 */
export function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function dampAngle(a, b, lambda, dt) {
  return a + angleDelta(a, b) * (1 - Math.exp(-lambda * dt));
}

/* ------------------------------------------------------------------ *
 * MeshBatch：把成千上万个小方块合并成一次 draw call。
 * 每个方块写入 24 个顶点 + 36 个索引，并带顶点色。
 * ------------------------------------------------------------------ */

const _boxGeo = new THREE.BoxGeometry(1, 1, 1);
const _boxPos = _boxGeo.getAttribute('position').array;
const _boxNor = _boxGeo.getAttribute('normal').array;
const _boxIdx = _boxGeo.getIndex().array;

const _m4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scaleV = new THREE.Vector3();
const _posV = new THREE.Vector3();
const _normalM = new THREE.Matrix3();
const _tmpN = new THREE.Vector3();
const _color = new THREE.Color();

export class MeshBatch {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.idx = [];
    this.vertCount = 0;
  }

  get isEmpty() {
    return this.vertCount === 0;
  }

  /** 颜色统一按 sRGB 写入（THREE 会自动转到线性工作空间） */
  _pushColor(hex) {
    _color.setHex(hex);
    const { r, g, b } = _color;
    for (let i = 0; i < 24; i++) this.col.push(r, g, b);
  }

  /**
   * 追加一个长方体
   * @param {number} cx 中心 x
   * @param {number} cy 中心 y
   * @param {number} cz 中心 z
   * @param {number} sx 宽 (x)
   * @param {number} sy 高 (y)
   * @param {number} sz 深 (z)
   * @param {number} hex 颜色
   * @param {number} rotY 绕 y 轴旋转
   */
  addBox(cx, cy, cz, sx, sy, sz, hex, rotY = 0) {
    _posV.set(cx, cy, cz);
    _euler.set(0, rotY, 0);
    _quat.setFromEuler(_euler);
    _scaleV.set(sx, sy, sz);
    _m4.compose(_posV, _quat, _scaleV);
    _normalM.getNormalMatrix(_m4);

    const base = this.vertCount;
    _color.setHex(hex);
    const cr = _color.r, cg = _color.g, cb = _color.b;
    for (let i = 0; i < 24; i++) {
      const x = _boxPos[i * 3];
      const y = _boxPos[i * 3 + 1];
      const z = _boxPos[i * 3 + 2];
      _posV.set(x, y, z).applyMatrix4(_m4);
      this.pos.push(_posV.x, _posV.y, _posV.z);

      _tmpN.set(_boxNor[i * 3], _boxNor[i * 3 + 1], _boxNor[i * 3 + 2]).applyMatrix3(_normalM).normalize();
      this.nor.push(_tmpN.x, _tmpN.y, _tmpN.z);

      this.col.push(cr, cg, cb);
    }
    for (let i = 0; i < _boxIdx.length; i++) this.idx.push(base + _boxIdx[i]);
    this.vertCount += 24;
    return this;
  }

  /** 底部在 y 上的方块（更好摆放） */
  addBoxAt(x, yBase, z, sx, sy, sz, hex, rotY = 0) {
    return this.addBox(x, yBase + sy / 2, z, sx, sy, sz, hex, rotY);
  }

  /* ------------------------------------------------------------------ *
   * 圆润的几何（绘本风）
   *
   * ★为什么要有这一组：原来整个镇子只有 addBox 一种语言，
   *   屋顶是「一层层往里收的方块」、树冠是「几块方块叠起来」，
   *   出来就是体素/低多边形。吉卜力的形是圆的：树冠是几团球、
   *   屋顶是一条弧、树干是圆台、灯柱是圆柱。
   *   这些方法都只往同一份顶点缓冲里追加，所以画风变了，draw call 不变。
   * ------------------------------------------------------------------ */

  /**
   * 追加任意 BufferGeometry（带法线；有索引就用索引）。
   * @param {THREE.BufferGeometry} geo
   * @param {THREE.Matrix4} matrix
   * @param {number} hex
   */
  addGeometry(geo, matrix, hex) {
    const posAttr = geo.getAttribute('position');
    const norAttr = geo.getAttribute('normal');
    const index = geo.getIndex();
    const base = this.vertCount;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    _color.setHex(hex);
    const cr = _color.r, cg = _color.g, cb = _color.b;

    for (let i = 0; i < posAttr.count; i++) {
      _posV.fromBufferAttribute(posAttr, i).applyMatrix4(matrix);
      this.pos.push(_posV.x, _posV.y, _posV.z);
      if (norAttr) {
        _tmpN.fromBufferAttribute(norAttr, i).applyMatrix3(nm).normalize();
      } else {
        _tmpN.set(0, 1, 0);
      }
      this.nor.push(_tmpN.x, _tmpN.y, _tmpN.z);
      this.col.push(cr, cg, cb);
    }
    if (index) {
      for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    } else {
      for (let i = 0; i < posAttr.count; i++) this.idx.push(base + i);
    }
    this.vertCount += posAttr.count;
    return this;
  }

  /**
   * 椭球（树冠的一团、角色的头、鸡的身体）。
   * @param {object} [opts] seg/rings 细分；lump 把表面揉皱（0~0.4）；seed 揉皱的种子
   */
  addEllipsoid(cx, cy, cz, rx, ry, rz, hex, opts = {}) {
    const { seg = 12, rings = 8, rotY = 0, lump = 0, seed = 1 } = opts;
    const geo = new THREE.SphereGeometry(1, seg, rings);
    if (lump > 0) {
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        // 方向向量哈希 → 半径缩放，做出"叶子团"的边缘
        const h = Math.sin(x * 12.9898 * seed + y * 78.233 + z * 37.719 * seed) * 43758.5453;
        const k = 1 + lump * ((h - Math.floor(h)) - 0.5) * 2;
        p.setXYZ(i, x * k, y * k, z * k);
      }
      geo.computeVertexNormals();
    }
    _posV.set(cx, cy, cz);
    _euler.set(0, rotY, 0);
    _quat.setFromEuler(_euler);
    _scaleV.set(rx, ry, rz);
    _m4.compose(_posV, _quat, _scaleV);
    return this.addGeometry(geo, _m4, hex);
  }

  /**
   * 圆台/圆柱（树干、灯柱、木桶、柱子）。
   * @param {number} yBase 底面 y
   */
  addCylinder(cx, yBase, cz, rBottom, rTop, height, hex, opts = {}) {
    const { sides = 10, rotY = 0 } = opts;
    const geo = new THREE.CylinderGeometry(rTop, rBottom, height, sides, 1, false);
    _posV.set(cx, yBase + height / 2, cz);
    _euler.set(0, rotY, 0);
    _quat.setFromEuler(_euler);
    _scaleV.set(1, 1, 1);
    _m4.compose(_posV, _quat, _scaleV);
    return this.addGeometry(geo, _m4, hex);
  }

  /**
   * 胶囊（角色的身体、鸡的脖子、圆润的横杆）。
   * @param {'y'|'x'|'z'} axis 长轴方向
   */
  addCapsule(cx, cy, cz, radius, length, hex, opts = {}) {
    const { axis = 'y', seg = 10, rotY = 0 } = opts;
    const geo = new THREE.CapsuleGeometry(radius, length, 4, seg);
    _posV.set(cx, cy, cz);
    _euler.set(
      axis === 'x' ? 0 : axis === 'z' ? Math.PI / 2 : 0,
      rotY,
      axis === 'x' ? Math.PI / 2 : 0,
    );
    _quat.setFromEuler(_euler);
    _scaleV.set(1, 1, 1);
    _m4.compose(_posV, _quat, _scaleV);
    return this.addGeometry(geo, _m4, hex);
  }

  /**
   * 自由曲面网格。fn(u, v) 返回 [x, y, z]，u/v 都在 0~1。
   * 用来做「一条弧线的屋面」「鼓起来的山坡」这类 addBox 拼不出来的东西。
   * @param {(u:number, v:number) => [number,number,number]} fn
   * @param {number} nu 横向分段
   * @param {number} nv 纵向分段
   * @param {number|((u:number,v:number)=>number)} hex 颜色或取色函数
   * @param {boolean} [flip] 反向（从下面看是正面时用）
   */
  addSurface(fn, nu, nv, hex, flip = false) {
    const base = this.vertCount;
    const pts = [];
    for (let iv = 0; iv <= nv; iv++) {
      const row = [];
      for (let iu = 0; iu <= nu; iu++) {
        row.push(fn(iu / nu, iv / nv));
      }
      pts.push(row);
    }
    const colorAt = typeof hex === 'function' ? hex : () => hex;
    for (let iv = 0; iv <= nv; iv++) {
      for (let iu = 0; iu <= nu; iu++) {
        const p = pts[iv][iu];
        // 法线用邻点的叉积近似
        const du = pts[iv][Math.min(iu + 1, nu)];
        const dv = pts[Math.min(iv + 1, nv)][iu];
        const ax = du[0] - p[0], ay = du[1] - p[1], az = du[2] - p[2];
        const bx = dv[0] - p[0], by = dv[1] - p[1], bz = dv[2] - p[2];
        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        if (flip) { nx = -nx; ny = -ny; nz = -nz; }
        _color.setHex(colorAt(iu / nu, iv / nv));
        this.pos.push(p[0], p[1], p[2]);
        this.nor.push(nx, ny, nz);
        this.col.push(_color.r, _color.g, _color.b);
      }
    }
    for (let iv = 0; iv < nv; iv++) {
      for (let iu = 0; iu < nu; iu++) {
        const a = base + iv * (nu + 1) + iu;
        const b = a + 1;
        const c = a + (nu + 1);
        const d = c + 1;
        if (flip) { this.idx.push(a, b, d, a, d, c); }
        else { this.idx.push(a, d, b, a, c, d); }
      }
    }
    this.vertCount += (nu + 1) * (nv + 1);
    return this;
  }

  /**
   * 追加一个棱柱（圆柱近似），用于灯柱、木桶、树干等
   * @param {number} cx 中心 x
   * @param {number} yBase 底面 y
   * @param {number} cz 中心 z
   * @param {number} radius 半径
   * @param {number} height 高
   * @param {number} sides 边数
   * @param {number} hex 颜色
   * @param {number} rotY 旋转
   * @param {number} [topR] 顶部半径（可做成圆台）
   */
  addPrism(cx, yBase, cz, radius, height, sides, hex, rotY = 0, topR = radius) {
    const base = this.vertCount;
    const top = yBase + height;
    _color.setHex(hex);
    const r = _color.r, g = _color.g, b = _color.b;

    const ring = [];
    for (let i = 0; i < sides; i++) {
      const a = rotY + (i / sides) * Math.PI * 2;
      ring.push([Math.cos(a), Math.sin(a)]);
    }

    // 侧面
    for (let i = 0; i < sides; i++) {
      const [c0, s0] = ring[i];
      const [c1, s1] = ring[(i + 1) % sides];
      const ax = cx + c0 * radius, az = cz + s0 * radius;
      const bx = cx + c1 * radius, bz = cz + s1 * radius;
      const tx = cx + c0 * topR, tz = cz + s0 * topR;
      const ux = cx + c1 * topR, uz = cz + s1 * topR;
      const nx = (c0 + c1) / 2, nz = (s0 + s1) / 2;
      const nl = Math.hypot(nx, nz) || 1;
      // 顶点按「出外面」的绕序排（a → 上沿 → b），否则法线朝里、侧面会被背面剔除
      const verts = [
        [ax, yBase, az], [ux, top, uz], [bx, yBase, bz],
        [ax, yBase, az], [tx, top, tz], [ux, top, uz],
      ];
      const sideBase = this.vertCount;
      for (const v of verts) {
        this.pos.push(v[0], v[1], v[2]);
        this.nor.push(nx / nl, 0, nz / nl);
        this.col.push(r, g, b);
      }
      this.vertCount += 6;
      // 侧面这 6 个顶点之前从不进索引 → 整个侧面根本不渲染（本函数暂时没人调用，别留着咬人）
      for (let k = 0; k < 6; k++) this.idx.push(sideBase + k);
    }

    // 顶面 / 底面
    for (const isTop of [true, false]) {
      const y = isTop ? top : yBase;
      const rr = isTop ? topR : radius;
      const ny = isTop ? 1 : -1;
      const centerIdx = this.vertCount;
      this.pos.push(cx, y, cz);
      this.nor.push(0, ny, 0);
      this.col.push(r, g, b);
      this.vertCount += 1;
      for (let i = 0; i < sides; i++) {
        const a0 = rotY + (i / sides) * Math.PI * 2;
        const a1 = rotY + ((i + 1) / sides) * Math.PI * 2;
        this.pos.push(cx + Math.cos(a0) * rr, y, cz + Math.sin(a0) * rr);
        this.pos.push(cx + Math.cos(a1) * rr, y, cz + Math.sin(a1) * rr);
        this.nor.push(0, ny, 0, 0, ny, 0);
        this.col.push(r, g, b, r, g, b);
        this.vertCount += 2;
        if (isTop) this.idx.push(centerIdx, centerIdx + 1 + i * 2, centerIdx + 2 + i * 2);
        else this.idx.push(centerIdx, centerIdx + 2 + i * 2, centerIdx + 1 + i * 2);
      }
    }
    return this;
  }

  /** 生成 BufferGeometry */
  buildGeometry() {
    const geo = new THREE.BufferGeometry();
    /* ★法线兜底：任何一个退化三角形（叉积为 0）都会让 normalize() 出 NaN，
       Lambert 拿到 NaN 就整片画成纯黑——屋顶檐口那圈黑边、屋檐下的黑块都是这个。
       在这里统一把它们换成朝上的法线，比在每个 builder 里各写一遍可靠。 */
    for (let i = 0; i < this.nor.length; i += 3) {
      const x = this.nor[i], y = this.nor[i + 1], z = this.nor[i + 2];
      if (!(Math.hypot(x, y, z) > 0.5)) {
        this.nor[i] = 0; this.nor[i + 1] = 1; this.nor[i + 2] = 0;
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }

  /** 生成 Mesh */
  build(material) {
    return new THREE.Mesh(this.buildGeometry(), material);
  }
}

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

/** 用 canvas 画一张竖向渐变的天空贴图，省去外部素材 */
export function makeSkyTexture(colors) {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  colors.forEach(([stop, color]) => grad.addColorStop(stop, color));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** 圆形柔光贴图（用于花粉 / 萤火虫粒子） */
export function makeGlowTexture(size = 64) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,246,220,0.75)');
  grad.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 点到折线的最短距离 */
export function distToPolyline(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    let t = 0;
    if (lenSq > 1e-6) t = clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1);
    const px = ax + dx * t, pz = az + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}
