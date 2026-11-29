import * as THREE from 'three';
import { MeshBatch } from './util.js';
import { STATUS } from './hub.js';
import { isWalkable, groundHeight } from './collision.js';
import { MAP, isOnBridge } from './config.js';

/* ------------------------------------------------------------------ *
 * 探针小鸡：一只鸡 = 一台服务器
 * 体型控制在小镇里不突兀（站高约 0.6，约玩家的 1/3）
 * ------------------------------------------------------------------ */

const PALETTES = [
  { body: 0xf5f0e6, wing: 0xe6dfd2, tail: 0xd8cfc0 }, // 白羽
  { body: 0xb5793a, wing: 0xa3682c, tail: 0x8a5522 }, // 黄褐
  { body: 0x4a4740, wing: 0x3a3833, tail: 0x2e2c28 }, // 乌骨
  { body: 0xe0b34a, wing: 0xd0a038, tail: 0xb98a2c }, // 油鸡金
  { body: 0x9b7a5e, wing: 0x8a6a52, tail: 0x74573f }, // 麻鸡
];
const COMB = 0xc93434;
const BEAK = 0xd98a2b;
const LEG = 0xd9a441;
const EYE = 0x2b2622;

/* 自动生成点位的间距约束（超出手工点位时用）：
   SLOT_MIN_GAP = 卡宽 6.0 —— 比这更近的两点，屏上必有一张卡被防叠收成状态点；
   FLOOR 是塞不下时的放宽底线，避免机器多时把鸡挤到地图角落重叠。 */
const SLOT_MIN_GAP = 6.0;
const SLOT_MIN_GAP_FLOOR = 4.0;
// 抽到的点不够远时，先重抽几个候选再考虑放宽全局下限（见 buildSlots）
const REROLL = 6;

/** 小鸡的固定落脚点：分布在镇子各处，互不拥挤（相邻点间距 ≥ 6.6 = 一张紧凑卡的宽度，
    否则头顶卡片天然叠在一起——「防叠」逻辑只有在点位本身够散时才成立） */
export const CHICKEN_SLOTS = [
  { x: -4.8, z: -5.6, r: 1.8 },   // 广场西南草地
  { x: -12.8, z: -12.5, r: 1.6 }, // 面包房南侧草地
  { x: 4.8, z: -3.2, r: 1.6 },    // 蓝顶小屋北侧
  { x: -5.6, z: 10.8, r: 1.7 },   // 青瓦人家与菜园之间
  { x: -1.4, z: 16.6, r: 1.6 },   // 菜园门口的土路旁
  { x: 7.2, z: 6.8, r: 1.5 },     // 河边草地（桥西）
  { x: 16.8, z: -9.0, r: 1.5 },   // 桥东土路旁
  { x: 22.7, z: -15.3, r: 1.6 },  // 东南树林边
  { x: 16.2, z: 5.9, r: 1.6 },    // 野餐草地旁
  { x: 23.25, z: 0, r: 1.4 },     // 东边林间（1.8.7 重铺后原 25.2/2.6 落在树里）
];

/* ------------------------------------------------------------------ *
 * 按 group 分街（40 台以上才真正用得上）
 *
 * 每台机器在 hub 里可以挂一个 group（如「港区」「欧洲」「家宽」）。原来这个字段被
 * 并进 role 当备注文案用掉了，等于结构信息丢掉——几十台机器全按「谁先到谁先占位」
 * 撒在图上，访客没法从空间上读出「这几台是一组的」。
 *
 * 现在：**一组机器占一条横向街道**，组内沿街均分。同组的鸡挨着，不同组分带。
 * 组数超过 5 个时超出部分并到最短的那条街上（地图横向只有这么宽，再分就挤成一团）。
 * ------------------------------------------------------------------ */

/**
 * @param {Array<{group:string}>} servers 已按「首次出现顺序」排好的服务器
 * @returns {Array<{x:number,z:number,gen:boolean,group:string}|null>}
 *   下标即槽位号；null 表示这条再也塞不下（调用方回落）
 */
export function buildStreetSlots(servers) {
  const groups = [];
  const byGroup = new Map();
  for (const s of servers) {
    const g = (s.group && String(s.group).trim()) || '';
    if (!byGroup.has(g)) { byGroup.set(g, []); groups.push(g); }
    byGroup.get(g).push(s);
  }
  // 组太多时把尾巴并进最短的一条街
  const MAX_BANDS = 5;
  let order = groups.slice().sort((a, b) => byGroup.get(b).length - byGroup.get(a).length);
  if (order.length > MAX_BANDS) {
    const keep = order.slice(0, MAX_BANDS);
    const tail = order.slice(MAX_BANDS);
    for (const g of tail) {
      const shortest = keep.reduce((a, b) => (byGroup.get(b).length < byGroup.get(a).length ? b : a), keep[0]);
      byGroup.set(shortest, byGroup.get(shortest).concat(byGroup.get(g)));
    }
    order = keep;
  }

  const slots = [];
  const bands = order.length;
  const x0 = MAP.x1 + 1.6;
  const x1 = MAP.x2 - 1.6;
  const zTop = MAP.z1 + 2.2;
  const zBottom = MAP.z2 - 2.2;

  order.forEach((g, b) => {
    const list = byGroup.get(g);
    const n = list.length;
    const t = bands === 1 ? 0.5 : b / (bands - 1);
    const baseZ = zTop + (zBottom - zTop) * t;
    // 街道沿 x 均分；机器多到挤不下就拆成多行（行间 z 偏移）
    const span = x1 - x0;
    /* ★原来写的是 Math.min(a, Math.max(1.5, a)) —— 对任意 a 都等于 a，
       是彻底的恒等式，「最小间距 1.5」从未生效：40 台时 step=1.33、60 台时 0.88，
       鸡会叠成一坨。这里改成真正的下限，并在放不下时按行数拆分。 */
    const MIN_STEP = 1.5;
    let rows = 1;
    while (rows < 12 && span / Math.max(1, Math.ceil(n / rows) - 1) < MIN_STEP) rows++;
    const perRow = Math.ceil(n / rows);
    const step = perRow > 1 ? Math.max(MIN_STEP, span / (perRow - 1)) : 0;
    const rowGap = 1.55;   // 行距略大于最小间距，避免多行之间又挤在一起
    const totalW = step * (perRow - 1);
    const startX = x0 + (span - totalW) / 2;
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      let x = perRow === 1 ? (x0 + x1) / 2 : startX + step * col;
      let z = baseZ + (row - (rows - 1) / 2) * rowGap;
      // 撞河/撞建筑就沿街往两侧挪，别把鸡塞进墙里
      let ok = false;
      for (let k = 0; k < 12 && !ok; k++) {
        const probeX = x + (k % 2 ? 1 : -1) * Math.floor((k + 1) / 2) * 0.55;
        const probeZ = z + (k % 4 >= 2 ? 0.7 : -0.7);
        if (isWalkable(probeX, probeZ, 0.85)) { x = probeX; z = probeZ; ok = true; }
      }
      if (!ok) { slots.push(null); continue; }   // 这条街这个位置实在站不下
      slots.push({ x, z, gen: true, group: g, id: list[i].id });
    }
  });
  return slots;
}

/** 每个槽位属于哪条街（验收用：算组内/组间距离） */
export function slotGroupOf(slot) {
  return slot && slot.group !== undefined ? slot.group : null;
}

/**
 * 按服务器数量备好落脚点：前 10 个是手工点位；超出的在**整张地图**里做
 * 「最远点采样」——每只新鸡都落在离已有全部点位最远的候选点上，
 * 天然铺满全图、不会挤成一圈（数量少时也一样散得开）。
 * 没有 group（或只有一组）时走这条；见 buildStreetSlots 的分街版本。
 */
export function buildSlots(count) {
  const slots = CHICKEN_SLOTS.slice(0, Math.min(count, CHICKEN_SLOTS.length));
  if (count <= slots.length) return slots;
  let seed = 20261118;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // 每个新点位试多少个候选：谁离大家最远选谁。
  // 1.8.15 起河判定带上了半径（河岸不能站），候选比之前少，前 48 个点要用更多候选才稳得住
  // 「40 台以内 ≥6.0」；之后间距本来就要逐级放宽，用 96 个就够（不必为 200 台白付 300 万次距离）。
  // ★按 slots.length 取值，前缀依旧稳定：前 N 个点与 buildSlots(N) 完全一致。
  const CAND = slots.length < 48 ? 320 : 96;
  // 生成点位之间的最小间距：一张卡宽（6.0）。两点挨得比卡还近，屏上必有一张被收成
  // 状态点（卡片防叠是 6.6），跟「每个点都够散」的承诺不一致。机器太多、地图塞不下
  // 时按 6% 逐级放宽到 4.0（60 台那种密度下 6.0 已不可能），宁可略挤也别把鸡甩到地图角落重叠。
  let minGap = SLOT_MIN_GAP;
  let guard = 0;

  /** 在整张地图上抽 CAND 个候选，返回「离已有全部点位最远」的那个（平方距离比较） */
  const sampleBest = () => {
    let best = null;
    let bestD2 = -1;
    for (let t = 0; t < CAND; t++) {
      // 候选框从当前地图推：1.8.7 把镇子放大后，写死的 ±19/±16 只盖住中间 70%×66%
      const x = MAP.x1 + 1.4 + rand() * (MAP.x2 - MAP.x1 - 2.8);
      const z = MAP.z1 + 1.4 + rand() * (MAP.z2 - MAP.z1 - 2.8);
      if (!isWalkable(x, z, 0.85)) continue;   // 留足净空：漫游半径内别撞墙/进水
      let dmin2 = Infinity;
      for (const s of slots) {
        const ddx = s.x - x;
        const ddz = s.z - z;
        const dd = ddx * ddx + ddz * ddz;
        if (dd < dmin2) dmin2 = dd;
      }
      if (dmin2 > bestD2) { bestD2 = dmin2; best = { x, z }; }
    }
    return best ? { ...best, d2: bestD2 } : null;
  };

  while (slots.length < count && guard < 4000) {
    guard++;
    let pick = sampleBest();
    if (!pick) break;                     // 候选全不可走（几乎不会发生）
    // 不够远就**先重抽**，抽满 REROLL 次还不行才放宽全局下限。
    // 以前是「抽一摊 → 不够远 → minGap *= 0.94」，一次运气不好就永久降档，
    // 后面所有点都按放宽后的标准铺，40 台的 6.0 承诺直接落空。
    for (let r = 0; r < REROLL && pick.d2 < minGap * minGap; r++) {
      const again = sampleBest();
      if (!again) break;
      if (again.d2 > pick.d2) pick = again;
    }
    if (pick.d2 < minGap * minGap && minGap > SLOT_MIN_GAP_FLOOR) {
      minGap = Math.max(SLOT_MIN_GAP_FLOOR, minGap * 0.94);
      continue;                           // 重抽也塞不下：放宽下限，这一轮不算数
    }
    // 已经放到最松还是塞不下：只能收下这个最近的点，机器总得有地方站
    slots.push({ x: +pick.x.toFixed(2), z: +pick.z.toFixed(2), r: 1.0, gen: true });
  }
  return slots;
}

function part(batch, shade, material) {
  const mesh = batch.build(material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* ------------------------------------------------------------------ *
 * 圆润的小鸡：蛋形身体 + 球头 + 圆锥喙 + 一片扇形尾羽
 *
 * ★为什么不再用方块：方块鸡看起来像「贴了张鸡的贴图」，而吉卜力的动物
 *   是「几团面团捏出来的」：胸腹两团叠成蛋形、尾羽是五片压扁的椭球扇开、
 *   腿细到几乎只剩影子。轮廓圆了，才和镇里圆润的树冠、屋脊是一套语言。
 * ★所有部件仍然合并在原来的六个网格里（身体/两翼/头/两腿/光环/影子），
 *   动画只转原来的 head / wing / leg 引用，ChickenHerd 不用改。
 * ------------------------------------------------------------------ */

const _featherGeo = new Map();
function chickenSphere(seg, rings) {
  const key = `${seg}:${rings}`;
  let g = _featherGeo.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, seg, rings);
    _featherGeo.set(key, g);
  }
  return g;
}

const _cm4 = new THREE.Matrix4();
const _cpos = new THREE.Vector3();
const _cquat = new THREE.Quaternion();
const _ceuler = new THREE.Euler();
const _cscale = new THREE.Vector3();

/** 任意朝向的椭球：尾羽要后仰、脚趾要往两侧撇，addEllipsoid 的 rotY 不够用 */
function chickenBall(batch, cx, cy, cz, sx, sy, sz, hex, rx = 0, ry = 0, rz = 0, seg = 12, rings = 8) {
  _cpos.set(cx, cy, cz);
  _ceuler.set(rx, ry, rz);
  _cquat.setFromEuler(_ceuler);
  _cscale.set(sx, sy, sz);
  _cm4.compose(_cpos, _cquat, _cscale);
  batch.addGeometry(chickenSphere(seg, rings), _cm4, hex);
}

/** 圆锥（喙）：ConeGeometry 默认尖朝 +y，绕 x 转 90° 让它朝 +z */
function chickenCone(batch, cx, cy, cz, radius, height, hex, rotX = Math.PI / 2, sides = 10) {
  _cpos.set(cx, cy, cz);
  _ceuler.set(rotX, 0, 0);
  _cquat.setFromEuler(_ceuler);
  _cscale.set(1, 1, 1);
  _cm4.compose(_cpos, _cquat, _cscale);
  batch.addGeometry(new THREE.ConeGeometry(radius, height, sides, 1), _cm4, hex);
}

/**
 * 造一只小鸡（本地坐标：脚底 y=0，正面朝 +z）
 * @returns {{ root: THREE.Group, head: THREE.Group, leftLeg: THREE.Group, rightLeg: THREE.Group,
 *             leftWing: THREE.Mesh, rightWing: THREE.Mesh, ring: THREE.Mesh, height: number }}
 */
export function buildChicken(material, paletteIndex = 0, scale = 0.85) {
  const pal = PALETTES[Math.abs(paletteIndex) % PALETTES.length];
  const root = new THREE.Group();

  // ---- 身体 ----
  const bodyBatch = new MeshBatch();
  // 胸腹两团：后团高一点、前团低一点，叠出来才是「头重脚轻」的蛋，
  // 单放一颗球只会像颗蛋，看不出是只鸟
  chickenBall(bodyBatch, 0, 0.335, -0.02, 0.235, 0.245, 0.255, pal.body, 0, 0, 0, 13, 9);
  chickenBall(bodyBatch, 0, 0.29, 0.075, 0.195, 0.20, 0.195, pal.body, 0, 0, 0, 13, 9);
  // 腹部压深一档，羽毛的层次靠这点明度差，不靠贴图
  chickenBall(bodyBatch, 0, 0.205, 0.055, 0.165, 0.115, 0.155, pal.wing, 0, 0, 0, 12, 8);
  // 尾根一团，把五片尾羽的根部收干净
  chickenBall(bodyBatch, 0, 0.43, -0.205, 0.105, 0.105, 0.09, pal.tail, 0, 0, 0, 10, 8);
  // 尾羽：五片压扁的椭球扇开。★鸡的辨识度一半在翘起的尾扇上，
  // 所以这是全身唯一「薄」的部件，别的都保持面团一样的厚度
  for (let i = 0; i < 5; i++) {
    const t = i - 2;
    chickenBall(
      bodyBatch,
      t * 0.052, 0.50 + (0.06 - Math.abs(t) * 0.012), -0.265 - Math.abs(t) * 0.012,
      0.032, 0.125 - Math.abs(t) * 0.008, 0.048,
      pal.tail,
      -0.92, 0, -t * 0.22, 10, 7,
    );
  }
  const body = part(bodyBatch, pal, material);
  root.add(body);

  // ---- 翅膀 ----
  const wingBatch = new MeshBatch();
  chickenBall(wingBatch, 0, 0, 0, 0.05, 0.13, 0.19, pal.wing, 0, 0, 0, 10, 8);
  chickenBall(wingBatch, 0, -0.09, 0.045, 0.032, 0.07, 0.10, pal.tail, 0, 0, 0, 10, 7);
  const wingGeo = wingBatch.buildGeometry();
  const leftWing = new THREE.Mesh(wingGeo, material);
  const rightWing = new THREE.Mesh(wingGeo, material);
  leftWing.position.set(-0.236, 0.36, -0.01);
  rightWing.position.set(0.236, 0.36, -0.01);
  for (const w of [leftWing, rightWing]) { w.castShadow = true; w.receiveShadow = true; root.add(w); }

  // ---- 头（可摆动/点头）----
  const head = new THREE.Group();
  head.position.set(0, 0.50, 0.185);
  const headBatch = new MeshBatch();
  // 头 + 脸颊两团：脸颊那团略靠前，喙的根部才不会悬在空气里
  chickenBall(headBatch, 0, 0.10, 0.015, 0.145, 0.15, 0.14, pal.body, 0, 0, 0, 12, 9);
  chickenBall(headBatch, 0, 0.07, 0.055, 0.115, 0.115, 0.115, pal.body, 0, 0, 0, 12, 8);
  // 喙：小圆锥，尖端略向下（鸡低头啄食时的角度）
  chickenCone(headBatch, 0, 0.075, 0.185, 0.048, 0.13, BEAK, Math.PI / 2 + 0.12, 10);
  // 鸡冠：三颗压扁的小球前后排开，比一整片锯齿更圆、更像手捏的
  chickenBall(headBatch, 0, 0.245, 0.085, 0.034, 0.045, 0.042, COMB, 0, 0, 0, 8, 6);
  chickenBall(headBatch, 0, 0.265, 0.035, 0.042, 0.062, 0.045, COMB, 0, 0, 0, 8, 6);
  chickenBall(headBatch, 0, 0.25, -0.015, 0.034, 0.05, 0.04, COMB, 0, 0, 0, 8, 6);
  // 肉垂：两小团，垂在喙下面
  chickenBall(headBatch, -0.015, -0.005, 0.15, 0.026, 0.052, 0.028, COMB, 0, 0, 0.1, 8, 6);
  chickenBall(headBatch, 0.015, -0.01, 0.155, 0.026, 0.046, 0.026, COMB, 0, 0, -0.1, 8, 6);
  // 眼睛：小黑豆，往两侧分开一点才有「左右两只」的立体感
  chickenBall(headBatch, -0.085, 0.12, 0.115, 0.021, 0.023, 0.018, EYE, 0, -0.3, 0, 8, 6);
  chickenBall(headBatch, 0.085, 0.12, 0.115, 0.021, 0.023, 0.018, EYE, 0, 0.3, 0, 8, 6);
  head.add(part(headBatch, pal, material));
  root.add(head);

  // ---- 腿 ----
  const legBatch = new MeshBatch();
  legBatch.addCylinder(0, -0.18, 0, 0.024, 0.019, 0.17, LEG, { sides: 6 });
  // 脚：一个扁脚掌 + 两根撇开的小趾，方块鞋会立刻把鸡拉回体素世界
  chickenBall(legBatch, 0, -0.178, 0.04, 0.05, 0.018, 0.065, LEG, 0, 0, 0, 8, 5);
  chickenBall(legBatch, -0.032, -0.178, 0.075, 0.016, 0.013, 0.042, LEG, 0.1, 0.3, 0, 8, 5);
  chickenBall(legBatch, 0.032, -0.178, 0.075, 0.016, 0.013, 0.042, LEG, 0.1, -0.3, 0, 8, 5);
  const legGeo = legBatch.buildGeometry();
  const leftLeg = new THREE.Group();
  const rightLeg = new THREE.Group();
  leftLeg.position.set(-0.1, 0.19, 0);
  rightLeg.position.set(0.1, 0.19, 0);
  for (const [g, leg] of [[legGeo, leftLeg], [legGeo, rightLeg]]) {
    const m = new THREE.Mesh(g, material);
    m.castShadow = true;
    leg.add(m);
    root.add(leg);
  }

  // ---- 状态光环（贴地圆圈）----
  const ringBatch = new MeshBatch();
  const segments = 12;
  const r = 0.34;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    ringBatch.addBox(
      Math.cos(mid) * r, 0.012, Math.sin(mid) * r,
      (Math.PI * 2 * r) / segments + 0.04, 0.02, 0.075,
      0xffffff,
      -mid + Math.PI / 2
    );
  }
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x6fbf73, transparent: true, opacity: 0.55, depthWrite: false });
  const ring = new THREE.Mesh(ringBatch.buildGeometry(), ringMat);
  ring.renderOrder = 2;
  root.add(ring);

  // 影子：压扁的椭圆比方块影子更贴合圆滚滚的身体
  const shadowBatch = new MeshBatch();
  shadowBatch.addEllipsoid(0, 0.004, 0.06, 0.25, 0.01, 0.32, 0x314d46, { seg: 12, rings: 5 });
  const shadow = shadowBatch.build(new THREE.MeshBasicMaterial({
    color: 0x314d46, transparent: true, opacity: 0.16, depthWrite: false,
  }));
  root.add(shadow);

  root.scale.setScalar(scale);
  // 尾羽和鸡冠让实际轮廓比方块版高一点点，height 跟着调，卡片/交互的高度才对得上
  return { root, head, leftLeg, rightLeg, leftWing, rightWing, ring, height: 0.82 * scale };
}

/* ------------------------------------------------------------------ *
 * 一群小鸡：每台服务器一只，会自己在窝边溜达、啄地
 * ------------------------------------------------------------------ */

export class ChickenHerd {
  constructor(material, interactables) {
    this.material = material;
    this.items = [];
    this.interactables = interactables;
    this.group = new THREE.Group();
    this._byId = new Map();
    this._rng = 20261118;
    this._slots = null;
    this._slotsFor = 0;            // 槽位表是按多少台建的：建不满（超过生成上限）时别每帧重跑
    this._usedSlots = new Set();   // 已被占用的槽位下标
  }

  _rand() {
    this._rng = (this._rng * 1664525 + 1013904223) >>> 0;
    return this._rng / 4294967296;
  }

  /**
   * 备好至少 n 个槽位。buildSlots 有 4000 次尝试的上限（机器再多也建不满），
   * 所以记住「已经按多少台试过」——否则机器数 > 产出数时，sync() 的
   * `this._slots.length < servers.length` 恒真，每帧都会重跑一次整表（32 s 级冻结）。
   */
  /**
   * 有 2 个以上 group 时排一次街道；组签名没变就沿用上次方案。
   * ★不能在每次推送都重算并重排已有的鸡：WS 每 2 秒推一帧，重排会让整群鸡
   *   在两秒一次地跳位置。所以方案只用于**新来的**鸡，已经落地的保留原位。
   */
  _planStreetSlots(servers) {
    const sig = servers.map((s) => (s.group && String(s.group).trim()) || '').join('|');
    if (this._slotSig === sig) return;
    this._slotSig = sig;
    const groups = new Set(sig.split('|').filter(Boolean));
    if (groups.size < 2) {
      this._slotPlan = null;
      if (this._slots) { this._slots = null; this._slotsFor = 0; }   // 回到原来的采样布局
      return;
    }
    const slots = buildStreetSlots(servers);
    const plan = new Map();
    slots.forEach((slot, idx) => {
      if (slot && slot.id !== undefined) plan.set(slot.id, idx);
    });
    this._slotPlan = plan;
    this._streetSlots = slots;
    // 用街道槽位表替换原来的采样表，_spawn 会直接按 index 取这里的坐标
    this._slots = slots;
    this._slotsFor = slots.length;
  }

  _ensureSlots(n) {
    // 分街模式下 _slots 是街道表，别被采样表顶掉（组签名变了时 _planStreetSlots 会重置）
    if (this._slotPlan && this._slots && this._slots.length) return this._slots;
    const want = Math.max(n, CHICKEN_SLOTS.length);
    if (!this._slots || want > this._slotsFor) {
      this._slots = buildSlots(want);
      this._slotsFor = want;
    }
    return this._slots;
  }

  /**
   * 领一个空闲槽位。槽位要跟「服务器」绑定，不能跟数组下标走：
   * 列表按在线状态重排后下标会整体前移，新来的机器会站到别人头上（两只鸡永久重合）。
   */
  _takeSlot() {
    let i = 0;
    while (this._usedSlots.has(i)) i++;
    this._usedSlots.add(i);
    this._ensureSlots(i + 1);
    return i;
  }

  /** 与服务器列表同步：新来的生一只鸡，消失的收走 */
  sync(servers) {
    // 槽位表一次建够：只靠 _takeSlot 里的按需重建，首帧会跑 buildSlots(10)+buildSlots(11)+…+buildSlots(N)，
    // 成本 O(N²)（实测 100 台 0.5 s、200 台 3.3 s 主线程冻结，且全部发生在首帧之前）。
    // buildSlots 的前缀是稳定的，一次建到 N 与逐个追加得到的前 N 个点位完全相同。
    this._planStreetSlots(servers);
    this._ensureSlots(servers.length);
    const seen = new Set();
    servers.forEach((server) => {
      seen.add(server.id);
      let item = this._byId.get(server.id);
      if (!item) {
        // 分街方案里给了这块地就用它，否则按原来的顺序领一个空位
        const planned = this._slotPlan ? this._slotPlan.get(server.id) : undefined;
        const want = planned !== undefined && !this._usedSlots.has(planned) ? planned : undefined;
        const slotIndex = want !== undefined
          ? (this._usedSlots.add(want), want)
          : this._takeSlot();
        item = this._spawn(server, slotIndex);
        item.slotIndex = slotIndex;
        this._byId.set(server.id, item);
        this.items.push(item);
      }
      item.server = server;
      item.ring.material.color.setHex(STATUS[server.status]?.color ?? 0x9d9d92);
      item.root.visible = true;
    });
    // 移除已经不存在的
    for (const [id, item] of [...this._byId]) {
      if (seen.has(id)) continue;
      this._byId.delete(id);
      this._usedSlots.delete(item.slotIndex);
      const i = this.items.indexOf(item);
      if (i >= 0) this.items.splice(i, 1);
      this.group.remove(item.root);
      /* ★必须显式释放：buildChicken 是每只鸡现建几何与材质的
         （body/wing/leg/head/ring/shadow 六份 geometry + ringMat + shadow 材质），
         只从 scene 上摘下来并不会回收显存，机器增删久了就会稳定泄漏。
         共享材质（this.material 那批）不能动，只清这只鸡独有的。 */
      item.root.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry?.dispose?.();
        const m = o.material;
        if (m && m !== this.material) m.dispose?.();
      });
      item.ring?.material?.dispose?.();
      const j = this.interactables.indexOf(item.interactable);
      if (j >= 0) this.interactables.splice(j, 1);
    }
  }

  _spawn(server, index) {
    const slots = this._slots && this._slots.length ? this._slots : CHICKEN_SLOTS;
    // 街道表里可能有 null（那个位置撞河/撞墙实在站不下），退回手工点位别崩
    const slot = slots[index % slots.length] || CHICKEN_SLOTS[index % CHICKEN_SLOTS.length];
    let x;
    let z;
    if (slot.gen) {
      // 后补的槽位本身已经散开，只做一点点抖动
      const a = (index * 2.399963229728653) % (Math.PI * 2);
      const d = 0.15 + (index % 3) * 0.22;
      x = slot.x + Math.cos(a) * d;
      z = slot.z + Math.sin(a) * d;
    } else {
      // 手工点位的抖动要小：相邻点位只隔 6.65（= 一张卡宽 6.0 的余量），
      // 抖太开会把两张卡在静止时就压到一起
      const angle = (index / Math.max(1, CHICKEN_SLOTS.length)) * Math.PI * 2 + 0.7;
      const dist = 0.12 + (index % 3) * 0.06;
      x = slot.x + Math.cos(angle) * dist;
      z = slot.z + Math.sin(angle) * dist;
    }

    // 出生抖动不能把鸡抖进水里/障碍里（河岸边的槽位中心离水缘可能只有半个身位）。
    // 抖歪了就退回槽位中心：槽位本身是按 0.85（手工点是 1.8）净空选出来的。
    if (!isWalkable(x, z, 0.28)) {
      x = slot.x;
      z = slot.z;
    }

    // ★体型：1.02~1.10 → 1.16~1.24。实测在标准视高下小鸡只有约 28px 高，
    //   而它是这套主题的**唯一数据载体**（一台机器一只鸡），太小就找不到。
    //   放大后在玩家(约 2.0 世界单位)旁边仍像一只鸡，不至于变成怪物。
    const body = buildChicken(this.material, index, 1.16 + ((index * 7) % 3) * 0.04);
    body.root.position.set(x, 0, z);
    body.root.rotation.y = this._rand() * Math.PI * 2;
    // 鼠标射线沿父链找这个标记（main.js 的 updateHover）——没有它悬停/点击整条链路都是空的
    body.root.userData.serverId = server.id;
    this.group.add(body.root);

    const interactable = {
      kind: 'server',
      serverId: server.id,
      x, z,
      anchorY: 1.02,
      radius: 1.7,
      prompt: `查看 ${server.name}`,
      available: () => true,
      interact: () => ({ kind: 'server', server: item.server }),
    };

    const item = {
      server,
      id: server.id,
      root: body.root,
      head: body.head,
      leftLeg: body.leftLeg,
      rightLeg: body.rightLeg,
      leftWing: body.leftWing,
      rightWing: body.rightWing,
      ring: body.ring,
      height: body.height,
      home: { x, z },              // 出生点（带抖动）：遛弯围着它转
      slotHome: { x: slot.x, z: slot.z },  // 分配到的槽位中心（调试/验收读）
      baseY: 0,                    // 落脚高度（桥面比草地高）：更新里平滑跟到脚下地面
      radius: slot.r,
      pos: { x, z },
      target: { x, z },
      facing: body.root.rotation.y,
      phase: this._rand() * Math.PI * 2,
      wait: this._rand() * 2,
      peck: 0,
      speed: 0.5 + this._rand() * 0.35,
      interactable,
    };
    this.interactables.push(interactable);
    return item;
  }

  /** 高亮/选中 */
  setHighlight(item, on) {
    if (!item) return;
    item.ring.material.opacity = on ? 0.95 : 0.55;
    item.ring.scale.setScalar(on ? 1.12 : 1);
  }

  update(dt, time, playerPos) {
    for (const c of this.items) {
      const offline = c.server.status === 'offline' || c.server.status === 'unknown';
      const busy = c.server.status === 'warn';
      // 玩家离得近就把头转过去看一眼——鸡在镇上"认得人"
      const dxp = playerPos.x - c.pos.x;
      const dzp = playerPos.z - c.pos.z;
      const nearNow = Math.hypot(dxp, dzp) < 2.6;
      const speed = offline ? 0 : c.speed * (busy ? 1.35 : 1);

      if (!offline) {
        // 选一个落脚点（挑可走的位置，别漫游进墙里/河里）
        c.wait -= dt;
        if (c.wait <= 0) {
          let picked = false;
          for (let tries = 0; tries < 4 && !picked; tries++) {
            const a = this._rand() * Math.PI * 2;
            const r = 0.3 + this._rand() * c.radius;
            const tx = c.home.x + Math.cos(a) * r;
            const tz = c.home.z + Math.sin(a) * r;
            if (isWalkable(tx, tz, 0.28)) {
              c.target.x = tx;
              c.target.z = tz;
              picked = true;
            }
          }
          // 4 次都挑不到可走点：保留上一个目标（它至少是验证过的可走点），
          // 绝不能把最后一次的「不可走」候选留在 target 里——那样小鸡会径直走进河里站着。
          c.wait = 1.6 + this._rand() * 3.6;
        }
        const dx = c.target.x - c.pos.x;
        const dz = c.target.z - c.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.08) {
          const step = Math.min(speed * dt, dist);
          const nx = c.pos.x + (dx / dist) * step;
          const nz = c.pos.z + (dz / dist) * step;
          // 每一小步都过碰撞：只验目标点不够——两点之间可能隔着灌木/树干/河水，
          // 直线走过去照样穿模（200 台规模下可复现；小鸡没有「贴墙滑」的语义，撞上就停）
          if (isWalkable(nx, nz, 0.28)) {
            c.pos.x = nx;
            c.pos.z = nz;
            c.facing = Math.atan2(dx, dz);
            c.phase += dt * 11;
            const swing = 0.55;
            c.leftLeg.rotation.x = Math.sin(c.phase) * swing;
            c.rightLeg.rotation.x = -Math.sin(c.phase) * swing;
            c.root.position.y = c.baseY + Math.abs(Math.sin(c.phase)) * 0.035;
            c.head.rotation.x = Math.sin(c.phase * 0.5) * 0.06;
          } else {
            // 路被挡住：停一下、很快重挑目标（不硬挤，也别把非法点留着）
            c.wait = 0.2 + this._rand() * 0.5;
            c.leftLeg.rotation.x *= 0.9;
            c.rightLeg.rotation.x *= 0.9;
            c.root.position.y += (c.baseY - c.root.position.y) * Math.min(1, dt * 12);
          }
        } else {
          // 站定：左顾右盼 + 偶尔啄地
          c.leftLeg.rotation.x *= 0.9;
          c.rightLeg.rotation.x *= 0.9;
          c.root.position.y += (c.baseY - c.root.position.y) * Math.min(1, dt * 12);
          c.facing += Math.sin(time * 0.6 + c.phase) * 0.006;
          if (this._rand() < dt * 0.55) c.peck = 0.42;
        }
        if (c.peck > 0) {
          c.peck -= dt;
          const t = Math.max(0, c.peck) / 0.42;
          c.head.rotation.x = Math.sin((1 - t) * Math.PI) * 0.9;
        }
        /* 扇翅膀：在线时偶尔扇一下；warn 的状态下扇得更勤、幅度更大，
           再配一点急促的点头——不用看卡片也能看出"这台很忙"。 */
        if (busy) {
          const beat = Math.max(0, Math.sin(time * 5.2 + c.phase * 3) - 0.55) * 1.9;
          c.leftWing.rotation.z = beat;
          c.rightWing.rotation.z = -beat;
          c.head.rotation.x += Math.sin(time * 9.0 + c.phase) * 0.10;
          c.root.position.y += Math.abs(Math.sin(time * 7.5 + c.phase)) * 0.012;
        } else {
          const flap = Math.max(0, Math.sin(time * 0.9 + c.phase * 3) - 0.94) * 12;
          c.leftWing.rotation.z = flap;
          c.rightWing.rotation.z = -flap;
        }
      } else {
        /* 离线：真的"蹲下去"。
           原来只是整体下沉 5cm、头低一点——远看和站着几乎没差别，
           得靠头顶的卡片才知道它掉线了。现在把腿收进身下、身体坐到地上、
           头埋低、翅膀贴身，剪影和在线的小鸡完全不一样。 */
        const sit = c.root.position.y;
        const target = c.baseY - 0.085;
        c.root.position.y = sit + (target - sit) * Math.min(1, dt * 6);
        c.head.rotation.x = 0.5 + Math.sin(time * 0.5 + c.phase) * 0.02;   // 打盹似的极慢起伏
        // 腿收进身下：前折到几乎贴住肚子
        c.leftLeg.rotation.x += (1.15 - c.leftLeg.rotation.x) * Math.min(1, dt * 5);
        c.rightLeg.rotation.x += (1.15 - c.rightLeg.rotation.x) * Math.min(1, dt * 5);
        // 翅膀贴身收拢
        c.leftWing.rotation.z += (0.02 - c.leftWing.rotation.z) * Math.min(1, dt * 4);
        c.rightWing.rotation.z += (-0.02 - c.rightWing.rotation.z) * Math.min(1, dt * 4);
      }

      /* 转头：靠近时头朝玩家，走开就慢慢回正。只转 yaw、限幅 ±0.85 rad，
         免得脖子拧断。离线的小鸡不转（睡着了）。 */
      if (!offline && nearNow) {
        const want = Math.atan2(dxp, dzp);
        let rel = (want - c.facing + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        rel = Math.max(-0.85, Math.min(0.85, rel));
        c.head.rotation.y += (rel - c.head.rotation.y) * Math.min(1, dt * 7);
      } else {
        c.head.rotation.y += (0 - c.head.rotation.y) * Math.min(1, dt * 3);
      }

      // 落脚高度：草地 0（小鸡脚底 -0.02，正好贴草面），桥面按桥板高度抬起来。
      // ★别直接用 groundHeight()：那是给玩家用的（含 0.1 的鞋底偏移），小鸡照抄会浮在草上。
      /* 落脚高度：桥面按桥板高度抬起来；台地上也要抬——否则小鸡会走进台地里面
         （台地的挡土墙有碰撞，但台阶口是通的，鸡会从那儿上去然后陷进石板里）。 */
      const gh = groundHeight(c.pos.x, c.pos.z);
      const surfaceY = isOnBridge(c.pos.x, c.pos.z) ? gh : Math.max(0, gh - 0.1);
      c.baseY += (surfaceY - c.baseY) * Math.min(1, dt * 12);
      // 蹲下的高度在这里统一收口（上面那段缓动只是过渡，别被这一行覆盖回 -0.05）
      if (offline) c.root.position.y = c.baseY - 0.085;

      c.root.position.x = c.pos.x;
      c.root.position.z = c.pos.z;
      c.facing += Math.sin(time * 0.5 + c.phase) * 0.0004;
      c.root.rotation.y = c.facing;

      // 同步给交互系统（小鸡会走，坐标要跟着变）
      c.interactable.x = c.pos.x;
      c.interactable.z = c.pos.z;
      c.interactable.prompt = `查看 ${c.server.name}`;

      // 玩家靠近时把光环点亮一点
      const d = Math.hypot(playerPos.x - c.pos.x, playerPos.z - c.pos.z);
      const near = d < 2.4;
      const baseOpacity = c.server.status === 'offline' ? 0.4 : 0.5;
      c.ring.material.opacity = near ? 0.9 : baseOpacity;
    }
  }
}
