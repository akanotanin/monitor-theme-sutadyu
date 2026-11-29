import * as THREE from 'three';
import { MeshBatch, mulberry32 } from './util.js';
import {
  C, P, MAP, FARM, HOUSES, LAMPS, BENCHES, PLANTERS, CRATES, BARRELS, FENCES, SIGN, FOUNTAIN, TERRACE,
} from './config.js';
import { buildTerrain } from './terrain.js';
import { buildRiver } from './river.js';
import {
  buildHouse, buildFountain, buildSign, buildBench, buildLamp, buildCrate,
  buildBarrel, buildFence, buildPlanter, buildDoorClutter, buildCat, buildTerrace,
} from './buildings.js';
import { buildFarm } from './farm.js';
import { buildSmoke, buildFireflies } from './fx.js';
import { buildNature } from './nature.js';
import { createMotes, createBirds } from './life.js';
import { buildInhabitants } from './inhabitants.js';
import { addRectCollider } from './collision.js';
import { paintMaterial } from './paint.js';


/* ------------------------------------------------------------------ *
 * 夜里的一点"光在空气里"
 *
 * ★为什么单独做：夜里现在只有灯的实体和河面反光，缺一圈光晕；
 *   窗户也只亮了自己，光没有落到地上。这两样都很便宜（几个加色 sprite），
 *   但夜晚立刻从"把白天调暗"变成"有人住着"。
 * ------------------------------------------------------------------ */

/** 一张径向渐变的软光斑贴图（暖白，画在 canvas 上） */
function glowTexture(inner = 'rgba(255,236,190,0.95)', outer = 'rgba(255,214,140,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, 'rgba(255,226,168,0.42)');
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------------ *
 * 把整个小镇拼起来
 * ------------------------------------------------------------------ */

export function buildWorld(scene) {
  const rng = mulberry32(20241117);
  const voxel = paintMaterial();
  const glass = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

  const group = new THREE.Group();
  scene.add(group);
  const interactables = [];

  // ---- 地面 ----
  group.add(buildTerrain(voxel));

  // ---- 河与桥 ----
  const river = buildRiver(voxel);
  group.add(river.group);

  // ---- 建筑与家具 ----
  const statics = new MeshBatch();
  const glows = new MeshBatch();          // 喷泉 / 路灯等共用一批
  const houseSigns = [];
  const chimneySpots = [];
  /* ★每栋房子单独一批「窗光」+ 单独一个材质实例：
     原来是 5 栋房 + 喷泉 + 路灯全并进一张合并网格、共用一个材质，
     没法让「某一户」单独熄灯——而「哪台机器挂了，那户人家就黑着灯」
     正是这个主题最值钱的一条表达。多 5 个 draw call 换得这个能力，划算。 */
  const houseGlows = [];
  for (const house of HOUSES) {
    const own = new MeshBatch();
    const built = buildHouse(statics, own, house);
    if (built.signFace) houseSigns.push(built.signFace);
    if (built.chimney) chimneySpots.push(built.chimney);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const mesh = own.build(mat);
    group.add(mesh);
    houseGlows.push({ id: house.id, mesh, mat });
  }
  const house = (id) => HOUSES.find((h) => h.id === id);

  // 面包房旁边的侧仓（位置跟着房子走，放大 LAYOUT 时不会脱开）
  const bakery = house('bakery');
  const shedX = bakery.x - 3.05;
  const shedZ = bakery.z - 0.4;
  statics.addBox(shedX, 1.08, shedZ, 1.65, 1.95, 2.55, 0xd6a76b);
  for (let i = 0; i < 3; i++) statics.addBox(shedX, 2.15 + i * 0.24, shedZ, 2.05 - i * 0.45, 0.28, 2.9, i % 2 ? 0xc97551 : 0xb85f49);
  statics.addBox(shedX, 0.92, shedZ + 1.32, 0.68, 1.45, 0.12, 0x6f6650);
  addRectCollider(shedX, shedZ, 1.7, 2.6);

  // 蓝顶小屋的凸窗
  const blue = house('blue');
  const bayX = blue.x + 1.05;
  const bayZ = blue.z + 2.35;
  statics.addBox(bayX, 1, bayZ, 1.25, 1.65, 0.95, 0xe4c795);
  statics.addBox(bayX, 1.9, bayZ, 1.55, 0.25, 1.25, 0x6f96a5);
  glows.addBox(bayX, 1.14, bayZ + 0.52, 0.85, 0.92, 0.09, 0xf2e2b4);
  for (const x of [bayX - 0.29, bayX, bayX + 0.29]) statics.addBox(x, 1.14, bayZ + 0.59, 0.06, 0.94, 0.05, 0xf3e3bd);
  statics.addBox(bayX, 0.43, bayZ + 0.57, 1.4, 0.18, 0.4, 0x9b7655);
  addRectCollider(bayX, bayZ, 1.35, 1.05);

  // 青瓦人家的门廊
  const teal = house('teal');
  const porchX = teal.x;
  const porchZ = teal.z + 2.75;
  statics.addBox(porchX, 0.18, porchZ, 2.35, 0.26, 1.65, 0xb9a080);
  for (const x of [porchX - 0.9, porchX + 0.9]) {
    statics.addBox(x, 1.45, porchZ + 0.55, 0.16, 2.5, 0.16, 0x76513d);
    addRectCollider(x, porchZ + 0.55, 0.3, 0.3);
  }
  for (let i = 0; i < 4; i++) statics.addBox(porchX, 2.7 + i * 0.2, porchZ, 2.65 - i * 0.48, 0.25, 1.95, i % 2 ? 0x7ba291 : 0x5f8c7d);

  // 河畔侧棚
  const rsX = P(1.45);
  const rsZ = P(9.1);
  statics.addBox(rsX, 0.95, rsZ, 1.3, 1.65, 2, 0xa8b987);
  for (let i = 0; i < 3; i++) statics.addBox(rsX, 1.9 + i * 0.22, rsZ, 1.6 - i * 0.35, 0.25, 2.35, 0xca8555);
  statics.addBox(rsX, 0.8, rsZ + 1.05, 0.55, 1.2, 0.1, 0x65859b);
  addRectCollider(rsX, rsZ, 1.4, 2.1);

  /* ---- 镇内高台：三级台阶 + 矮挡土墙 ---- */
  buildTerrace(statics, TERRACE);
  {
    const { x: tx, z: tz, w: tw, d: td, stepW } = TERRACE;
    const half = tw / 2, halfD = td / 2;
    // 三面墙压碰撞；南面只在台阶两侧压，台阶口留空
    addRectCollider(tx, tz - halfD, tw, 0.3);
    addRectCollider(tx - half, tz, 0.3, td);
    addRectCollider(tx + half, tz, 0.3, td);
    const seg = (tw - stepW) / 2;
    if (seg > 0.1) {
      addRectCollider(tx - half + seg / 2, tz + halfD, seg, 0.3);
      addRectCollider(tx + half - seg / 2, tz + halfD, seg, 0.3);
    }
    // 台阶两侧的扶手位置不挡路，但把"从侧面爬上墙"堵死
  }

  // 广场喷泉
  const fountainJets = [];
  buildFountain(statics, glows, FOUNTAIN.x, FOUNTAIN.z, fountainJets);

  // 告示牌
  const signPanel = buildSign(statics, SIGN.x, SIGN.z);
  group.add(signPanel);

  // 长椅 / 路灯 / 花箱 / 木箱 / 木桶
  /* 路灯的光晕：每盏灯一个加色 sprite，夜里随 lampLevel 亮起 */
  const glowTex = glowTexture();
  const lampHalos = [];
  for (const [x, z] of LAMPS) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xffd79a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    }));
    sprite.position.set(x, 3.05, z);
    sprite.scale.set(3.1, 3.1, 1);
    group.add(sprite);
    lampHalos.push(sprite);
  }

  for (const [x, z, rot] of BENCHES) buildBench(statics, x, z, rot || 0);
  const lights = [];
  LAMPS.forEach(([x, z], i) => {
    const light = buildLamp(statics, glows, x, z, true);
    if (light) {
      light.position.set(x, 3.15, z);
      group.add(light);
      lights.push(light);
    }
  });
  for (const [x, z, w, d] of PLANTERS) buildPlanter(statics, x, z, w, d, rng, C.flowers[Math.floor(rng() * C.flowers.length)]);
  for (const [x, z, size, rot] of CRATES) buildCrate(statics, x, z, size, rot || 0);
  for (const [x, z] of BARRELS) buildBarrel(statics, x, z);
  for (const f of FENCES) buildFence(statics, f.x1, f.z1, f.x2, f.z2, f.n);

  /* ---- 门口的生活杂物 ----
     ★房子和街具都摆好之后，广场还是像"刚建成、没人住"。吉卜力的村子靠这些
       小东西撑起来：坛子、柴垛、木箱、麻袋、靠墙的扫帚。每户门口左右各一堆，
       位置按房子自身的宽深算，LAYOUT 放大时不会跑偏。 */
  for (const h of HOUSES) {
    const front = h.z + h.depth / 2;
    const seed = 7 + Math.round(Math.abs(h.x * 3.1 + h.z * 5.7));
    buildDoorClutter(statics, h.x - h.width * 0.40, front, seed, 1);
    buildDoorClutter(statics, h.x + h.width * 0.40, front, seed + 17, 1);
  }
  // 两只猫：一只蹲在喷泉边的石台上，一只躲在面包房墙根
  buildCat(statics, FOUNTAIN.x + 2.15, FOUNTAIN.z - 0.55, 2.1);
  buildCat(statics, HOUSES[0].x + 2.35, HOUSES[0].z + HOUSES[0].depth / 2 + 0.5, -0.7, 0x8d8f96);

  /* 窗口落地的光：每栋房子门口一块加色光斑。
     ★它跟的是"这户有没有人"——syncHouses 里把那户窗光的亮度算出来，这里照着调。 */
  const windowPools = [];
  for (const h of HOUSES) {
    const geo = new THREE.PlaneGeometry(h.width * 0.9, 2.6);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex, color: 0xffcf82, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(h.x, 0.115, h.z + h.depth / 2 + 0.55);
    mesh.renderOrder = 3;
    group.add(mesh);
    windowPools.push({ mesh, mat });
  }

  const staticMesh = statics.build(voxel);
  staticMesh.castShadow = true;
  staticMesh.receiveShadow = true;
  group.add(staticMesh);

  const glowMesh = glows.build(glass);
  group.add(glowMesh);

  // ---- 农田 ----
  const farm = buildFarm(voxel, glass, rng, interactables);
  group.add(farm.group);

  // ---- 树木花草 ----
  const keepouts = [
    ...HOUSES.map((h) => ({ x: h.x, z: h.z, r: Math.max(h.width, h.depth) * 0.5 + 1.2 })),
    { x: FOUNTAIN.x, z: FOUNTAIN.z, r: 2.8 },
    { x: TERRACE.x, z: TERRACE.z, r: 3.6 },
    { x: SIGN.x, z: SIGN.z, r: 1.4 },
    { x: shedX, z: shedZ, r: 1.8 },
    { x: bayX, z: bayZ, r: 1.5 },
    { x: porchX, z: porchZ, r: 1.8 },
    { x: rsX, z: rsZ, r: 1.8 },
    ...LAMPS.map(([x, z]) => ({ x, z, r: 0.9 })),
    ...PLANTERS.map(([x, z]) => ({ x, z, r: 1.3 })),
    ...CRATES.map(([x, z]) => ({ x, z, r: 0.9 })),
    { x: (FARM.x1 + FARM.x2) / 2, z: (FARM.z1 + FARM.z2) / 2, r: (FARM.x2 - FARM.x1) / 2 + 0.6 }, // 农田区域
  ];
  const nature = buildNature(voxel, keepouts);
  group.add(nature.group);

  /* ---- 空气：浮尘与飞鸟 ----
     浮尘用加色点云（白天最明显），飞鸟是几片小剪影在天上慢慢绕。
     两者都很轻，但画面会从"一张图"变成"一个下午"。 */
  const motes = createMotes(170, 90210);
  group.add(motes.object);
  const birds = createBirds(5, 4242);
  group.add(birds.object);
  for (const s of houseSigns) group.add(s);

  /* ---- 氛围粒子：烟囱冒烟 + 夜里的萤火虫 ----
     ?fx=0 关掉（验收做 A/B 对照、或弱设备想省一点时用） */
  const fxOff = new URLSearchParams(location.search).get('fx') === '0';
  const fxRng = mulberry32(24681357);
  const smoke = buildSmoke(chimneySpots, fxRng);
  smoke.group.visible = !fxOff;
  group.add(smoke.group);
  const fireflies = buildFireflies(26, {
    x1: MAP.x1 + 1.5, x2: MAP.x2 - 1.5, z1: MAP.z1 + 1.5, z2: MAP.z2 - 1.5,
  }, fxRng);
  fireflies.group.visible = !fxOff;
  group.add(fireflies.group);

  // ---- 村民 ----
  const inhabitants = buildInhabitants(voxel, interactables);
  group.add(inhabitants.group);

  // ---- 告示牌交互 ----
  interactables.push({
    kind: 'sign',
    x: SIGN.x,
    z: SIGN.z,
    anchorY: 2.75,
    radius: 2.15,
    prompt: '查看小镇介绍',
    available: () => true,
    interact: () => ({
      kind: 'notice',
      title: '本镇公告',
      lines: [
        '每只小鸡代表一台服务器，头顶卡片是它的实时负载。',
        '走近任意一只，按 E 可以看 CPU / 内存 / 磁盘的详情。',
        '按 Tab 打开探针列表，点一行就能把镜头带到那台机器。',
        '广场西边是菜园，桥东是树林，随意走走也无妨。',
      ],
    }),
  });

  // 告示牌的碰撞体由 buildings.buildSign 自己登记（1.9×0.7），这里别再注册一次

  // ---- 喷泉水花 ----
  const jetGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  const jetMat = paintMaterial({ vertexColors: false, color: 0xbfe6e0 });
  const jets = fountainJets.map((j) => {
    const mesh = new THREE.Mesh(jetGeo, jetMat);
    mesh.castShadow = false;
    group.add(mesh);
    return { ...j, mesh };
  });

  return {
    group,
    farm,
    inhabitants,
    nature,
    lights,
    houseSigns,
    houseGlows,
    river,
    smokeIntensity() { return smoke.chimneys.map((c) => +c.strength.toFixed(2)); },
    /* ---- 让镇子本身成为仪表盘 ----
       5 栋房子轮流「认领」机器（第 i 户 → 第 i%N 台），所以：
         离线 → 那户熄灯 + 停烟
         繁忙 → 烟冒得更凶
       灯色还能按负载做暖→橙的过渡。这比卡片更直观：一眼就能看出哪户黑着。
       ★不做全局警报（全城闪红）——那会非常吵，只让受影响那一户变化。 */
    /**
     * @param {Array} servers 当前机器列表
     * @param {number} lampLevel daylight 给的 0~1（白天 0 时窗灯本来就该暗）
     */
    syncHouses(servers, lampLevel = 1) {
      const list = Array.isArray(servers) ? servers : [];
      const alpha = lampLevel <= 0.02 ? 0.42 : 1;   // 白天窗光弱一点，但不全灭（不然房子像废弃）

      /* ★稳定绑定：houseIndex → serverId。
         不能用 list[i % list.length] 按下标取 —— hub 每次推送都把离线节点
         排到队尾（hub.js 的 sort），任何一台机器上下线都会让「哪户对应哪台」
         整体错位：挂掉的机器不一定黑它原本那户，反而把健康机器搞黑。
         规则：① 已在表的固定不变；② 空出来的户位优先分给还没上墙的机器（按 id 升序，
         保证同一批数据每次分配结果一致）；③ 机器被删走了就释放那个户位。
         ★没有 id 的数据退回按下标当键（调试口 probeHouses 就只给 status/name）：
           这种数据本来就没有身份可言，按位置绑定等价于旧行为，
           否则 undefined 会互相相等，五户全绑到第一台。 */
      const keyOf = (s, i) => (s && s.id !== undefined && s.id !== null ? s.id : `#${i}`);
      if (!this._houseBind) this._houseBind = [];        // [serverId|null] 长度 = houseGlows.length
      const houseN = houseGlows.length;
      while (this._houseBind.length < houseN) this._houseBind.push(null);

      const alive = new Set(list.map((s, i) => keyOf(s, i)));
      for (let i = 0; i < houseN; i++) {
        if (this._houseBind[i] !== null && !alive.has(this._houseBind[i])) this._houseBind[i] = null;
      }
      const bound = new Set(this._houseBind.filter(Boolean));
      const spare = list
        .map((s, i) => keyOf(s, i))
        .filter((k) => !bound.has(k))
        .sort((a, b) => String(a).localeCompare(String(b)));
      for (let i = 0; i < houseN && spare.length; i++) {
        if (this._houseBind[i] === null) this._houseBind[i] = spare.shift();
      }

      for (let i = 0; i < houseN; i++) {
        const hg = houseGlows[i];
        const srv = list.find((s, k) => keyOf(s, k) === this._houseBind[i]);
        if (!srv) {
          hg.mat.color.setRGB(alpha, alpha, alpha);
          if (windowPools[i]) windowPools[i].lit = 0;
          continue;
        }
        const st = srv.status;
        if (st === 'offline' || st === 'unknown') {
          if (windowPools[i]) windowPools[i].lit = 0;
          // ★熄灯要「够狠」才看得出来：只压到灰会读成「灯光偏冷」而不是「没人在」。
          //   ★注意 setRGB 是**线性空间**：0.055 线性 ≈ sRGB 0x42，看上去仍是灰灯。
          //   要视觉上真的黑，线性值得降到 0.008 这个量级（≈ sRGB 0x20 以下）。
          hg.mat.color.setRGB(0.008 * alpha, 0.010 * alpha, 0.016 * alpha);
        } else if (st === 'warn') {
          // 繁忙：偏橙，像屋里有炉火在烧
          hg.mat.color.setRGB(1.0 * alpha, 0.72 * alpha, 0.42 * alpha);
        } else {
          hg.mat.color.setRGB(alpha, alpha, alpha);
        }
        // 烟囱跟着同一台机器：离线不冒、繁忙冒得更急
        const lvl = (st === 'offline' || st === 'unknown') ? 0 : (st === 'warn' ? 1.75 : 1);
        smoke.setIntensity(i, lvl);
      }
      // 多出来没有房子对应的烟囱，正常冒
      for (let i = houseGlows.length; i < chimneySpots.length; i++) {
        smoke.setIntensity(i, list.length ? 1 : 0);
      }
    },
    interactables,
    update(dt, time, playerPos, lampLevel = 1) {
      /* 减少动态：环境动画一律停住（树摆、浮尘、飞鸟、萤火虫、烟），
         只保留玩家自己与鸡的动作——不然"静止"就变成了"卡住"。 */
      const animTime = this.reduceMotion ? 0 : time;
      river.update(animTime, dt);
      farm.update(animTime);
      nature.update(animTime);
      inhabitants.update(dt, time, playerPos);
      smoke.update(animTime);
      // 萤火虫只在夜里出来：lampLevel 由 daylight 给，白天是 0，正好当「天黑了没」用
      // ?fx=0 时传 0 让它整层收掉（否则 update 会把 visible 写回 true）
      fireflies.update(animTime, fxOff ? 0 : lampLevel);
      // 浮尘与飞鸟：白天最明显，夜里收掉（夜里另有萤火虫）
      const dayness = Math.max(0, Math.min(1, 1 - lampLevel * 1.25));
      motes.update(animTime, dayness);
      birds.update(animTime, dayness);

      // 喷泉：小水柱往上冒再落回池里
      for (const j of jets) {
        const n = (time * 0.65 + j.phase) % 1;
        const r = 0.42 + n * 0.7;
        j.mesh.position.set(
          j.x + Math.cos(j.angle) * r,
          2.9 - n * 1.25 + Math.sin(n * Math.PI) * 0.25,
          j.z + Math.sin(j.angle) * r
        );
        j.mesh.scale.y = 0.12 + n * 0.2;
      }
      /* 灯的光晕与窗光落地的光斑：都跟着 lampLevel 走，亮时微微呼吸 */
      const breathe = 0.88 + 0.12 * Math.sin(time * 1.7);
      for (let i = 0; i < lampHalos.length; i++) {
        const sp = lampHalos[i];
        sp.material.opacity = Math.max(0, lampLevel) * 0.5 * breathe;
        sp.visible = lampLevel > 0.02;
      }
      for (let i = 0; i < windowPools.length; i++) {
        const wp = windowPools[i];
        const lit = wp.lit === undefined ? 1 : wp.lit;
        wp.mat.opacity = Math.max(0, lampLevel) * lit * 0.34 * breathe;
        wp.mesh.visible = wp.mat.opacity > 0.01;
      }
      // 路灯：随昼夜明灭（白天熄灭），亮着时微微呼吸
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        // lampLevel 是 daylight 给的 0~1；≤0.02 时彻底关掉光源，省掉一次照明计算
        if (lampLevel <= 0.02) {
          if (l.visible) l.visible = false;
          continue;
        }
        if (!l.visible) l.visible = true;
        l.intensity = (1.15 + Math.sin(time * 1.3 + i) * 0.08) * lampLevel;
      }
    },
  };
}
