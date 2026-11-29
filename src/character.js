import * as THREE from 'three';
import { MeshBatch } from './util.js';

/* ------------------------------------------------------------------ *
 * 手绘风小人：总高约 2.1，头大、四肢短
 * 本地坐标：脚底 y=0，正面朝 +z
 *
 * ★为什么从方块改成圆球：方块小人是体素的语言，而镇里的树冠、屋脊、
 *   河岸都已经改成圆润的弧线，人物留在方块上会像贴纸一样出戏。
 *   吉卜力的人形其实是「几团面」：蛋形的头、软口袋一样的躯干、
 *   细一点的四肢；棱角只留给帽檐和鞋底。
 *
 * ★每个可动部位（头/躯干/两臂/两腿）仍然各是一个 MeshBatch 合并出来的网格：
 *   外形变圆了，但 draw call 与方块版完全一样（每角色 7~8 个），
 *   走路/待机仍然只转那几个 pivot 组，动画代码不用改。
 * ------------------------------------------------------------------ */

const SKIN = 0xf0c19c;
const SKIN_DEEP = 0xe3a980;
const EYE = 0x3b322c;
const BLUSH = 0xe2a08d;
const MOUTH = 0xb46e60;
const SHOE = 0x5b4638;

/* 球体模板缓存：一个角色要用二十多颗球，每颗都新建 BufferGeometry 纯属浪费；
   顶点在 build 时就被拷进 MeshBatch，模板可以安全复用。 */
const _geoCache = new Map();

function sphereGeo(seg, rings) {
  const key = `s${seg}:${rings}`;
  let g = _geoCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, seg, rings);
    _geoCache.set(key, g);
  }
  return g;
}

function capGeo(seg, rings, thetaStart, thetaLength, phiStart, phiLength) {
  const key = `c${seg}:${rings}:${thetaStart.toFixed(3)}:${thetaLength.toFixed(3)}:${phiStart.toFixed(3)}:${phiLength.toFixed(3)}`;
  let g = _geoCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, seg, rings, phiStart, phiLength, thetaStart, thetaLength);
    _geoCache.set(key, g);
  }
  return g;
}

const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

/**
 * 放进一颗任意朝向的椭球。
 * addEllipsoid 只能绕 y 转，而刘海、鞋头、腮红都要贴着球面斜着长，
 * 所以这里直接用矩阵组合「位置 + 旋转 + 半径」。
 */
function ball(batch, cx, cy, cz, sx, sy, sz, hex, rx = 0, ry = 0, rz = 0, seg = 12, rings = 8) {
  _pos.set(cx, cy, cz);
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _scale.set(sx, sy, sz);
  _m4.compose(_pos, _quat, _scale);
  batch.addGeometry(sphereGeo(seg, rings), _m4, hex);
}

/**
 * 球冠（头发罩、帽顶）。
 * ★为什么头发不用一整颗球：整颗会把脸也包进去；球冠从头顶盖到耳上，
 *   额前再补一条更低的刘海带，脸就从两者之间露出来。
 */
function dome(batch, cx, cy, cz, sx, sy, sz, hex, thetaLength, seg = 14, rings = 6,
  phiStart = 0, phiLength = Math.PI * 2, thetaStart = 0) {
  _pos.set(cx, cy, cz);
  _quat.identity();
  _scale.set(sx, sy, sz);
  _m4.compose(_pos, _quat, _scale);
  batch.addGeometry(capGeo(seg, rings, thetaStart, thetaLength, phiStart, phiLength), _m4, hex);
}

function meshOf(batch, material) {
  const m = batch.build(material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * @param {THREE.Material} material
 * @param {{shirt?:number,pants?:number,accent?:number,hair?:number,hat?:number,
 *          skirt?:boolean,dress?:number,apron?:boolean,rode?:boolean,staff?:boolean,
 *          backpack?:boolean,scale?:number}} opt
 */
export function createCharacter(material, opt = {}) {
  const shirt = opt.shirt ?? 0xe8eee0;
  const pants = opt.pants ?? 0x607d86;
  const accent = opt.accent ?? 0xc56f50;
  const hair = opt.hair ?? 0x654b3d;
  const scale = opt.scale ?? 1;

  const root = new THREE.Group();
  const visual = new THREE.Group();
  root.add(visual);

  // ---- 腿（轴心仍在胯部，动画只转这个 pivot）----
  const makeLeg = (sx) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.19, 0.48, 0);
    const b = new MeshBatch();
    // 裤腿：短胶囊。方块腿的直角膝盖在走路的摆幅里最抢眼，圆管一摆就柔和了
    /* 裤腿往上抬 0.03 并略微加粗：让它插进下面那团"胯"里，而不是悬在衣服下摆外面 */
    b.addCapsule(0, -0.15, 0, 0.105, 0.18, pants, { seg: 10 });
    // 鞋：压扁的椭球 + 一个鼓起的圆鞋头，像小圆头皮鞋
    ball(b, 0, -0.405, 0.035, 0.105, 0.07, 0.15, SHOE, 0, 0, 0, 12, 8);
    ball(b, 0, -0.392, 0.105, 0.078, 0.055, 0.075, SHOE, 0, 0, 0, 10, 7);
    pivot.add(meshOf(b, material));
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  visual.add(leftLeg, rightLeg);

  // ---- 躯干：上宽下收的两团，肩是圆的、腰略收 ----
  const torsoBatch = new MeshBatch();
  // 脖子：头再圆也得有东西托着，否则会像浮在衣服上
  torsoBatch.addCapsule(0, 1.30, 0, 0.095, 0.10, SKIN, { seg: 10 });
  ball(torsoBatch, 0, 1.035, 0, 0.35, 0.24, 0.232, shirt, 0, 0, 0, 14, 9);
  ball(torsoBatch, 0, 0.80, 0.006, 0.308, 0.275, 0.222, shirt, 0, 0, 0, 14, 9);
  /* ★胯：没有这一团，躯干下缘（y≈0.53）和裤腿上缘（y≈0.49）之间会露出一道缝，
     侧面看腿像两根挂在衣服下面的棍子——用户截图里点名的就是这里。
     一个压扁的裤子色椭球把两边接住，腿再摆动也不会脱开。 */
  ball(torsoBatch, 0, 0.56, 0.006, 0.275, 0.16, 0.205, pants, 0, 0, 0, 14, 9);
  // 圆领：一圈比衣服深一档的软边，把头和身子接起来
  ball(torsoBatch, 0, 1.255, 0.004, 0.163, 0.058, 0.152, accent, 0, 0, 0, 12, 7);
  const torso = meshOf(torsoBatch, material);
  visual.add(torso);

  // ---- 手臂：肩头一团 + 袖子胶囊 + 圆手 ----
  const makeArm = (sx) => {
    const pivot = new THREE.Group();
    // 轴心从 0.46 收回到 0.40：肩球要压进躯干里一点，侧看才不会「手臂挂在身体外」
    pivot.position.set(sx * 0.40, 1.13, 0);
    const b = new MeshBatch();
    ball(b, 0, 0, 0, 0.118, 0.12, 0.112, shirt, 0, 0, 0, 12, 8);
    if (opt.skirt) {
      // 穿裙子的角色用短袖：露出一截小臂，整体更轻、更夏天
      b.addCapsule(0, -0.12, 0, 0.102, 0.08, shirt, { seg: 10 });
      b.addCapsule(0, -0.33, 0, 0.073, 0.16, SKIN, { seg: 10 });
      ball(b, 0, -0.45, 0.012, 0.078, 0.078, 0.078, SKIN, 0, 0, 0, 12, 8);
    } else {
      b.addCapsule(0, -0.21, 0, 0.098, 0.24, shirt, { seg: 10 });
      ball(b, 0, -0.43, 0.012, 0.082, 0.082, 0.082, SKIN, 0, 0, 0, 12, 8);
    }
    pivot.add(meshOf(b, material));
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  visual.add(leftArm, rightArm);

  // ---- 头：蛋形颅骨 + 下颌 / 三层头发 / 点眼睛 ----
  const headBatch = new MeshBatch();
  const HY = 1.67;                       // 头的中心高度（从脚底算）
  // 后脑稍浅一档的头发：手绘的头发不是一整块色，要有笔触一样的深浅
  const hairHi = new THREE.Color(hair).lerp(new THREE.Color(0xffffff), 0.14).getHex();
  // 颅骨 + 下颌两团：单颗球是「雪人」，两团叠起来才有额头和收进去的下巴
  ball(headBatch, 0, HY + 0.015, -0.012, 0.365, 0.37, 0.345, SKIN, 0, 0, 0, 14, 10);
  ball(headBatch, 0, HY - 0.125, 0.032, 0.295, 0.25, 0.30, SKIN, 0, 0, 0, 14, 9);
  // 耳朵：只露一点点圆片，比方块耳朵温和
  ball(headBatch, -0.347, HY - 0.015, 0, 0.05, 0.088, 0.062, SKIN_DEEP, 0, 0, 0.1, 10, 7);
  ball(headBatch, 0.347, HY - 0.015, 0, 0.05, 0.088, 0.062, SKIN_DEEP, 0, 0, -0.1, 10, 7);
  // 后脑一团 + 头顶罩一层 + 额前刘海带 + 两缕鬓角
  ball(headBatch, 0, HY + 0.02, -0.135, 0.377, 0.365, 0.30, hair, 0, 0, 0, 14, 9);
  dome(headBatch, 0, HY + 0.015, -0.005, 0.388, 0.398, 0.365, hair, 1.48, 14, 7);
  // 刘海带只绕脸前 109°，底边停在眉毛上方；比头罩半径大 0.5%，不会和头皮抢面
  dome(headBatch, 0, HY + 0.015, -0.005, 0.394, 0.404, 0.372, hair, 0.30, 14, 3,
    Math.PI / 2 - 0.95, 1.9, 1.2);
  ball(headBatch, -0.35, HY - 0.10, 0.035, 0.055, 0.14, 0.085, hair, 0.12, 0, 0.12, 10, 7);
  ball(headBatch, 0.35, HY - 0.10, 0.035, 0.055, 0.14, 0.085, hair, 0.12, 0, -0.12, 10, 7);
  // 额前两小撮：不对称才像随手梳过的头发；位置压在刘海带的边沿上，别再盖住眼睛
  ball(headBatch, -0.185, HY + 0.085, 0.30, 0.105, 0.055, 0.05, hair, 0.3, -0.22, 0.2, 10, 7);
  ball(headBatch, 0.17, HY + 0.095, 0.305, 0.09, 0.05, 0.045, hair, 0.26, 0.2, -0.16, 10, 7);
  // 后脑三缕浅色发丝：把「一整颗球」拆成几笔，是手绘感最省的一招
  ball(headBatch, -0.16, HY + 0.02, -0.40, 0.08, 0.20, 0.045, hairHi, -0.1, 0, 0.14, 10, 7);
  ball(headBatch, 0.02, HY - 0.02, -0.41, 0.075, 0.22, 0.042, hairHi, 0, 0, -0.05, 10, 7);
  ball(headBatch, 0.17, HY + 0.01, -0.40, 0.075, 0.19, 0.045, hairHi, -0.1, 0, -0.12, 10, 7);
  // 五官：两个圆点眼睛 + 小圆鼻 + 腮红 + 一点嘴
  ball(headBatch, -0.125, HY - 0.015, 0.327, 0.036, 0.038, 0.022, EYE, 0, -0.3, 0, 10, 7);
  ball(headBatch, 0.125, HY - 0.015, 0.327, 0.036, 0.038, 0.022, EYE, 0, 0.3, 0, 10, 7);
  ball(headBatch, 0, HY - 0.075, 0.348, 0.033, 0.028, 0.028, SKIN_DEEP, 0, 0, 0, 10, 7);
  ball(headBatch, -0.232, HY - 0.10, 0.262, 0.07, 0.038, 0.028, BLUSH, 0, -0.5, 0, 10, 7);
  ball(headBatch, 0.232, HY - 0.10, 0.262, 0.07, 0.038, 0.028, BLUSH, 0, 0.5, 0, 10, 7);
  ball(headBatch, 0, HY - 0.145, 0.338, 0.03, 0.011, 0.011, MOUTH, 0, 0, 0, 8, 6);

  // 双马尾：少女角色的轮廓靠两团侧后的头发，比帽子更轻
  if (opt.skirt) {
    ball(headBatch, -0.395, HY - 0.19, -0.08, 0.095, 0.18, 0.095, hair, 0, 0, 0.18, 12, 8);
    ball(headBatch, 0.395, HY - 0.19, -0.08, 0.095, 0.18, 0.095, hair, 0, 0, -0.18, 12, 8);
    ball(headBatch, -0.395, HY - 0.035, -0.08, 0.05, 0.048, 0.05, accent, 0, 0, 0, 8, 6);
    ball(headBatch, 0.395, HY - 0.035, -0.08, 0.05, 0.048, 0.05, accent, 0, 0, 0, 8, 6);
  }

  // 草帽：扁帽檐 + 半球帽顶 + 一圈帽带。帽檐是全身唯一的「薄片」，用来压住头顶的圆
  if (opt.hat !== undefined) {
    const hat = opt.hat;
    ball(headBatch, 0, HY + 0.36, 0.005, 0.50, 0.05, 0.45, hat, 0, 0, 0, 14, 6);
    dome(headBatch, 0, HY + 0.36, -0.008, 0.255, 0.235, 0.24, hat, Math.PI / 2, 14, 6);
    ball(headBatch, 0, HY + 0.375, -0.008, 0.263, 0.055, 0.248, accent, 0, 0, 0, 14, 6);
  }

  const head = meshOf(headBatch, material);
  visual.add(head);

  // ---- 服饰小配件（相对躯干静止，所以合成一整块）----
  const extras = new MeshBatch();
  let hasExtras = false;

  if (opt.skirt) {
    const dress = opt.dress ?? 0xc97570;
    // 裙子：上窄下宽的圆台 + 一圈圆润裙摆。腿从摆下露出来，才有「一条裙子」的体积
    extras.addCylinder(0, 0.58, 0, 0.46, 0.29, 0.48, dress, { sides: 16 });
    ball(extras, 0, 0.585, 0, 0.45, 0.072, 0.36, dress, 0, 0, 0, 14, 6);
    // 腰带：窄窄一圈 accent，拉高腰线，人也显得精神
    extras.addCylinder(0, 1.015, 0, 0.302, 0.30, 0.065, accent, { sides: 16 });
    hasExtras = true;
  }

  if (opt.apron) {
    // 围裙：前面一块压扁的米白，只在裙面上薄薄一层，不另加厚度
    ball(extras, 0, 0.82, 0.30, 0.235, 0.25, 0.055, 0xe7e1cf, 0, 0, 0, 12, 8);
    ball(extras, 0, 1.04, 0.215, 0.155, 0.12, 0.05, 0xe7e1cf, 0, 0, 0, 12, 8);
    ball(extras, 0, 0.605, 0.29, 0.245, 0.045, 0.055, 0xd9d3c0, 0, 0, 0, 12, 6);
    hasExtras = true;
  }

  if (opt.backpack) {
    // 背包：包体 + 圆盖 + 两根肩带；网兜用 accent 提示，不画细绳
    ball(extras, 0, 0.93, -0.345, 0.28, 0.30, 0.155, 0xa66c45, 0, 0, 0, 12, 8);
    ball(extras, 0, 1.075, -0.325, 0.245, 0.10, 0.17, 0xdfad63, 0, 0, 0, 12, 7);
    ball(extras, -0.185, 1.08, -0.285, 0.038, 0.21, 0.05, 0x8a5c3c, 0, 0, 0.1, 8, 6);
    ball(extras, 0.185, 1.08, -0.285, 0.038, 0.21, 0.05, 0x8a5c3c, 0, 0, -0.1, 8, 6);
    ball(extras, 0, 0.685, -0.335, 0.24, 0.055, 0.09, 0xd8e1d1, 0, 0, 0, 10, 6);
    hasExtras = true;
  }

  if (opt.staff) {
    // 手杖：细圆柱 + 一颗圆头。太粗会变成棍棒，细一点才像走山路用的
    extras.addCylinder(0.66, 0.06, 0.05, 0.042, 0.036, 1.62, 0x8b6844, { sides: 8 });
    ball(extras, 0.66, 1.73, 0.05, 0.072, 0.072, 0.072, 0x9a7a54, 0, 0, 0, 10, 7);
    ball(extras, 0.66, 1.83, 0.05, 0.115, 0.032, 0.045, 0x78827a, 0, 0, 0.45, 10, 6);
    hasExtras = true;
  }

  if (opt.rod) {
    // 钓竿：更细，竿梢是一段渐细的圆柱；线只留一小截，远了看不出
    extras.addCylinder(0.66, 0.08, 0.05, 0.024, 0.016, 1.58, 0x76563b, { sides: 6 });
    ball(extras, 0.66, 1.68, 0.05, 0.015, 0.075, 0.015, 0x76563b, 0, 0, 0.35, 6, 5);
    ball(extras, 0.755, 1.70, 0.05, 0.012, 0.09, 0.012, 0xcfc6ad, 0, 0, 0.5, 6, 5);
    hasExtras = true;
  }

  if (hasExtras) visual.add(meshOf(extras, material));

  root.scale.setScalar(scale);

  // 影子：压扁的椭圆比方块影子柔和（还是那块基本材质，只是形状变圆）
  const shadow = new MeshBatch();
  shadow.addEllipsoid(0, -0.035, 0, 0.44, 0.02, 0.35, 0x314d46, { seg: 14, rings: 5 });
  const shadowMesh = shadow.build(new THREE.MeshBasicMaterial({
    color: 0x314d46, transparent: true, opacity: 0.18, depthWrite: false,
  }));
  shadowMesh.renderOrder = 1;
  root.add(shadowMesh);

  return { root, visual, head, leftArm, rightArm, leftLeg, rightLeg, shadow: shadowMesh };
}

export function animateWalk(rig, phase, s, time) {
  const swing = 0.55 * s;
  rig.leftLeg.rotation.x = Math.sin(phase) * swing;
  rig.rightLeg.rotation.x = -Math.sin(phase) * swing;
  rig.leftArm.rotation.x = -Math.sin(phase) * swing * 0.75;
  rig.rightArm.rotation.x = Math.sin(phase) * swing * 0.75;
  // 手臂略微外张，圆形袖口才不会贴着躯干穿进去
  rig.leftArm.rotation.z = 0.05;
  rig.rightArm.rotation.z = -0.05;
  rig.visual.position.y = Math.abs(Math.sin(phase)) * 0.055 * s + Math.sin(time * 2) * 0.006;
  void rig.head;
}

export function animateIdle(rig, time, phase = 0) {
  const b = Math.sin(time * 1.6 + phase);
  rig.visual.position.y = b * 0.014;
  rig.leftLeg.rotation.x = 0;
  rig.rightLeg.rotation.x = 0;
  rig.leftArm.rotation.x = b * 0.045;
  rig.rightArm.rotation.x = -b * 0.045;
  rig.leftArm.rotation.z = 0.04;
  rig.rightArm.rotation.z = -0.04;
  void rig.head;
}
