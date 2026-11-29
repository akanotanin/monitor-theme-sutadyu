/**
 * 小镇 · 布局与配色
 * 常用坐标与比例统一收在这张常量表：
 * 地图 42.5 × 36.2，河在 x∈[7.15,10.85] 南北向，木桥在 z∈[-1.54,1.54]。
 */

/**
 * 小镇整体放大系数：只放大「位置 / 路宽」，房子、树、人、道具的尺寸都不变。
 * 调这一个数就能把镇子摊开（1 = 原始大小），中间的路不会再挤成一条缝。
 */
export const LAYOUT = 1.3;
export const P = (v) => Math.round(v * LAYOUT * 1000) / 1000;

/* ------------------------------ 地图 ------------------------------ */

export const MAP = { x1: P(-21.25), x2: P(21.25), z1: P(-18.1), z2: P(18.1) };

export const RIVER = {
  centerX: P(9),
  halfWidth: 1.85, // 水面半宽
  waterY: -0.22, // 水面高度
  bedY: -0.6, // 河床顶面
};

export const BRIDGE = { x1: P(9) - 2.35, x2: P(9) + 2.35, z1: -1.54, z2: 1.54, deckY: 0.33 };

/** 可行走的水上平台 */
export const WALKWAYS = [BRIDGE];

export const PLAZA = { x: P(-2), z: P(0), w: P(9), d: P(7) };

export const FARM = {
  x1: P(-14.6),
  x2: P(-4.8),
  z1: P(10.1),
  z2: P(17.2),
  gateZ1: P(12.1),
  gateZ2: P(14.9),
};

/** 石板 / 土路：按网格铺小砖 */
export const PATHS = [
  { x: P(-2), z: P(0), w: P(9), d: P(7), stone: true }, // 广场
  { x: P(-2), z: P(9.2), w: P(2.25), d: P(12.2) },
  { x: P(-2), z: P(-9.4), w: P(2.25), d: P(12.2) },
  { x: P(-10.3), z: P(0), w: P(14.4), d: P(2.15) },
  { x: P(4.7), z: P(0), w: P(4.4), d: P(2.4) },
  { x: P(14.7), z: P(0), w: P(8.2), d: P(2.3) },
  { x: P(-8.8), z: P(8.7), w: P(15.3), d: P(1.65) },
  { x: P(-3.9), z: P(13.6), w: P(3.4), d: P(1.7) },
  { x: P(-8.1), z: P(-3.2), w: P(2.1), d: P(4.4) },
  { x: P(1.2), z: P(-3.8), w: P(2), d: P(5.2) },
  { x: P(-9.7), z: P(7.75), w: P(2), d: P(2.1) },
  { x: P(15.2), z: P(-3), w: P(1.65), d: P(5.8) },
  { x: P(1.1), z: P(11.35), w: P(8.6), d: P(1.55) },
];

/* ------------------------------ 房屋 ------------------------------ */

export const HOUSES = [
  {
    id: 'bakery', name: '麦香面包房', x: P(-9), z: P(-6), width: 4.8, depth: 4,
    wall: '#e9bd78', roof: '#b85f49', roofAlt: '#d47a58', trim: '#704c38',
    door: '#68836a', shutter: '#7e9b78', awning: true, windowStyle: 1, sign: '麦香面包',
  },
  {
    id: 'blue', name: '蓝顶小屋', x: P(1.3), z: P(-7.4), width: 4.1, depth: 3.7,
    wall: '#f0d6a4', roof: '#62899b', roofAlt: '#7ca2ae', trim: '#72533e',
    door: '#b46952', shutter: '#d08368', roofLayers: 5, roofRise: 0.38, dormer: true, windowStyle: 2, sign: '蓝顶小馆',
  },
  {
    id: 'teal', name: '青瓦人家', x: P(-10), z: P(4.8), width: 4.2, depth: 4,
    wall: '#e6a99b', roof: '#5f8c7d', roofAlt: '#7ba291', trim: '#76513d',
    door: '#876493', shutter: '#f0cf91', roofLayers: 7, roofRise: 0.22, gable: true, sign: '青瓦茶寮',
  },
  {
    id: 'orange', name: '橙顶农舍', x: P(4.4), z: P(8.8), width: 4.2, depth: 3.6,
    wall: '#b9c795', roof: '#c17b4f', roofAlt: '#da9863', trim: '#6e533c',
    door: '#65859b', shutter: '#8b9e6b', roofLayers: 5, roofRise: 0.34, windowStyle: 1, sign: '橙顶果蔬',
  },
  {
    id: 'cabin', name: '紫顶木屋', x: P(16.3), z: P(-7), width: 3.8, depth: 3.6,
    wall: '#d8b586', roof: '#7d6a91', roofAlt: '#9980a5', trim: '#674d3c',
    door: '#9c5f49', shutter: '#8c9d72', roofLayers: 4, roofRise: 0.24, cabin: true, windowStyle: 2, sign: '紫顶工坊',
  },
];

/* ------------------------------ 装饰位置 ------------------------------ */

export const LAMPS = [
  [P(-5.5), P(-0.8)], [P(1.7), P(-2.75)], [P(-5.5), P(6.6)], [P(-2.9), P(10.1)],
  [P(5.7), P(-1.75)], [P(12.4), P(-2.2)], [P(18.4), P(-2.65)],
];

export const BENCHES = [
  [P(-3.8), P(-2.3), 0], [P(0.8), P(-2.2), Math.PI], [P(17), P(2.8), 0],
];

export const PLANTERS = [
  [P(-5.25), P(1.1), 1.15, 2.05], [P(1.25), P(0.95), 1.2, 1.8], [P(-6.2), P(-3.15), 1.5, 0.7],
  [P(3.9), P(-5.1), 1.1, 1.8], [P(-12.6), P(7.15), 1.3, 0.75], [P(13.25), P(-4.7), 1.4, 0.8],
  [P(19), P(5.3), 1, 2.1],
];

export const CRATES = [
  [P(-12.15), P(-4.1), 0.72, 0], [P(-12.25), P(-3.35), 0.58, 0.3], [P(3.85), P(-6.1), 0.68, 0],
  [P(3.65), P(12.55), 0.74, 0.2], [P(18.6), P(-4.85), 0.68, 0], [P(17.65), P(5.55), 0.62, 0.4],
];

export const BARRELS = [[P(-11.95), P(-3.45)], [P(-7.3), P(7.35)]];

const FN = (n) => Math.round(n * LAYOUT);
export const FENCES = [
  { x1: P(-14.6), z1: P(10.1), x2: P(-14.6), z2: P(17.2), n: FN(6) },
  { x1: P(-14.6), z1: P(17.2), x2: P(-4.8), z2: P(17.2), n: FN(8) },
  { x1: P(-14.6), z1: P(10.1), x2: P(-4.8), z2: P(10.1), n: FN(8) },
  { x1: P(-4.8), z1: P(10.1), x2: P(-4.8), z2: P(12.1), n: FN(2) },
  { x1: P(-4.8), z1: P(14.9), x2: P(-4.8), z2: P(17.2), n: FN(2) },
  { x1: P(-17.2), z1: P(-1.8), x2: P(-12.6), z2: P(-1.8), n: FN(4) },
  { x1: P(-16.8), z1: P(9.1), x2: P(-12.3), z2: P(9.1), n: FN(4) },
];

/**
 * 镇内的一处高台：3 级台阶 + 一圈矮挡土墙，台面比街面高 0.55。
 * ★为什么加它：镇内地面一直是完全平的，镜头拉远之后整张图像一张贴纸。
 *   一处 0.55 高的台地把前后景分开，也让"走上台阶"成为镇子里唯一的地形动作。
 * 坐标系与世界一致（不是 P() 设计单位）。
 */
export const TERRACE = {
  /* ★位置是量过的：
     - 面包房碰撞盒 x -15.07..-8.33、z -10.65..-4.95；
     - 北去的土路 x -4.06..-1.14；
     台地放在两者之间空出来的那条草带上（x -8.0..-5.2、z -10.1..-7.1）：
     西边留 1.1 贴着房子走，东边留 1.1 接土路，南面正对广场——三个方向都能过。 */
  x: -6.9, z: -8.6,
  w: 2.8, d: 3.0,
  h: 0.55,
  stepD: 0.95,           // 台阶进深（在 +z 一侧，朝广场）
  stepW: 1.6,            // 台阶宽度
};

export const SIGN = { x: P(-4.7), z: P(3.65) };
export const FOUNTAIN = { x: P(-2), z: P(0) };

/** 固定树 [x, z, scale] */
export const TREES = [
  [P(-19), P(-15), 1.15], [P(-16.7), P(-15.8), 1], [P(-13.8), P(-15.2), 1.2], [P(-5), P(-15.8), 1.05],
  [P(4.8), P(-15.4), 1.15], [P(-19), P(-10.8), 1.1], [P(-18.7), P(-5.5), 1], [P(-19), P(1.2), 1.2],
  [P(-18.8), P(6.1), 1], [P(-19), P(13.4), 1.1], [P(-17.1), P(16.2), 1], [P(-3.9), P(-12.8), 0.9],
  [P(5), P(-11.9), 0.9], [P(-15.6), P(2.7), 0.85], [P(-15.9), P(7.1), 0.95],
];

/** 灌木 [x, z] */
export const BUSHES = [
  [P(-16), P(11)], [P(-16.5), P(14)], [P(-15.8), P(17.5)], [P(-6), P(-11)], [P(-3), P(-12)], [P(4), P(-13)],
  [P(5.8), P(-10)], [P(19), P(-10)], [P(20), P(-6)], [P(20), P(-1)], [P(20), P(8)], [P(18), P(10)], [P(14), P(9)],
  [P(-17), P(-9)], [P(-17), P(-6)], [P(-16), P(1)], [P(-14), P(8)], [P(5), P(14)], [P(6), P(12)], [P(-12), P(-11)],
  [P(-18), P(3)], [P(3), P(16)],
];

/** 村民 */
export const NPCS = [
  {
    id: 'lulu', name: '露露', x: P(0.75), z: P(3.15),
    shirt: '#d98578', pants: '#6d8294', accent: '#f3cf7d', hair: '#71503d',
    lines: [
      '今天的风是蜂蜜色的。喷泉边的小花，昨天才刚刚开呢。',
      '过桥以后有一片野餐草地。慢慢走过去，别错过河边的小鸭子。',
      '小镇不赶时间，你也可以不赶时间。',
    ],
  },
  {
    id: 'ahe', name: '阿禾', x: P(-3.35), z: P(13.25),
    shirt: '#e4b45f', pants: '#718258', accent: '#ba6748', hair: '#624738', hat: '#c99a58',
    lines: [
      '田里的南瓜已经熟啦，靠近后按 E 就能采摘。摘下的都是你的！',
      '泥土香比什么都让人安心。今天卷心菜也长得精神抖擞。',
      '累了就在田边坐一会儿，庄稼也需要晒晒太阳。',
    ],
  },
  {
    id: 'noah', name: '诺亚', x: P(14.2), z: P(1.25),
    shirt: '#78958a', pants: '#765f52', accent: '#e3c58a', hair: '#50443e', hat: '#718164',
    lines: [
      '木桥刚检修过，放心走吧。顺着小路向北，能看见紫色屋顶的木屋。',
      '树林里的蘑菇不能乱吃，不过看看也很可爱，对吧？',
      '听，溪水把今天的故事又讲了一遍。',
    ],
  },
];

export const PLAYER_START = { x: P(-0.3), z: P(2.2) };

/** 作物 */
export const CROPS = [
  { type: 'pumpkin', name: '金色南瓜' },
  { type: 'cabbage', name: '脆叶卷心菜' },
  { type: 'sunflower', name: '太阳花' },
  { type: 'turnip', name: '甜菜根' },
];

/* ------------------------------ 配色 ------------------------------ */

export const C = {
  dirtBase: 0x6f5a43,
  /* 绘本风的草地不是「薄荷绿」，是带黄的橄榄绿：日照处发金、背光处发蓝。
     明度压在一个窄带里——整片草地要像同一种颜料铺的，靠光而不是靠色块分层次。 */
  grassWest: 0x92b954,
  grassEast: 0x90b551,
  rim: 0x7f9170,
  edge: [0x6f5541, 0x806047, 0x8c6a4b],
  patch: [0x8da758, 0x92ac5d, 0x80994b, 0x96b063, 0x86a052, 0x7c9448],
  /* 土路：吉卜力的路是"被踩出来的沙土"，不是金黄色。
     原来 0xcfa977 在暖光下会发橙，压成灰沙色。 */
  dirtPath: 0xcdb489,
  /* 广场砖：四个色**互相靠得很近**。原来差 20 多个色阶，铺出来像棋盘格。 */
  pathTiles: [0xd6bd94, 0xd9c19a, 0xd2b88e, 0xdcc6a0],
  stoneBase: 0xb7a894,
  stoneTiles: [0xd8cdb8, 0xd2c6b0, 0xdcd2be, 0xcdc1ab],
  water: 0x4e93a8,
  waterShallow: 0x8ec6b8,
  riverbed: 0x3c6f78,
  bankStone: [0x9c9270, 0xa89d79, 0x8b886b],
  wood: 0xa87b52,
  woodLight: [0xa87b52, 0xb5885a, 0xc09262],
  woodDark: 0x77573d,
  woodMid: 0x9a7249,
  trunk: 0x8a6240,
  flowers: [0xe88783, 0xf0c45e, 0xb39aca, 0xf5dfac, 0xdc7894],
  grass: [0x7d9459, 0x8ba263, 0x98ac6c],
  /* 树冠：吉卜力的绿是「黄绿 → 橄榄 → 深蓝绿」的四级，
     受光面偏黄、阴影偏蓝，中间不要跳色。 */
  leaves: [
    ['#4b6b41', '#68854a', '#87a057', '#a3b96d'],
    ['#57724a', '#718c52', '#8ea65e', '#aabf74'],
    ['#44655c', '#5d8a6c', '#7ba379', '#96b98a'],
    ['#77854a', '#8f9c55', '#a6b264', '#bcc57a'],
  ],
};

/* ------------------------------ 几何小工具 ------------------------------ */

/** 河面范围（南北向，贯穿整张地图）。r = 判定半径：脚不能踩进水里，半个身子也不行 */
export function isInRiver(x, z, r = 0) {
  return x > RIVER.centerX - RIVER.halfWidth - r && x < RIVER.centerX + RIVER.halfWidth + r && Math.abs(z) < MAP.z2 + 2 + r;
}

/** 木桥桥面 */
export function isOnBridge(x, z) {
  return x > BRIDGE.x1 && x < BRIDGE.x2 && z > BRIDGE.z1 && z < BRIDGE.z2;
}

/** 站上去之后脚底的高度 */
/** 是否落在台地范围内（含台阶坡道） */
function terraceHeight(x, z) {
  const { x: cx, z: cz, w, d, h, stepD, stepW } = TERRACE;
  const inX = Math.abs(x - cx) <= w / 2;
  const inZ = Math.abs(z - cz) <= d / 2;
  if (inX && inZ) return h;
  // 台阶：台地南侧一条，越往南越低，走到街上正好接回 0.1
  const stepX = Math.abs(x - cx) <= stepW / 2;
  const stepZ1 = cz + d / 2;
  if (stepX && z > stepZ1 && z <= stepZ1 + stepD) {
    const t = 1 - (z - stepZ1) / stepD;
    const steps = 3;
    return 0.1 + (h - 0.1) * (Math.ceil(t * steps) / steps);
  }
  return null;
}

export function groundHeightAt(x, z) {
  const th = terraceHeight(x, z);
  if (th !== null) return th;
  if (isOnBridge(x, z)) {
    // 桥头做一点缓坡，走上去不会突然弹一下
    if (x < BRIDGE.x1 + 0.9) return 0.1 + (BRIDGE.deckY - 0.1) * ((x - BRIDGE.x1) / 0.9);
    if (x > BRIDGE.x2 - 0.9) return 0.1 + (BRIDGE.deckY - 0.1) * ((BRIDGE.x2 - x) / 0.9);
    return BRIDGE.deckY;
  }
  return 0.1;
}
