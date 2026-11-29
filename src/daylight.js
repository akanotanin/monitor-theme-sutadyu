/* ------------------------------------------------------------------ *
 * 一天里的光：把访客本地时间映射成一套光照参数
 *
 * 小镇原本永远停在「同一个下午」——太阳固定、背景固定、路灯整天亮着。
 * 这里按小时算出一个 0~1 的相位，插值出半球光 / 主光 / 背景与雾 / 路灯强度。
 *
 * ★关键取舍：太阳只做**方位角旋转 + 有限的高度变化**（仰角钳在 30°~70°）。
 *   真按物理让太阳落到地平线，影子会拉到几十个世界单位长，正交阴影相机的
 *   视锥装不下（会突然出现一片没影子的矩形），而且低角度下阴影锯齿严重。
 *   所以「夜」是靠**调暗 + 冷色**表达的，不是靠太阳真的落下去。
 *
 * ★这个文件是纯函数、零 three 依赖：check-daylight.mjs 直接 import 它做边界验证。
 * ------------------------------------------------------------------ */

/** 6 个关键帧：相位 0~1（0 = 00:00，0.5 = 12:00） */
const KEYS = [
  // 深夜：绘本的夜是「蓝灰的墨」，不是黑。环境光留得很足，
  // 让草地、屋顶在最暗的时刻也还有颜色可看，只剩灯是暖的。
  { p: 0.00, hemiSky: '#3f5670', hemiGround: '#2a2f38', hemiInt: 0.88,
    sun: '#9fb6d6', sunInt: 0.26, bg: '#2f3b4d', lamp: 1.00, elev: 34 },
  // 破晓
  { p: 0.23, hemiSky: '#ffd9b8', hemiGround: '#6b6a58', hemiInt: 1.02,
    sun: '#ffb98a', sunInt: 1.05, bg: '#e8cbb0', lamp: 0.85, elev: 30 },
  // 清晨
  { p: 0.33, hemiSky: '#eaf3f8', hemiGround: '#b9a886', hemiInt: 0.98,
    sun: '#fff0cf', sunInt: 2.38, bg: '#e6ecdf', lamp: 0.18, elev: 36 },
  // 正午：暖阳压得住天光（约 2.6:1），影子才立得起来；
  // 太阳压到 46°——原来 68° 太顶光，房子像没有体积的贴纸。
  { p: 0.50, hemiSky: '#eef6fb', hemiGround: '#b9a886', hemiInt: 1.00,
    sun: '#fff6de', sunInt: 2.58, bg: '#e9efe2', lamp: 0.00, elev: 46 },
  // 午后
  { p: 0.68, hemiSky: '#eaf3f8', hemiGround: '#b9a886', hemiInt: 1.00,
    sun: '#fff0cf', sunInt: 2.46, bg: '#e6ecdf', lamp: 0.10, elev: 42 },
  // 黄昏
  { p: 0.78, hemiSky: '#ffcfae', hemiGround: '#8a7560', hemiInt: 1.12,
    sun: '#ff9f6e', sunInt: 1.15, bg: '#f0c4a2', lamp: 0.88, elev: 30 },
  // 入夜
  { p: 0.86, hemiSky: '#8f7f96', hemiGround: '#3c3a44', hemiInt: 0.86,
    sun: '#b39cc8', sunInt: 0.48, bg: '#6a5c72', lamp: 1.00, elev: 30 },
  // 午夜之前回到深夜
  { p: 1.00, hemiSky: '#3f5670', hemiGround: '#2a2f38', hemiInt: 0.88,
    sun: '#9fb6d6', sunInt: 0.26, bg: '#2f3b4d', lamp: 1.00, elev: 34 },
];

const hex2rgb = (h) => {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgb2hex = (c) =>
  '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lerp = (a, b, t) => a + (b - a) * t;
const lerpColor = (a, b, t) => {
  const ca = hex2rgb(a);
  const cb = hex2rgb(b);
  return rgb2hex([lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t)]);
};

/**
 * 取某个相位的全套光照参数。
 * @param {number} phase 0~1（0 = 00:00）；超出范围会回绕
 * @returns {{hemiSky:string, hemiGround:string, hemiInt:number, sun:string,
 *            sunInt:number, bg:string, lamp:number, elev:number}}
 */
export function sampleAt(phase) {
  let p = Number(phase);
  if (!Number.isFinite(p)) p = 0.5;
  p = ((p % 1) + 1) % 1;

  // 找到夹住 p 的两个关键帧
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].p <= p) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const span = b.p - a.p;
  const t = span > 1e-6 ? (p - a.p) / span : 0;

  // ★用 smoothstep 而不是线性：线性插值在关键帧处会有折线感，
  //   按小时连续走的时候能看出「亮度突然拐弯」。smoothstep 让过渡像自然天光。
  const s = t * t * (3 - 2 * t);

  return {
    hemiSky: lerpColor(a.hemiSky, b.hemiSky, s),
    hemiGround: lerpColor(a.hemiGround, b.hemiGround, s),
    hemiInt: lerp(a.hemiInt, b.hemiInt, s),
    sun: lerpColor(a.sun, b.sun, s),
    sunInt: lerp(a.sunInt, b.sunInt, s),
    bg: lerpColor(a.bg, b.bg, s),
    lamp: lerp(a.lamp, b.lamp, s),
    elev: lerp(a.elev, b.elev, s),
  };
}

/** 本地时间（小时，0~24）→ 相位 */
export function phaseOf(date) {
  const d = date instanceof Date ? date : new Date();
  const h = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  return ((h / 24) % 1 + 1) % 1;
}

/**
 * 把主题设置翻译成相位。
 *   auto  → 跟访客本地时间走
 *   day   → 固定正午
 *   dusk  → 固定黄昏
 *   night → 固定深夜
 */
export const FIXED = { day: 0.5, dusk: 0.78, night: 0.02 };
export function resolvePhase(mode, date) {
  if (mode && mode !== 'auto' && Number.isFinite(FIXED[mode])) return FIXED[mode];
  return phaseOf(date);
}

/** 太阳在水平面上的方位角（弧度）：破晓偏东 → 正午居中 → 黄昏偏西
 *
 *  ★必须整圈连续。原来只在 0.23~0.78 之间线性插值、两端 clamp：
 *    p→1⁻ 得 +62°、p→0⁺ 得 -62°，午夜整点方位瞬间翻转 124°，
 *    全场影子会在一帧里换向（夜里 sunInt 虽低到 0.376，但阴影仍在，
 *    贴地看就是「影子突然跳到另一边」）。
 *
 *  这条曲线要同时满足三件事：
 *    ① p=0.5（正午）方位 = 0（正南，影子最短最正）
 *    ② p≈0.23 破晓 = -62°、p≈0.78 黄昏 = +62°（和原来的观感一致）
 *    ③ p=0 两侧极限相同（午夜不跳）
 *  用 sin 绕一整圈正好满足：sin 在 p=0.5 为 0，在 p=0.25/0.75 取 ±1，
 *  p=0 与 p=1 同为 0。峰值 62°，与原来的两端值对齐。
 */
export function sunAzimuth(phase) {
  const p = (((Number(phase) || 0) % 1) + 1) % 1;
  return Math.sin((p - 0.5) * Math.PI * 2) * (62 * Math.PI / 180);
}

export { KEYS };
