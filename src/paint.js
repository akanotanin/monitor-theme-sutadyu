/**
 * 绘本风（吉卜力式）渲染管线
 *
 * 和「赛璐璐」相反，这条路子要的是**柔和**：
 *   · 光：暖阳 + 冷天光，暗部不死黑（抬到纸白里带一点暖灰）；
 *   · 色：降饱和、偏暖、低对比，绿里带黄、蓝里带灰，像水粉/水彩铺出来的；
 *   · 边：不描黑线。轮廓只是**稍微压暗一点点**、并且是柔的（宽半径采样），
 *         远看是「画出来的一笔」，不是墨线；
 *   · 面：叠一层纸纹颗粒 + 低频色斑，让平涂的体素表面不那么"塑料"。
 *
 * 管线结构（三趟）：
 *   ① 颜色 → HalfFloat 离屏 RT（线性空间，方便调色）
 *   ② 法线 → 第二张 RT（给轮廓用；只算粗糙的软边，不做描边）
 *   ③ 合成 → 全屏四边形：柔化轮廓 + 冷暖分离 + 纸纹 + 暗角 + sRGB 编码
 *
 * 卡片层（layer 3）在合成之后直接画到画布上：UI 不该被调色，也不该被纸纹糊掉。
 *
 * 调试开关（URL 参数，同时挂在 window.__PAINT__ 上）：
 *   ?paint=0      关掉整条管线，退回直出
 *   ?edge=0..1    轮廓压暗强度（0 = 完全不要轮廓）
 *   ?ss=0.85      内部渲染倍率（<1 会更柔一点，像纸面的软）
 */

import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 * 调色板
 * ------------------------------------------------------------------ */

export const PAINT = {
  /** 暗部染色：不是紫，是带灰的蓝绿——吉卜力片子里的阴影就是这个色相 */
  shadowTint: '#b4c6ea',
  /** 亮部染色：暖到发奶油，但不能黄（黄了像夕阳贴图） */
  sunTint: '#fff0d2',
  /** 轮廓压暗用的颜色：深橄榄褐，绝不是黑色 */
  edgeTint: '#8f8a6a',
  /** 纸色：暗部往这里抬，模拟水彩纸的透白 */
  paper: '#f6efdd',
};

/**
 * 把染色归一化到「亮度 1」。
 * ★为什么不直接用十六进制色相乘：相乘会连亮度一起乘掉，
 *   #c2cbd8 的线性亮度只有 0.55，等于给整幅图暗了将近一半——第一版就是这么发灰的。
 *   归一化之后它只改变色相（阴影偏蓝）、不改曝光。
 */
function unitLuma(hex) {
  const c = new THREE.Color(hex);
  const l = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  return l > 1e-5 ? c.multiplyScalar(1 / l) : c;
}

/* ------------------------------------------------------------------ *
 * 材质
 * ------------------------------------------------------------------ */

/**
 * 体素/角色统一材质：Lambert 的纯漫反射，没有高光——水粉画里没有镜面反射。
 *
 * ★为什么还要 onBeforeCompile 再补两笔：Lambert 出来的面是「干净的」，
 *   一眼就是 3D。吉卜力那种手绘感来自**每一块面都有点不匀**——
 *   所以给反照率乘一层世界空间噪声（笔触），再按高度压一点接触阴影（假的 AO）。
 *   两者都在世界空间里算，所以镜头怎么动，纹理都贴在物体上，不会像屏幕噪点那样"飘"。
 *
 * @param {object} [opts]
 */
export function paintMaterial(opts = {}) {
  const { brush = true, contactAO = true, ...rest } = opts;
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    ...rest,
  });

  if (!brush && !contactAO) return mat;

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaintPos;\nvarying vec3 vPaintN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vPaintPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vPaintN = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
varying vec3 vPaintPos;
varying vec3 vPaintN;
float p_hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
// 三线性 value noise：便宜，够当笔触
float p_noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(p_hash(i + vec3(0, 0, 0)), p_hash(i + vec3(1, 0, 0)), f.x),
        mix(p_hash(i + vec3(0, 1, 0)), p_hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(p_hash(i + vec3(0, 0, 1)), p_hash(i + vec3(1, 0, 1)), f.x),
        mix(p_hash(i + vec3(0, 1, 1)), p_hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
  ${brush ? `
  {
    // 笔触：低频定"块"，中频定"刷痕"。频率压得比第一版低一档——
    // 3.7 那档出来是「泥点」，不是笔触。
    float n = p_noise(vPaintPos * 0.34) * 0.62 + p_noise(vPaintPos * 1.15) * 0.30
            + p_noise(vPaintPos * 3.1) * 0.08;
    diffuseColor.rgb *= 0.94 + n * 0.115;
    // 灰泥颗粒：高频、很轻，专治"墙体像塑料板"
    float plaster = p_noise(vPaintPos * 7.5) - 0.5;
    diffuseColor.rgb *= 1.0 + plaster * 0.055;
    // 极轻的色温抖动：受光面偏暖、背光面偏冷，像颜料没调匀
    diffuseColor.rgb *= mix(vec3(0.985, 1.0, 0.99), vec3(1.02, 1.0, 0.975), n);
  }` : ''}
  ${contactAO ? `
  {
    // 接触阴影：只压"立面"的根部（草地是水平的，压了会整片发脏）。
    // 3D 图里物体看起来"浮"在草地上，缺的就是这层根部的暗。
    float wall = 1.0 - smoothstep(0.45, 0.92, abs(vPaintN.y));
    float root = mix(0.80, 1.0, smoothstep(0.05, 1.70, vPaintPos.y));
    diffuseColor.rgb *= mix(1.0, root, wall);
  }` : ''}`);
  };

  mat.customProgramCacheKey = () => `paint-${brush ? 1 : 0}-${contactAO ? 1 : 0}`;
  return mat;
}

/* ------------------------------------------------------------------ *
 * 合成
 * ------------------------------------------------------------------ */

const QUAD_VS = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMPOSITE_FS = /* glsl */`
precision highp float;

uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tNormal;

uniform vec2  uRes;
uniform float uNear;
uniform float uFar;
uniform float uEdgeRadius;   // 轮廓采样半径（像素）
uniform float uEdgeThresh;   // 深度台阶阈值（世界单位）
uniform float uEdgeDark;     // 轮廓压暗强度 0~1
uniform vec3  uEdgeTint;
uniform vec3  uShadowTint;
uniform vec3  uSunTint;
uniform vec3  uPaper;
uniform float uPaperMix;     // 暗部抬到纸白的比例
uniform float uSat;
uniform float uContrast;
uniform float uWarm;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
uniform float uExposure;
uniform vec2  uFogRange;
uniform vec3  uSky;
uniform float uSkyMix;
uniform float uBlack;
uniform vec3  uEdgeTintD;
uniform vec3  uSkyD;

// 云影/树隙光斑：世界空间里缓慢漂移的一层软噪声
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamFwd;
uniform vec2  uViewSize;
uniform float uDapple;
uniform float uDappleScale;
uniform vec2  uDappleDrift;

varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// 低频色斑：两层 value noise，给平涂面一点「刷过」的不匀
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float linZ(vec2 uv) {
  return uNear + texture2D(tDepth, uv).x * (uFar - uNear);
}

/** 正交相机下的世界坐标重建：屏幕 uv + 线性深度 → 世界空间 */
vec3 worldAt(vec2 uv, float z) {
  vec2 ndc = uv * 2.0 - 1.0;
  return uCamPos + uCamRight * (ndc.x * uViewSize.x * 0.5)
                + uCamUp * (ndc.y * uViewSize.y * 0.5)
                + uCamFwd * z;
}

/**
 * 云影：两层噪声叠出来的缓慢明暗。
 * ★为什么只压「朝上的面」：云影落在屋顶和草地上，落在墙上是错的——
 *   墙面的法线在 xz 平面里，用 normal.y 做遮罩刚好把墙排除掉。
 */
float dappleAt(vec3 wp, float ny) {
  if (uDapple <= 0.0001) return 1.0;
  vec2 q = wp.xz * uDappleScale + uDappleDrift;
  float n = vnoise(q) * 0.62 + vnoise(q * 2.3) * 0.38;
  float mask = smoothstep(0.52, 0.78, n);
  float up = smoothstep(0.25, 0.7, ny);
  return 1.0 - uDapple * mask * up;
}

vec3 linearToSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec3 color = texture2D(tColor, vUv).rgb;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float z = linZ(vUv);

  /* ---------------- ① 云影（树隙光斑） ---------------- */
  if (uDapple > 0.0001 && z < uFar - 0.5) {
    vec3 nrm = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
    color *= dappleAt(worldAt(vUv, z), nrm.y);
  }

  /* ---------------- ② 柔和轮廓 ---------------- */
  float edge = 0.0;
  if (uEdgeDark > 0.001 && z < uFar - 0.5) {
    vec2 px = uEdgeRadius / uRes;
    float e = 0.0;
    for (int i = 0; i < 2; i++) {
      vec2 o = px * (1.0 + float(i) * 0.9);
      e = max(e, abs(z - linZ(vUv + vec2(o.x, 0.0))));
      e = max(e, abs(z - linZ(vUv - vec2(o.x, 0.0))));
      e = max(e, abs(z - linZ(vUv + vec2(0.0, o.y))));
      e = max(e, abs(z - linZ(vUv - vec2(0.0, o.y))));
    }
    edge = smoothstep(uEdgeThresh, uEdgeThresh * 4.0, e);
    float farFade = 1.0 - smoothstep(uFogRange.x, uFogRange.y, z) * 0.85;
    edge *= farFade;
  }

  /* ---------------- ③ 冷暖分离（线性空间） ---------------- */
  float warm = smoothstep(0.015, 0.42, luma);
  color *= mix(uShadowTint, uSunTint, warm);
  color = mix(color, color * vec3(1.02, 1.0, 0.96), uWarm);

  /* ---------------- ④ 曝光 + 高光肩（线性） ---------------- */
  color *= uExposure;
  vec3 over = max(color - 0.92, vec3(0.0));
  float overMax = max(over.r, max(over.g, over.b));
  color = min(color - over * 0.45 * smoothstep(0.0, 0.5, overMax), vec3(1.0));

  /* ---------------- ⑤ 暗部抬纸白（线性，量很小） ---------------- */
  float dark = 1.0 - smoothstep(0.0, 0.16, luma);
  color = mix(color, uPaper * (0.62 + 0.38 * luma), dark * uPaperMix);

  /* ================================================================
   * 到此为止都是「光」。下面是「画」——换到显示空间再调，
   * 因为对比、黑位、饱和度在 sRGB 里调才符合眼睛对颜料的预期；
   * 在线性空间里压对比，暗部会先糊成一片灰。
   * ================================================================ */
  vec3 c = linearToSRGB(color);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));

  // ⑥ 对比 S：以 0.5 为支点，把中间调往外推
  c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
  // ⑦ 黑位：切掉最底下那层浮灰，暗部才「实」
  c = max(c - uBlack, vec3(0.0)) / max(1.0 - uBlack, 0.001);
  // ⑧ 饱和度：显示空间里加，颜色不会发脏
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);

  /* ---------------- ⑨ 轮廓压暗 ---------------- */
  if (edge > 0.001) c = mix(c, c * uEdgeTintD, edge * uEdgeDark);

  /* ---------------- ⑩ 画布质感 ----------------
     三层：纸纤维（1px）· 水彩不匀（~1/26 屏）· 排笔方向（横向拉长） */
  if (uGrain > 0.0) {
    vec2 pix = floor(vUv * uRes);
    float fine = hash(pix) - 0.5;
    float blot = vnoise(pix / 26.0) - 0.5;
    float brush = vnoise(vec2(pix.x / 120.0, pix.y / 11.0)) - 0.5;
    float canvas = fine * 0.34 + blot * 0.42 + brush * 0.24;
    c *= 1.0 + canvas * uGrain;
  }

  /* ---------------- ⑪ 天际色 + 暗角 ---------------- */
  if (uSkyMix > 0.0) {
    float haze = smoothstep(uFogRange.x * 0.75, uFogRange.y, z);
    /* 空气透视是"冷"的：用一层蓝灰，而不是把天色混进来（天色偏绿，会让远处发灰绿） */
    vec3 air = mix(uSkyD, vec3(0.78, 0.84, 0.90), 0.55);
    c = mix(c, air, haze * uSkyMix);
  }
  vec2 q = vUv - 0.5;
  c *= 1.0 - uVignette * dot(q, q) * 2.0;

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const OVERLAY_LAYER = 2;
export const UI_LAYER = 3;

export const OVERLAY_LAYERS = (() => {
  const l = new THREE.Layers();
  l.set(OVERLAY_LAYER);
  return l;
})();

export const UI_LAYERS = (() => {
  const l = new THREE.Layers();
  l.set(UI_LAYER);
  return l;
})();

export class PaintPipeline {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene
   */
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.enabled = true;
    this.edgeDark = 0.32;
    this.edgeRadius = 3.2;
    this.edgeThresh = 0.05;
    this.ss = 1.0;
    this.width = 1;
    this.height = 1;
    this.uiGroup = null;
    this.overlayScanAt = -1;

    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;

    this.rtColor = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      depthTexture,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.rtNormal = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.normalMaterial = new THREE.MeshNormalMaterial();

    this.uniforms = {
      tColor: { value: this.rtColor.texture },
      tDepth: { value: depthTexture },
      uRes: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.1 },
      uFar: { value: 150 },
      uEdgeRadius: { value: this.edgeRadius },
      uEdgeThresh: { value: this.edgeThresh },
      uEdgeDark: { value: this.edgeDark },
      uEdgeTint: { value: new THREE.Color(PAINT.edgeTint) },
      uEdgeTintD: { value: new THREE.Color(PAINT.edgeTint).convertLinearToSRGB() },
      uBlack: { value: 0.035 },
      uSkyD: { value: new THREE.Color('#cfe0e8').convertLinearToSRGB() },
      uShadowTint: { value: unitLuma(PAINT.shadowTint) },
      uSunTint: { value: unitLuma(PAINT.sunTint) },
      uPaper: { value: new THREE.Color(PAINT.paper) },
      uPaperMix: { value: 0.05 },
      uSat: { value: 1.16 },
      uContrast: { value: 0.52 },
      uWarm: { value: 0.05 },
      uVignette: { value: 0.16 },
      uGrain: { value: 0.16 },
      uTime: { value: 0 },
      uExposure: { value: 1.05 },
      uFogRange: { value: new THREE.Vector2(55, 110) },
      tNormal: { value: this.rtNormal.texture },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uViewSize: { value: new THREE.Vector2(32, 24) },
      uDapple: { value: 0.20 },
      uDappleScale: { value: 0.034 },
      uDappleDrift: { value: new THREE.Vector2() },
      uSky: { value: new THREE.Color('#cfe0e8') },
      uSkyMix: { value: 0.05 },
    };

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: QUAD_VS,
        fragmentShader: COMPOSITE_FS,
        depthTest: false,
        depthWrite: false,
      }),
    );
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  /** 卡片层：合成之后原样画上去，不调色、不叠纸纹 */
  setUiGroup(group) {
    this.uiGroup = group;
  }

  /** 精灵/点/线不进法线 pass；卡片单独一层 */
  syncOverlayLayers(now) {
    if (now - this.overlayScanAt < 0.5) return;
    this.overlayScanAt = now;
    this.scene.traverse((o) => {
      if ((o.isSprite || o.isPoints || o.isLine) && o.layers.mask !== OVERLAY_LAYERS.mask) {
        o.layers.set(OVERLAY_LAYER);
      }
    });
    if (this.uiGroup) {
      this.uiGroup.traverse((o) => {
        if (o.isSprite || o.isPoints || o.isLine) o.layers.set(UI_LAYER);
      });
    }
  }

  setSize(width, height, pixelRatio) {
    const dpr = this.ss * pixelRatio;
    const w = Math.max(2, Math.round(width * dpr));
    const h = Math.max(2, Math.round(height * dpr));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.rtColor.setSize(w, h);
    this.rtNormal.setSize(w, h);
    this.uniforms.uRes.value.set(w, h);
  }

  syncUniforms(camera, scene, dt, time) {
    const u = this.uniforms;
    // 相机基向量：合成里要用它把屏幕坐标还原成世界坐标（云影必须贴在地上）
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    u.uCamPos.value.set(e[12], e[13], e[14]);
    u.uCamRight.value.set(e[0], e[1], e[2]).normalize();
    u.uCamUp.value.set(e[4], e[5], e[6]).normalize();
    u.uCamFwd.value.set(-e[8], -e[9], -e[10]).normalize();
    u.uViewSize.value.set(
      (camera.right - camera.left) || 32,
      (camera.top - camera.bottom) || 24,
    );
    u.uDappleDrift.value.set(time * 0.045, time * 0.028);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uTime.value = time;
    u.uEdgeRadius.value = this.edgeRadius * this.ss;
    u.uEdgeThresh.value = this.edgeThresh;
    u.uEdgeDark.value = this.edgeDark;

    const fog = scene.fog;
    if (fog) u.uFogRange.value.set(fog.near, fog.far);

    // 天空色随昼夜走：合成里的远景雾霭要跟场景背景同色，不然天地会分层
    const bg = scene.background;
    if (bg && bg.isColor) {
      u.uSky.value.copy(bg);
      u.uSkyD.value.copy(bg).convertLinearToSRGB();
      const l = bg.r * 0.2126 + bg.g * 0.7152 + bg.b * 0.0722;
      u.uSkyMix.value = 0.03 + 0.09 * Math.min(1, Math.max(0, (l - 0.04) / 0.3));
      u.uVignette.value = 0.16 + 0.10 * (1 - Math.min(1, l / 0.25));
      /* ★夜里要换一套影调：同一套 S 曲线压在暗场上，会把整个镇子压成黑块。
         白天对比 0.52、夜里 0.30；黑位几乎归零；曝光再抬一档——
         吉卜力的夜是蓝得发亮，不是黑成一片。 */
      const night = 1 - Math.min(1, Math.max(0, (l - 0.05) / 0.30));
      u.uContrast.value = 0.52 - night * 0.24;
      u.uBlack.value = 0.035 * (1 - night * 0.9);
      u.uExposure.value = 1.05 + night * 0.45;
    }
    void dt;
  }

  render(camera, scene, dt, time) {
    if (!this.enabled) {
      this.renderer.shadowMap.autoUpdate = true;
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }
    this.syncOverlayLayers(time);
    this.syncUniforms(camera, scene, dt, time);

    const renderer = this.renderer;
    const cameraLayers = camera.layers;
    const prevMask = cameraLayers.mask;
    const hadUi = cameraLayers.test(UI_LAYERS);
    const hadOverlay = cameraLayers.test(OVERLAY_LAYERS);

    /* ★阴影图一帧只算一次。
       three 默认 autoUpdate=true，每次 render() 都会重画一遍阴影贴图；
       这条管线一帧要 render 三次（颜色 / 法线 / 卡片），不开这个开关就是三倍阴影开销。 */
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    // ① 颜色：世界 + 世间的精灵（烟/雨/光点），不含卡片
    if (hadUi) cameraLayers.disable(UI_LAYER);
    renderer.setRenderTarget(this.rtColor);
    renderer.render(scene, camera);

    // ② 法线（只给轮廓用）
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    if (hadOverlay) cameraLayers.disable(OVERLAY_LAYER);
    scene.overrideMaterial = this.normalMaterial;
    scene.background = null;
    renderer.setRenderTarget(this.rtNormal);
    renderer.render(scene, camera);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;

    // ③ 合成
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCamera);

    // ④ 卡片：盖在成品上（背景要摘掉，否则会把合成图刷成天色）
    if (hadUi) {
      cameraLayers.mask = UI_LAYERS.mask;
      const prevAutoClear = renderer.autoClear;
      scene.background = null;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = prevAutoClear;
      scene.background = prevBackground;
    }

    cameraLayers.mask = prevMask;
  }

  setEnabled(on) {
    this.enabled = on !== false;
    return this.enabled;
  }

  dispose() {
    this.rtColor.dispose();
    this.rtNormal.dispose();
    this.rtColor.depthTexture?.dispose();
  }
}

export default PaintPipeline;
