// 星图：把素材库画成 3D 神经网络。
// 数据来自 /api/graph；ForceGraph3D、THREE、UnrealBloomPass、CSS2DRenderer/CSS2DObject 来自 vendor/graph-lib.js。

const el = document.getElementById("graph");
const panel = document.getElementById("panel");

// 访客模式：个人网站里的只读星图（页面在 app/templates/site/starmap.html，数据由 app/sitegen.py 生成）。
// window.IMAP_VISITOR = { data: 数据地址, embed: 是否嵌在首页里 }。访客模式下没有编辑、公开开关、升级庆祝；
// 嵌在首页时关掉滚轮缩放，免得往下翻页面时变成缩放星图
const VISITOR = window.IMAP_VISITOR ?? null;
// 个人网站给英文读者看：访客模式的界面文字用英文，本地星图还是中文
const tr = (zh, en) => (VISITOR ? en : zh);
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;   // 英文单复数：1 file / 2 files
const LABEL_MAX = 28;             // 星星旁边的名字最多多宽：汉字算 2，英文字母算 1（14 个汉字或 28 个字母）
const countEntries = (n) => tr(`${n} 条经历`, some(n, "experience"));
const countLinked = (n) => tr(`关联 ${n} 个条目`, `linked to ${some(n, "experience")}`);

const state = {
  hoverNode: null,
  selected: null,
  hiddenKinds: new Set(),
  lowFx: false,
  layered: false,
  minYear: 0,
  dragging: null,
  celebrating: false,  // 正在播放升级庆祝
  group: null,         // 点亮面板里点了某个等级后，一起高亮的那组节点
  achvCollapsed: false,
  linkMode: "simple",  // 连线开关，见 linkModeAllows()
  drawerCollapsed: false,  // 左栏抽屉收起
  immersive: false,        // 沉浸模式（不记住，每次打开都是正常模式）
  userMoved: false,  // 用户动过镜头或拖过小球后，就不再自动调整镜头
};
const highlightNodes = new Set();
const highlightLinks = new Set();

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const BG_COLOR = 0x05060b;

// 深色背景上，把类型颜色的饱和度稍微降一点，看起来更协调
const tone = (hex) => new THREE.Color(hex).offsetHSL(0, -0.12, 0.02);

// ---------------------------------------------------------------- 小球外观

function canvasTexture(size, draw) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d"), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 柔和光晕：中心亮、向外透明
const GLOW_TEXTURE = canvasTexture(128, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,.9)");
  g.addColorStop(0.3, "rgba(255,255,255,.18)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

// 待完善条目外面的橙色虚线光圈
const RING_TEXTURE = canvasTexture(128, (ctx, s) => {
  ctx.strokeStyle = "#ffa94d";
  ctx.lineWidth = 4;
  ctx.setLineDash([9, 8]);
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2);
  ctx.stroke();
});

// 恒星日冕：一圈长短交错、向外渐隐的光芒
const CORONA_TEXTURE = canvasTexture(256, (ctx, s) => {
  ctx.translate(s / 2, s / 2);
  for (let i = 0; i < 16; i++) {
    ctx.rotate((Math.PI * 2) / 16);
    const len = (s / 2) * (i % 2 ? 0.55 : 0.95);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, "rgba(255,255,255,.85)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, 3);
    ctx.fill();
  }
});

// 升级冲击波：一圈实心光环
const SHOCK_TEXTURE = canvasTexture(256, (ctx, s) => {
  ctx.strokeStyle = "rgba(255,255,255,.95)";
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 18;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - 24, 0, Math.PI * 2);
  ctx.stroke();
});

// 分支 Lv4 的柔光晕：中间空、贴着球边最亮、向外慢慢散开（不是一道清晰的环）
const SOFT_HALO_TEXTURE = canvasTexture(128, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.38, "rgba(255,255,255,0)");
  g.addColorStop(0.5, "rgba(255,255,255,.6)");
  g.addColorStop(0.62, "rgba(255,255,255,.2)");
  g.addColorStop(0.8, "rgba(255,255,255,.04)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

// 分支 Lv5 的十字星芒：上下左右四道细长光芒。中间留空，光芒从球的边缘外才亮起，闪的时候不会把球盖住
const SPARKLE_TEXTURE = canvasTexture(256, (ctx, s) => {
  ctx.translate(s / 2, s / 2);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    const g = ctx.createLinearGradient(0, 0, s / 2, 0);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.14, "rgba(255,255,255,0)");
    g.addColorStop(0.22, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,.4)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(s / 2, 0);
    ctx.lineTo(0, 6);
    ctx.fill();
  }
});

// “玻璃珠”材质：中心暗而通透，边缘一圈亮的轮廓光（Fresnel 效果），像显微镜下的神经元胞体
function orbMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      color: { value: color },
      opacity: { value: 1 },
      intensity: { value: 1 },
    }]),
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float opacity;
      uniform float intensity;
      varying vec3 vNormal;
      varying vec3 vView;
      #include <fog_pars_fragment>
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
        vec3 c = mix(color * 0.22, color * 1.05 + vec3(0.08), rim) * intensity;
        gl_FragColor = vec4(c, mix(0.3, 1.0, rim) * opacity);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
}

// 按宽度截短名字，太长的加省略号（悬停信息卡里总是全名）
function shortName(text) {
  const wide = (ch) => (ch.codePointAt(0) > 0x2e7f ? 2 : 1);
  const chars = [...text];
  if (chars.reduce((sum, ch) => sum + wide(ch), 0) <= LABEL_MAX) return text;
  let used = 1, out = "";  // 省略号占 1
  for (const ch of chars) {
    used += wide(ch);
    if (used > LABEL_MAX) break;
    out += ch;
  }
  return out.trimEnd() + "…";
}

function makeLabel(node) {
  const div = document.createElement("div");
  div.className = `node-label ${node.type}${node.featured ? " featured" : ""}`;
  div.textContent = shortName(node.label);
  div.style.setProperty("--c", node.color);
  const label = new CSS2DObject(div);
  label.center.set(0.5, 1);  // 文字底边对准小球顶部
  return label;
}

const noRaycast = () => {};  // 光晕、光圈不参与鼠标拾取，只有球体本身能被悬停

// 星系盘：几条旋臂的星尘，倾斜着缓慢旋转。返回 { tilt: 外层（负责倾斜），disc: 内层（负责旋转） }
function galaxyDisc(r, color, arms) {
  const count = arms * 470;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const white = new THREE.Color(1, 1, 1);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const t = Math.random() ** 1.6;               // 0 = 靠近中心，1 = 最外圈；平方让星尘往里聚
    const radius = r * (2.2 + t * 3.4);
    const spread = 0.25 + t * 0.35;               // 越往外旋臂越散
    const angle = (i % arms) * (Math.PI * 2 / arms) + t * 3.6 + (Math.random() - 0.5) * spread;
    positions.set([Math.cos(angle) * radius, (Math.random() - 0.5) * r * 0.18, Math.sin(angle) * radius], i * 3);
    c.copy(color).lerp(white, 0.6 * (1 - t)).multiplyScalar(1 - t * 0.55);  // 越往外越暗
    colors.set([c.r, c.g, c.b], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const disc = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: r * 0.22, map: GLOW_TEXTURE, vertexColors: true, transparent: true, opacity: 0.75,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  disc.raycast = noRaycast;
  const tilt = new THREE.Object3D();
  tilt.rotation.set(0.5, 0, 0.25);
  tilt.add(disc);
  return { tilt, disc };
}

// ---------------------------------------------------------------- 大类的进化路线（Lv3 起）
// 每条路线一个函数，按等级往大类的小球上叠特效。fx 里是 makeNodeObject 提供的材料和工具：
//   group、r（半径）、color、white、level、shell、nucleus、
//   addAura / orbiter / addBelts / addProminence（见 makeNodeObject），sats（绕行小球），
//   updaters：逐帧动画 (dt, 秒, fade) => void，fade 是悬停时的明暗（0~1）
// 返回 { coronas, galaxy, dark }：日冕、星系盘交给 animate 里原有的代码处理；dark 表示内核变暗（黑洞）。

// 星云丝：几道弯曲的发光细丝，边缘渐隐
const WISP_TEXTURE = canvasTexture(256, (ctx, s) => {
  ctx.strokeStyle = "rgba(255,255,255,.55)";
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 16;
  ctx.lineCap = "round";
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = 3 + Math.random() * 6;
    ctx.beginPath();
    const a = Math.random() * Math.PI * 2;
    ctx.moveTo(s / 2 + Math.cos(a) * s * 0.08, s / 2 + Math.sin(a) * s * 0.08);
    ctx.bezierCurveTo(
      Math.random() * s, Math.random() * s, Math.random() * s, Math.random() * s,
      s / 2 + Math.cos(a + 2) * s * 0.42, s / 2 + Math.sin(a + 2) * s * 0.42,
    );
    ctx.stroke();
  }
  // 圆形渐隐蒙版：贴图边缘不留硬边
  const mask = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.6, "rgba(0,0,0,.7)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, s, s);
});

// 光束：根部亮、末端透明（贴在开口圆柱上，用于脉冲星光束、黑洞喷流）
const BEAM_TEXTURE = canvasTexture(64, (ctx, s) => {
  const g = ctx.createLinearGradient(0, s, 0, 0);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.3, "rgba(255,255,255,.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

// 极光：横向绿 → 青 → 紫的色带，下沿最亮、往上渐隐，带一些竖向的光丝
const AURORA_TEXTURE = canvasTexture(256, (ctx, s) => {
  const h = ctx.createLinearGradient(0, 0, s, 0);
  ["#5cffb0", "#5ce1ff", "#b48cff", "#5cffb0"].forEach((c, i, arr) => h.addColorStop(i / (arr.length - 1), c));
  ctx.fillStyle = h;
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = "rgba(255,255,255,.35)";
  for (let x = 0; x < s; x += 3 + Math.random() * 6) ctx.fillRect(x, 0, 1 + Math.random() * 2, s);
  const v = ctx.createLinearGradient(0, s, 0, 0);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(0.12, "rgba(0,0,0,.9)");
  v.addColorStop(0.45, "rgba(0,0,0,.35)");
  v.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, s, s);
});

// 吸积盘：内圈白热、往外变橙变红，带一些旋转的条纹（贴在 RingGeometry 上，贴图的外圆就是盘的外沿）
const DISC_TEXTURE = canvasTexture(256, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.36, "rgba(255,255,255,0)");
  g.addColorStop(0.4, "rgba(255,246,225,1)");
  g.addColorStop(0.55, "rgba(255,170,70,.85)");
  g.addColorStop(0.8, "rgba(210,70,20,.35)");
  g.addColorStop(1, "rgba(120,30,10,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = "rgba(255,230,190,.35)";
  for (let i = 0; i < 26; i++) {
    const radius = s * (0.21 + Math.random() * 0.26);
    const start = Math.random() * Math.PI * 2;
    ctx.lineWidth = 1 + Math.random() * 2;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, radius, start, start + 0.6 + Math.random() * 1.4);
    ctx.stroke();
  }
});

const additive = (opts) => ({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...opts });

// 一道光束：从原点沿 +y 射出的开口圆锥
function makeBeam(length, width, tint) {
  const geometry = new THREE.CylinderGeometry(width, width * 0.15, length, 16, 1, true);
  geometry.translate(0, length / 2, 0);
  const beam = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(additive({
    map: BEAM_TEXTURE, color: tint, side: THREE.DoubleSide,
  })));
  beam.raycast = noRaycast;
  return beam;
}

// 一对方向相反的光束，放在 parent 里（parent 决定朝向）
function beamPair(parent, length, width, tint) {
  const up = makeBeam(length, width, tint);
  const down = makeBeam(length, width, tint);
  down.rotation.x = Math.PI;
  parent.add(up, down);
  return [up, down];
}

// 一团星云：许多大而淡的光点，颜色在本色附近浮动。flat < 1 时压扁成盘状
function nebulaCloud(r, color, count, rMin, rMax, flat, size, opacity) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const dir = new THREE.Vector3().randomDirection();
    const radius = r * (rMin + Math.random() ** 0.7 * (rMax - rMin));
    positions.set([dir.x * radius, dir.y * radius * flat, dir.z * radius], i * 3);
    c.copy(color).offsetHSL((Math.random() - 0.5) * 0.3, 0.1, (Math.random() - 0.3) * 0.2);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const cloud = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size, map: GLOW_TEXTURE, vertexColors: true, opacity,
  })));
  cloud.raycast = noRaycast;
  cloud.userData.base = opacity;
  return cloud;
}

// 恒星日冕：两层长短交错的光芒，慢慢转
function makeCoronas(fx, strong) {
  return [[7, 0.45], [5, 0.3]].map(([scale, base]) => {
    const corona = new THREE.Sprite(new THREE.SpriteMaterial(additive({
      map: CORONA_TEXTURE, color: fx.color.clone().lerp(fx.white, 0.35),
    })));
    corona.scale.setScalar(fx.r * scale);
    corona.raycast = noRaycast;
    corona.userData = { base, strong };  // 满级时日冕脉动更明显
    fx.group.add(corona);
    return corona;
  });
}

// ☀️ 恒星之路：伴星群 → 光冕呼吸 → 日珥 → 日冕 → 双臂星系盘 → 三臂星系盘
function starPathFx(fx) {
  const { r, color, white, level } = fx;
  for (let i = 0; i < 4; i++) {                                                     // Lv3 伴星群
    fx.sats.push(fx.orbiter(color.clone().lerp(white, 0.7), r * 0.09, r * (1.3 + i * 0.12), 1.2 + i * 0.3));
  }
  if (level >= 4) {                                                                 // Lv4 光冕呼吸
    fx.addAura(SOFT_HALO_TEXTURE, color.clone().lerp(white, 0.25), 4.2, 0.28, { pulse: true, breathe: true });
  }
  if (level >= 5) {                                                                 // Lv5 日珥
    const tint = new THREE.Color("#ff8a3d").lerp(color, 0.1);  // 日珥是暖橙色的，只带一点本色
    for (let i = 0; i < 3; i++) fx.addProminence(tint);
  }
  return {
    coronas: level >= 6 ? makeCoronas(fx, level >= 8) : [],                        // Lv6 日冕
    galaxy: level >= 7 ? galaxyDisc(r, color, level >= 8 ? 3 : 2) : null,           // Lv7 双臂 / Lv8 三臂星系盘
  };
}

// 🪐 行星之路：卫星群 → 星环 → 双环 → 环 + 卫星带 → 环带星系 → 王冠环系
function planetPathFx(fx) {
  const { r, color, white, level, group, updaters } = fx;
  const grey = new THREE.Color("#8d94a8");
  for (let i = 0; i < 5; i++) {                                                     // Lv3 卫星群：比伴星大，颜色深浅不一
    const tint = color.clone().lerp(i % 2 ? white : grey, 0.45);
    fx.sats.push(fx.orbiter(tint, r * (0.11 + (i % 3) * 0.03), r * (1.7 + i * 0.28), 0.35 + Math.random() * 0.4));
  }
  if (level >= 4) fx.addBelts(fx.TILT_A, 1, [0.55, 0.25]);                         // Lv4 星环
  if (level >= 5) fx.addBelts(fx.TILT_B, 1.18, [0.4, 0.2]);                        // Lv5 第二道星环
  if (level >= 6) {                                                                 // Lv6 卫星带：主环外一圈碎石般的小卫星
    const count = 260;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const radius = r * (2.1 + Math.random() * 0.35);
      positions.set([Math.cos(a) * radius, Math.sin(a) * radius, (Math.random() - 0.5) * r * 0.08], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const belt = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
      size: r * 0.14, map: GLOW_TEXTURE, color: new THREE.Color("#ffe2a0").lerp(color, 0.3),
    })));
    belt.raycast = noRaycast;
    const tilt = new THREE.Object3D();
    tilt.rotation.set(...fx.TILT_A);  // 和主环在同一个平面上
    tilt.add(belt);
    group.add(tilt);
    updaters.push((dt, t, fade) => {
      belt.rotation.z += dt * 0.12;
      belt.material.opacity = 0.75 * fade;
    });
  }
  if (level >= 8) {                                                                 // Lv8 王冠环系：三道不同倾角的彩色细环，缓慢进动
    ["#7fe8ff", "#ff9ee0", "#ffe08a"].forEach((hex, i) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(r * (2.6 + i * 0.28), r * (2.66 + i * 0.28), 96),
        new THREE.MeshBasicMaterial(additive({ color: hex, side: THREE.DoubleSide })),
      );
      ring.raycast = noRaycast;
      ring.rotation.set(Math.PI / 2 + (i - 1) * 0.7, 0, i * 0.5);
      const pivot = new THREE.Object3D();
      pivot.add(ring);
      group.add(pivot);
      updaters.push((dt, t, fade) => {
        pivot.rotation.y += dt * (0.08 + i * 0.04);
        ring.material.opacity = 0.6 * fade;
      });
    });
  }
  return { galaxy: level >= 7 ? galaxyDisc(r, color, 2) : null };                  // Lv7 环带星系
}

// 🌌 星云之路：彩色星云丝 → 星云团 → 脉冲光束 → 极光带 → 星云海 → 超新星遗迹
function nebulaPathFx(fx) {
  const { r, color, white, level, group, updaters } = fx;
  for (let i = 0; i < 3; i++) {                                                     // Lv3 彩色星云丝，各自慢慢转
    fx.addAura(WISP_TEXTURE, color.clone().offsetHSL((i - 1) * 0.12, 0.1, 0.05), 5 + i, 0.4,
      { spin: (i % 2 ? -1 : 1) * (0.05 + i * 0.03), rotation: Math.random() * Math.PI * 2 });
  }
  const addCloud = (cloud, spin) => {
    group.add(cloud);
    updaters.push((dt, t, fade) => {
      cloud.rotation.y += dt * spin;
      cloud.material.opacity = cloud.userData.base * fade;
    });
  };
  if (level >= 4) addCloud(nebulaCloud(r, color, 110, 1.3, 3.2, 1, r * 1.1, 0.2), 0.05);  // Lv4 星云团
  if (level >= 5) {                                                                 // Lv5 脉冲光束：一对光束像灯塔一样扫过
    const spinner = new THREE.Object3D();
    const axis = new THREE.Object3D();
    axis.rotation.z = 0.6;  // 光束和自转轴有夹角，转起来才会“扫”
    spinner.add(axis);
    group.add(spinner);
    const beams = beamPair(axis, r * 5, r * 0.18, color.clone().lerp(white, 0.35));
    updaters.push((dt, t, fade) => {
      spinner.rotation.y += dt * 1.4;
      beams.forEach((b) => { b.material.opacity = (0.16 + 0.06 * Math.sin(t * 9)) * fade; });
    });
  }
  if (level >= 6) {                                                                 // Lv6 极光带：一圈上下起伏的光幕
    const geometry = new THREE.CylinderGeometry(r * 2, r * 2, r * 0.9, 96, 1, true);
    const rest = geometry.attributes.position.array.slice();
    const band = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(additive({
      map: AURORA_TEXTURE, side: THREE.DoubleSide,
    })));
    band.raycast = noRaycast;
    const tilt = new THREE.Object3D();
    tilt.rotation.set(0.35, 0, 0.2);
    tilt.add(band);
    group.add(tilt);
    updaters.push((dt, t, fade) => {
      const pos = geometry.attributes.position.array;
      for (let i = 0; i < pos.length; i += 3) {
        const a = Math.atan2(rest[i + 2], rest[i]);
        pos[i + 1] = rest[i + 1] + Math.sin(a * 3 + t * 1.1) * r * 0.2;  // 绕一圈起伏三次，波浪慢慢往前走
      }
      geometry.attributes.position.needsUpdate = true;
      band.rotation.y += dt * 0.08;
      band.material.opacity = 0.3 * fade * (0.8 + 0.2 * Math.sin(t * 0.9));
    });
  }
  if (level >= 7) addCloud(nebulaCloud(r, color, 900, 2.4, 7, 0.22, r * 0.5, 0.28), 0.03);  // Lv7 星云海
  if (level >= 8) {                                                                 // Lv8 超新星遗迹：两层光壳轮流向外膨胀、淡出
    [0, 0.5].forEach((offset) => {
      const shellRing = new THREE.Sprite(new THREE.SpriteMaterial(additive({
        map: SHOCK_TEXTURE, color: color.clone().lerp(white, 0.4),
      })));
      shellRing.raycast = noRaycast;
      group.add(shellRing);
      updaters.push((dt, t, fade) => {
        const k = (t / 7 + offset) % 1;
        shellRing.scale.setScalar(r * (2.5 + k * 7));
        shellRing.material.opacity = 0.45 * (1 - k) ** 1.5 * fade;
      });
    });
  }
  return {};
}

// ⚫ 黑洞之路（稀有）：暗核 → 吸积盘 → 引力透镜光环 → 喷流 → 双喷流 + 炽热吸积盘 → 类星体
function blackholePathFx(fx) {
  const { r, white, level, group, updaters } = fx;
  // Lv3 暗核：内核换成一个大的黑球，外面一圈深紫色的视界光
  fx.nucleus.geometry.dispose();
  fx.nucleus.geometry = new THREE.SphereGeometry(r * 0.78, 24, 16);
  fx.nucleus.material.color.set(0x000000);
  fx.addAura(SOFT_HALO_TEXTURE, new THREE.Color("#7a5cff"), 3.6, 0.5, { pulse: true });

  // 吸积盘和喷流放在同一个倾斜的平面里：盘在 XY 平面，喷流沿盘的法线（Z 轴）
  const tilt = new THREE.Object3D();
  tilt.rotation.set(Math.PI / 2 - 0.3, 0, 0.25);
  group.add(tilt);
  const addDisc = (scale, tint, base, speed) => {
    const disc = new THREE.Mesh(
      new THREE.RingGeometry(r * 1.2 * scale, r * 3.3 * scale, 96),
      new THREE.MeshBasicMaterial(additive({ map: DISC_TEXTURE, color: tint, side: THREE.DoubleSide })),
    );
    disc.raycast = noRaycast;
    tilt.add(disc);
    updaters.push((dt, t, fade) => {
      disc.rotation.z += dt * speed;
      disc.material.opacity = base * fade;
    });
  };
  if (level >= 4) addDisc(1, new THREE.Color("#ffd9a8"), 0.85, 0.5);               // Lv4 吸积盘
  if (level >= 5) fx.addAura(SHOCK_TEXTURE, new THREE.Color("#ffcf8a"), 2.5, 0.6); // Lv5 引力透镜光环（永远正对镜头）
  if (level >= 6) {                                                                 // Lv6 喷流（Lv7 更长更亮）
    const jetAxis = new THREE.Object3D();
    jetAxis.rotation.x = Math.PI / 2;  // 光束默认沿 Y 轴，转到盘的法线方向
    tilt.add(jetAxis);
    const strong = level >= 7;
    const jets = beamPair(jetAxis, r * (strong ? 8 : 5.5), r * 0.22, new THREE.Color("#9fc4ff").lerp(white, 0.3));
    updaters.push((dt, t, fade) => {
      const flicker = 0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3);
      jets.forEach((j) => { j.material.opacity = (strong ? 0.7 : 0.4) * flicker * fade; });
    });
  }
  if (level >= 7) addDisc(1.12, white, 0.45, 0.9);                                 // Lv7 炽热吸积盘：再叠一层更白、转得更快的
  if (level >= 8) fx.addAura(GLOW_TEXTURE, new THREE.Color("#dfe8ff"), 13, 0.3, { pulse: true });  // Lv8 类星体强光
  return { dark: true };
}

const KIND_PATH_FX = { star: starPathFx, planet: planetPathFx, nebula: nebulaPathFx, blackhole: blackholePathFx };

// ---------------------------------------------------------------- 代表作的专属特效
// 用户自己标出的“最有含金量”的经历（最多 5 条），每条从 FEATURED_FX 里选一种（见 models.py 的 FEATURED_STYLES）。
// 设计原则：要“独特”而不是“更亮”，不能抢了 Lv8 大类的风头。fx 同上：group、r、updaters
const GOLD = new THREE.Color("#ffd27a");

// 聚光灯光柱：球的上方最亮，上端渐隐（看不到灯的源头）；到球的高度附近淡下去，免得叠在球上把球冲白
const SPOT_TEXTURE = canvasTexture(64, (ctx, s) => {
  const g = ctx.createLinearGradient(0, s, 0, 0);
  g.addColorStop(0, "rgba(255,255,255,.06)");
  g.addColorStop(0.36, "rgba(255,255,255,.06)");
  g.addColorStop(0.55, "rgba(255,255,255,.45)");
  g.addColorStop(0.75, "rgba(255,255,255,.3)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

// 👑 星冠：头顶悬着一圈金色光点，高低交错像王冠的齿，用金线连起来；缓慢旋转、轻轻浮动
function crownFx(fx) {
  const { r, group, updaters } = fx;
  const teeth = 10;
  const tips = new Float32Array(teeth * 3);
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    tips.set([Math.cos(a) * r * 0.95, i % 2 ? 0 : r * 0.42, Math.sin(a) * r * 0.95], i * 3);  // 齿尖高、齿间低
  }
  const tipGeometry = new THREE.BufferGeometry();
  tipGeometry.setAttribute("position", new THREE.BufferAttribute(tips, 3));
  const points = new THREE.Points(tipGeometry, new THREE.PointsMaterial(additive({
    size: r * 0.45, map: GLOW_TEXTURE, color: GOLD,
  })));
  const zigzag = new THREE.LineLoop(tipGeometry, new THREE.LineBasicMaterial(additive({ color: GOLD })));
  // 冠的底边：一圈圆
  const base = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * r * 0.95, -r * 0.12, Math.sin(a) * r * 0.95);
    })),
    new THREE.LineBasicMaterial(additive({ color: GOLD })),
  );
  const crown = new THREE.Group();
  crown.add(points, zigzag, base);
  [points, zigzag, base].forEach((o) => { o.raycast = noRaycast; });
  group.add(crown);
  updaters.push((dt, t, fade) => {
    crown.rotation.y += dt * 0.45;
    crown.position.y = r * (1.45 + 0.06 * Math.sin(t * 1.6));
    points.material.opacity = 0.95 * fade;
    zigzag.material.opacity = 0.6 * fade;
    base.material.opacity = 0.45 * fade;
  });
}

// 🔦 聚光灯：一束光从正上方打下来，脚下一圈舞台光斑，光柱里飘着浮尘
function spotlightFx(fx) {
  const { r, group, updaters } = fx;
  const floor = -r * 1.7;    // 舞台地面的高度
  const height = r * 7.5;
  const geometry = new THREE.CylinderGeometry(r * 0.35, r * 1.5, height, 32, 1, true);
  geometry.translate(0, floor + height / 2, 0);
  const beam = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(additive({
    map: SPOT_TEXTURE, color: new THREE.Color("#fff1c9"), side: THREE.DoubleSide,
  })));
  // 地面光圈：中间空、边上亮（用柔光晕贴图），不会在球背后叠加一团光把球冲淡
  const pool = new THREE.Mesh(new THREE.CircleGeometry(r * 2.6, 48), new THREE.MeshBasicMaterial(additive({
    map: SOFT_HALO_TEXTURE, color: new THREE.Color("#ffe3a0"), side: THREE.DoubleSide,
  })));
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = floor;
  // 浮尘：在光柱里慢慢上升，到顶后回到底部
  const count = 26;
  const motes = new Float32Array(count * 3);
  const seeds = Array.from({ length: count }, () => ({ a: Math.random() * Math.PI * 2, d: Math.random(), y: Math.random() }));
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute("position", new THREE.BufferAttribute(motes, 3));
  const dust = new THREE.Points(moteGeometry, new THREE.PointsMaterial(additive({
    size: r * 0.16, map: GLOW_TEXTURE, color: new THREE.Color("#fff6dc"),
  })));
  [beam, pool, dust].forEach((o) => { o.raycast = noRaycast; group.add(o); });
  updaters.push((dt, t, fade) => {
    seeds.forEach((m, i) => {
      m.y = (m.y + dt * 0.05) % 1;
      const y = m.y * height * 0.8;
      const spread = r * (1.4 - (y / height) * 1.0) * m.d;   // 越往上光柱越窄
      motes.set([Math.cos(m.a + t * 0.2) * spread, floor + y, Math.sin(m.a + t * 0.2) * spread], i * 3);
    });
    moteGeometry.attributes.position.needsUpdate = true;
    beam.material.opacity = (0.1 + 0.02 * Math.sin(t * 1.3)) * fade;
    pool.material.opacity = 0.5 * fade;
    dust.material.opacity = 0.7 * fade;
  });
}

// 光之翼贴图：根部在左边中间，几根羽毛向右上方扇形展开；right=false 时左右镜像
function wingTexture(right) {
  return canvasTexture(256, (ctx, s) => {
    if (!right) {
      ctx.translate(s, 0);
      ctx.scale(-1, 1);
    }
    const [rx, ry] = [s * 0.04, s * 0.62];   // 翼根
    // 整片翼面：上沿向上扬起的弧，下沿收回翼根，从根部到翼尖渐隐
    const body = ctx.createRadialGradient(rx, ry, 0, rx, ry, s * 0.95);
    body.addColorStop(0, "rgba(255,255,255,.55)");
    body.addColorStop(0.5, "rgba(255,255,255,.22)");
    body.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.quadraticCurveTo(s * 0.35, s * 0.05, s * 0.97, s * 0.1);   // 上沿
    ctx.quadraticCurveTo(s * 0.7, s * 0.5, s * 0.55, s * 0.78);    // 翼尖往下的外沿
    ctx.quadraticCurveTo(s * 0.3, s * 0.72, rx, ry);               // 下沿
    ctx.fill();
    // 羽毛：几片宽而互相重叠的长羽，从翼根向上方扇开
    for (let i = 0; i < 5; i++) {
      const angle = -0.75 + i * 0.2;
      const len = s * (0.92 - i * 0.1);
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, "rgba(255,255,255,.5)");
      g.addColorStop(0.7, "rgba(255,255,255,.2)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(len / 2, 0, len / 2, s * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}
const WING_TEXTURES = { left: wingTexture(false), right: wingTexture(true) };

// 一串拖尾光点（彗尾、无限轨迹共用）：越靠后越暗。返回 { points, positions }，位置由调用方逐帧更新
function trailPoints(count, size, tint) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const k = (1 - i / count) ** 1.6;
    colors.set([tint.r * k, tint.g * k, tint.b * k], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size, map: GLOW_TEXTURE, vertexColors: true,
  })));
  points.raycast = noRaycast;
  return { points, positions };
}

// 🪽 光之翼：两侧各一片半透明光翼（正对镜头的贴图，从哪个角度看都在两边），以翼根为轴缓慢扇动
function wingsFx(fx) {
  const { r, group, updaters } = fx;
  const wings = ["left", "right"].map((side) => {
    const wing = new THREE.Sprite(new THREE.SpriteMaterial(additive({ map: WING_TEXTURES[side], color: GOLD })));
    wing.center.set(side === "right" ? 0.04 : 0.96, 0.55);  // 锚点在翼根，旋转时绕翼根扇动
    wing.position.x = (side === "right" ? 1 : -1) * r * 0.75;
    wing.scale.set(r * 3.6, r * 3.6, 1);
    wing.raycast = noRaycast;
    group.add(wing);
    return { wing, dir: side === "right" ? 1 : -1 };
  });
  updaters.push((dt, t, fade) => {
    const flap = Math.sin(t * 1.8) * 0.22;
    wings.forEach(({ wing, dir }) => {
      wing.material.rotation = dir * flap;
      wing.material.opacity = (0.5 + 0.12 * Math.sin(t * 1.8)) * fade;
    });
  });
}

// ☄️ 彗尾：一条发光尾迹，往斜上方、背向“我”飘起（像被星风吹着），尾巴轻轻摆动。
// 只按“背向我”的话，尾巴常常正对镜头被压扁，所以再加一个向上的分量，从哪个角度看都看得清
function cometFx(fx) {
  const { r, group, updaters } = fx;
  const count = 60;
  const core = trailPoints(count, r * 0.7, new THREE.Color("#ffe6a8"));                  // 明亮的尾芯
  const haze = trailPoints(count, r * 1.9, new THREE.Color("#ffcf7a").multiplyScalar(0.3)); // 外面一层宽而淡的光雾
  group.add(core.points, haze.points);
  const away = new THREE.Vector3();
  const side = new THREE.Vector3();
  updaters.push((dt, t, fade) => {
    away.set(group.position.x, 0, group.position.z).normalize();   // 水平方向上背向“我”（原点）
    if (away.lengthSq() === 0) away.set(1, 0, 0);
    away.y = 1.3;
    away.normalize();
    side.set(-away.z, 0, away.x).normalize();        // 和尾巴垂直的方向，用来摆动
    for (let i = 0; i < count; i++) {
      const k = i / count;
      const along = r * (0.7 + k * 6.5);
      const sway = Math.sin(t * 1.4 - k * 4) * r * 0.7 * k;
      core.positions.set([away.x * along + side.x * sway, away.y * along, away.z * along + side.z * sway], i * 3);
      const wide = sway * 1.6;                     // 光雾摆得更开，尾巴越往后越散
      haze.positions.set([away.x * along + side.x * wide, away.y * along, away.z * along + side.z * wide], i * 3);
    }
    [core, haze].forEach((tr) => {
      tr.points.geometry.attributes.position.needsUpdate = true;
      tr.points.material.opacity = 0.85 * fade;
    });
  });
}

// ♾️ 无限轨迹：一个光点沿 ∞ 字（双纽线）不停描画，身后留下渐隐的拖尾
function infinityFx(fx) {
  const { r, group, updaters } = fx;
  const count = 70;
  const { points, positions } = trailPoints(count, r * 0.45, GOLD);
  const a = r * 2.6;
  const lemniscate = (u) => {
    const d = 1 + Math.sin(u) ** 2;
    return new THREE.Vector3((a * Math.cos(u)) / d, (a * Math.sin(u) * Math.cos(u)) / d, 0);
  };
  const path = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 96 }, (_, i) => lemniscate((i / 96) * Math.PI * 2))),
    new THREE.LineBasicMaterial(additive({ color: GOLD })),
  );
  path.raycast = noRaycast;
  const plane = new THREE.Object3D();
  plane.rotation.set(-0.35, 0, 0.15);   // 轨迹平面稍微前倾，正面看得清 ∞ 的形状
  plane.position.y = r * 0.2;
  plane.add(path, points);
  group.add(plane);
  updaters.push((dt, t, fade) => {
    for (let i = 0; i < count; i++) {
      const p = lemniscate(t * 1.6 - i * 0.05);      // 第 i 个点是 i 步之前的位置
      positions.set([p.x, p.y, p.z], i * 3);
    }
    points.geometry.attributes.position.needsUpdate = true;
    points.material.opacity = 0.95 * fade;
    path.material.opacity = 0.28 * fade;
  });
}

// 🎆 礼花：每隔几秒，一颗光点从球顶升起，到高处炸开成一圈火花，火花慢慢下落、淡出
function fireworksFx(fx) {
  const { r, group, updaters } = fx;
  const sparks = 44;
  const positions = new Float32Array((sparks + 1) * 3);   // 第 0 个是升空的那颗
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size: r * 0.38, map: GLOW_TEXTURE, color: new THREE.Color("#ffd9a0"),
  })));
  points.raycast = noRaycast;
  group.add(points);
  const dirs = Array.from({ length: sparks }, () => new THREE.Vector3().randomDirection());
  const period = 3.6;
  const phase = Math.random() * period;   // 每条代表作的礼花错开放
  const top = r * 4;
  updaters.push((dt, t, fade) => {
    const k = ((t + phase) % period) / period * 3.6;  // 0~0.7 升空，0.7~2.3 炸开下落，之后歇着
    if (k < 0.7) {
      positions.set([0, r + (top - r) * (k / 0.7), 0], 0);
      for (let i = 1; i <= sparks; i++) positions.set([0, r + (top - r) * (k / 0.7), 0], i * 3);
      points.material.opacity = 0.9 * fade;
      points.material.size = r * 0.32;
    } else if (k < 2.3) {
      const e = (k - 0.7) / 1.6;                        // 炸开后的进度 0~1
      const spread = r * 3.2 * (1 - (1 - e) ** 3);
      positions.set([0, top, 0], 0);
      dirs.forEach((d, i) => positions.set([d.x * spread, top + d.y * spread - e * e * r * 1.5, d.z * spread], (i + 1) * 3));
      points.material.opacity = (1 - e * e) * fade;   // 炸开后亮一会儿再淡出
      points.material.size = r * 0.5;
    } else {
      points.material.opacity = 0;
    }
    geometry.attributes.position.needsUpdate = true;
  });
}

// ✨ 升腾星屑：球周围不断有金色星屑从下往上飘，边飘边闪，到上面淡出
function stardustFx(fx) {
  const { r, group, updaters } = fx;
  const count = 48;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size: r * 0.42, map: GLOW_TEXTURE, vertexColors: true,
  })));
  points.raycast = noRaycast;
  group.add(points);
  const motes = Array.from({ length: count }, () => ({
    a: Math.random() * Math.PI * 2, d: r * (0.7 + Math.random() * 0.9), y: Math.random(), speed: 0.12 + Math.random() * 0.1,
  }));
  updaters.push((dt, t, fade) => {
    motes.forEach((m, i) => {
      m.y = (m.y + dt * m.speed) % 1;
      const glow = 1.4 * Math.sin(m.y * Math.PI) * (0.65 + 0.35 * Math.sin(t * 5 + i));  // 中段最亮，还会闪
      positions.set([Math.cos(m.a + m.y) * m.d, -r * 0.8 + m.y * r * 4.2, Math.sin(m.a + m.y) * m.d], i * 3);
      colors.set([GOLD.r * glow, GOLD.g * glow, GOLD.b * glow], i * 3);
    });
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
    points.material.opacity = fade;
  });
}

// 💓 心跳：两下一组（“扑通、扑通”）的金色光圈从球边向外扩散
function heartbeatFx(fx) {
  const { r, group, updaters } = fx;
  const rings = [0, 0.28].map((delay) => {
    const ring = new THREE.Sprite(new THREE.SpriteMaterial(additive({ map: SHOCK_TEXTURE, color: GOLD })));
    ring.raycast = noRaycast;
    group.add(ring);
    return { ring, delay };
  });
  const period = 1.8;
  updaters.push((dt, t, fade) => {
    rings.forEach(({ ring, delay }) => {
      const k = (((t - delay) % period) + period) % period / 1.1;   // 每下持续 1.1 秒
      if (k >= 1) {
        ring.material.opacity = 0;
        return;
      }
      ring.scale.setScalar(r * (2.6 + k * 3.4));    // 贴图里的环半径约为大小的 0.4 倍：从球边开始往外扩
      ring.material.opacity = 0.7 * (1 - k) ** 1.5 * fade;
    });
  });
}

const FEATURED_FX = {
  crown: crownFx, spotlight: spotlightFx, wings: wingsFx, comet: cometFx,
  infinity: infinityFx, fireworks: fireworksFx, stardust: stardustFx, heartbeat: heartbeatFx,
};

function makeNodeObject(node) {
  const r = node.type === "me" ? 4.5 : node.size * 0.5;
  const color = node.type === "me" ? new THREE.Color("#e8ecff") : tone(node.color);
  const geometry = {
    skill: () => new THREE.OctahedronGeometry(r),
    org: () => new THREE.DodecahedronGeometry(r),
  }[node.type]?.() ?? new THREE.SphereGeometry(r, 32, 24);

  const dim = node.type === "entry" && node.issues.length > 0;
  const group = new THREE.Group();

  // 外壳：玻璃珠
  const shell = new THREE.Mesh(geometry, orbMaterial(color));
  group.add(shell);

  // 内核：一个小亮点，辉光主要从这里发出
  const nucleus = new THREE.Mesh(
    // 中心和 Lv2 以上的大类内核更大更亮
    new THREE.SphereGeometry(r * (node.type === "me" || (node.type === "kind" && node.growth >= 2) ? 0.45 : 0.36), 16, 12),
    new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color(1, 1, 1), 0.45), transparent: true }),
  );
  nucleus.raycast = noRaycast;
  group.add(nucleus);

  // 光晕：很淡，只是给小球一点“空气感”
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: GLOW_TEXTURE, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  halo.scale.setScalar(r * (node.type === "me" ? 6 : 3.4));
  halo.raycast = noRaycast;
  group.add(halo);

  let ring = null;
  if (dim) {
    ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: RING_TEXTURE, transparent: true, depthWrite: false }));
    ring.scale.setScalar(r * 3.2);
    ring.raycast = noRaycast;
    group.add(ring);
  }

  // 中心、类型、技能、机构节点常驻文字标签；条目靠悬停信息卡
  let label = null;
  if (node.type !== "entry" || node.featured) {  // 代表作的名字也常驻，放高一点，给星冠留位置
    label = makeLabel(node);
    label.position.y = node.featured ? r * 2.3 + 1.5 : r + 1.5;
    group.add(label);
    // 避让用（见 layoutLabels）：above / below 是球上方、下方的高度，show 是当前显示程度（0~1）
    Object.assign(label.userData, { above: label.position.y, below: -(r + 1.5), side: 1, wantSide: 1, want: true, show: 1 });
  }

  // ---- 成长特效（等级规则见 app/levels.py）
  // 按层级分配，保证大类始终比它的分支更耀眼：
  //   分支：卫星（Lv3+）、柔光晕（Lv4+）、十字星芒（Lv5，偶尔一闪）
  //   核心技能（被 4 条以上经历用到）：缓慢旋转的晶体外壳
  //   星环只留给大类，分支和技能都不用环，免得看起来都一样
  //   大类 8 级，每升一级多一样。Lv1 星雾、Lv2 变大变亮所有大类一样；Lv3 起按进化路线（node.path）各走各的，
  //   见上面的 starPathFx / planetPathFx / nebulaPathFx / blackholePathFx；满级都有金色光晕
  const white = new THREE.Color(1, 1, 1);
  const kindLv = node.type === "kind" ? node.growth : 0;

  // 叠加发光贴图（星雾、光晕……），base 是基础亮度。选项：pulse 缓慢明暗脉动，breathe 大小也一胀一缩，
  // spin 每秒转多少弧度，rotation 初始角度
  const auras = [];
  const addAura = (map, tint, scale, base, { pulse = false, breathe = false, spin = 0, rotation = 0 } = {}) => {
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({
      map, color: tint, rotation, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    aura.scale.setScalar(r * scale);
    aura.raycast = noRaycast;
    aura.userData = { base, pulse, breathe, spin, size: r * scale };
    group.add(aura);
    auras.push(aura);
  };

  // 日珥：从球面跃出的拱形光弧，此起彼伏地伸缩（恒星之路 Lv5）
  const prominences = [];
  const addProminence = (tint) => {
    const pivot = new THREE.Object3D();  // 负责朝向：光弧从球面上随机一点跃出
    pivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().randomDirection());
    const arc = new THREE.Mesh(
      new THREE.TorusGeometry(r * 0.45, r * 0.07, 8, 32, Math.PI),  // 半个圆环 = 一道拱
      new THREE.MeshBasicMaterial({ color: tint, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    arc.position.y = r * 0.85;  // 两脚扎在球面附近
    arc.rotation.y = Math.random() * Math.PI;
    arc.raycast = noRaycast;
    pivot.add(arc);
    group.add(pivot);
    prominences.push({ arc, phase: Math.random() * Math.PI * 2 });
  };

  // 绕行的小球：分支的卫星、大类的伴星。各自在随机倾斜的轨道上转
  const orbiter = (tint, size, radius, speed) => {
    const pivot = new THREE.Object3D();
    pivot.rotation.set((Math.random() - 0.5) * 1.6, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 1.6);
    const moon = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), new THREE.MeshBasicMaterial({ color: tint, transparent: true }));
    moon.position.x = radius;
    moon.raycast = noRaycast;
    pivot.add(moon);
    group.add(pivot);
    return { pivot, moon, speed };  // speed：角速度，弧度/秒
  };

  // 金色星环：一宽一窄两道，像土星环；tilt 决定倾斜方向
  const belts = [];
  const addBelts = (tilt, scale, bases) => {
    [[1.5, 1.72], [1.8, 1.88]].forEach(([inner, outer], i) => {
      const belt = new THREE.Mesh(
        new THREE.RingGeometry(r * inner * scale, r * outer * scale, 72),
        new THREE.MeshBasicMaterial({
          color: 0xffd27a, side: THREE.DoubleSide, transparent: true, depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      belt.rotation.set(...tilt);
      belt.raycast = noRaycast;
      belt.userData.base = bases[i];
      group.add(belt);
      belts.push(belt);
    });
  };
  const TILT_A = [Math.PI / 2 - 0.45, 0, 0.35];
  const TILT_B = [Math.PI / 2 + 0.55, 0, -0.6];

  // 分支 Lv3 起：卫星。每颗代表一个证明文件（暖白）或一条成果要点（本色）
  const sats = (node.satellites ?? []).map((s, i) => orbiter(
    s.type === "file" ? new THREE.Color("#ffe2a0") : color.clone().lerp(white, 0.5),
    Math.max(0.45, r * 0.16), r * (2.1 + i * 0.35), 0.5 + Math.random() * 0.6,
  ));
  const gold = new THREE.Color("#ffd27a");
  const entryLv = node.type === "entry" ? node.growth : 0;
  if (entryLv >= 4) addAura(SOFT_HALO_TEXTURE, gold.clone().lerp(white, 0.25), 4.4, entryLv >= 5 ? 0.7 : 0.55, { pulse: true });  // Lv4 柔光晕

  // Lv5 十字星芒：平时淡淡的，每隔几秒“叮”地亮一下（相位随机，免得所有星芒一起闪）
  let sparkle = null;
  if (entryLv >= 5) {
    sparkle = new THREE.Sprite(new THREE.SpriteMaterial({
      map: SPARKLE_TEXTURE, color: gold.clone().lerp(white, 0.5), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    sparkle.scale.setScalar(r * 7);
    sparkle.raycast = noRaycast;
    sparkle.userData = { phase: Math.random() * Math.PI * 2, size: r * 7 };
    group.add(sparkle);
  }

  const updaters = [];  // 代表作、大类路线特效的逐帧动画：(dt, 秒, fade) => void

  // 代表作：专属特效
  if (node.featured) (FEATURED_FX[node.featuredStyle] ?? crownFx)({ group, r, color, white, updaters });

  // 核心技能：外面套一层缓慢旋转的线框二十面体，像晶体
  let crystal = null;
  if (node.star) {
    crystal = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(r * 1.75)),
      new THREE.LineBasicMaterial({
        color: color.clone().lerp(white, 0.4), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    crystal.raycast = noRaycast;
    group.add(crystal);
  }

  // 大类逐级叠加：Lv1 星雾、Lv2 变大变亮（内核，见上）所有大类一样；Lv3 起交给进化路线
  if (kindLv >= 1) addAura(GLOW_TEXTURE, color, 7, 0.12);                          // Lv1 星雾
  let coronas = [];
  let galaxy = null;
  let dark = false;
  if (kindLv >= 3) {
    const fx = {
      group, r, color, white, level: kindLv, shell, nucleus, sats, updaters, TILT_A, TILT_B,
      addAura, orbiter, addBelts, addProminence,
    };
    ({ coronas = [], galaxy = null, dark = false } = (KIND_PATH_FX[node.path] ?? starPathFx)(fx));
  }
  if (galaxy) group.add(galaxy.tilt);
  if (kindLv >= 8) addAura(GLOW_TEXTURE, new THREE.Color("#ffcf6b"), 11, 0.22, { pulse: true });  // Lv8 金色光晕

  // 动画状态：fade 明暗（1 = 正常，接近 0 = 被淡化），boost 悬停加亮，pulse 放电闪光
  node.__parts = {
    group, shell, nucleus, halo, ring, label, sats, belts, coronas, galaxy, auras, sparkle, crystal, prominences,
    updaters,
    baseOpacity: dim ? 0.55 : 1,
    // 光晕亮度：大类越高越亮；黑洞的光晕压暗，衬出黑色的核
    baseHalo: (node.type === "me" ? 0.35 : dim ? 0.12 : 0.22)
      * (dark ? 0.35 : coronas.length ? 1.6 : kindLv >= 2 ? 1.3 : 1),
    fade: 1, targetFade: 1, boost: 0, targetBoost: 0, pulse: 0, labelOpacity: 1,
  };
  return group;
}

// ---------------------------------------------------------------- 悬停信息卡

// 条目的关联经历，按“从这个条目看”的说法：[{ label: "产出", node }]
function relationsOf(node) {
  return node.links.filter((l) => l.type === "relation").map((l) =>
    l.source === node ? { label: l.outLabel, node: l.target } : { label: l.inLabel, node: l.source });
}

// 成长等级 + 进度条 + 升到下一级还差什么
function growthBlock(node) {
  const next = node.nextSteps.length
    ? `<div class="tip-next">升级：${node.nextSteps.map(esc).join("；")}</div>`
    : VISITOR ? "" : `<div class="tip-next max">已达最高等级 ✦</div>`;  // 访客数据没有升级提示，分不出是不是满级
  const path = node.pathName ? `<div class="tip-path">${node.pathIcon} ${esc(node.pathName)}</div>` : "";
  return `<div class="tip-growth">
      <span class="lv">Lv.${node.growth}</span><span class="lv-name">${esc(node.growthName)}</span>
      <span class="lv-bar"><i style="width:${Math.round(node.progress * 100)}%"></i></span>
    </div>${path}${next}`;
}

function tooltip(node) {
  if (node.type === "entry") {
    const meta = [node.org, node.role, node.level].filter(Boolean).join(" · ");
    const rels = relationsOf(node);
    return `<div class="tip" style="--c:${node.color}">
      <div class="tip-head"><span class="tip-kind">${esc(node.kindLabel)}</span><span class="tip-period">${esc(node.period)}</span></div>
      <div class="tip-title">${esc(node.label)}</div>
      ${node.featured ? `<div class="tip-featured">🏅 ${tr("代表作", "Featured")} · ${esc(node.featuredName)}</div>` : ""}
      ${meta ? `<div class="tip-meta">${esc(meta)}</div>` : ""}
      ${node.skills.length ? `<div class="tip-chips">${node.skills.map((s) => `<span class="tip-chip">${esc(s)}</span>`).join("")}</div>` : ""}
      ${rels.length ? `<div class="tip-rels">${rels.map((r) => `<div><b>${esc(r.label)}</b> ${esc(r.node.label)}</div>`).join("")}</div>` : ""}
      ${growthBlock(node)}
      ${node.highlights.length
        ? `<ul class="tip-hl">${node.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>`
        : node.description ? `<div class="tip-desc">${esc(node.description)}</div>` : ""}
      <div class="tip-foot">${node.files ? `<span>📎 ${tr(`${node.files} 个文件`, some(node.files, "file"))}</span>` : ""}${node.issues.map((i) => `<span class="tip-issue">${esc(i)}</span>`).join("")}</div>
    </div>`;
  }
  if (node.type === "me") {
    const skills = graphData.nodes.filter((n) => n.type === "skill").length;
    return `<div class="tip" style="--c:#fff"><div class="tip-title">${tr("我", esc(node.label))}</div>
      <div class="tip-meta">${countEntries(node.count)} · ${tr(`${skills} 项技能`, some(skills, "skill"))}</div></div>`;
  }
  const entries = node.neighbors.filter((n) => n.type === "entry");
  return `<div class="tip" style="--c:${node.color}">
    <div class="tip-title">${esc(node.label)}</div>
    <div class="tip-meta">${node.type === "kind" ? countEntries(node.count) : `${node.categoryLabel ? `${esc(node.categoryLabel)} · ` : ""}${countLinked(node.count)}`}</div>
    ${node.star ? `<div class="tip-next max">✦ ${tr("核心技能", "Core skill")}</div>` : ""}
    ${node.type === "kind" ? growthBlock(node) : ""}
    <ul class="tip-list">${entries.slice(0, 5).map((e) => `<li>${esc(e.label)}</li>`).join("")}${entries.length > 5 ? "<li>…</li>" : ""}</ul>
  </div>`;
}

// ---------------------------------------------------------------- 名字避让

// 名字挤在一起时按重要程度排队：先排的占位置；后排的先试球上方，再试下方，都放不下就先淡出。
const LABEL_EVERY = 250;  // 隔多少毫秒重新排一次
let labelsAt = 0;

function labelRank(node) {
  if (node === state.hoverNode || node === state.selected) return 0;
  if (node.type === "me") return 1;
  if (node.type === "kind") return 2;
  if (node.featured) return 3;
  return node.star ? 4 : 5;
}

function layoutLabels() {
  const camera = Graph.camera();
  const w = el.clientWidth, h = el.clientHeight;
  const pos = new THREE.Vector3();
  const items = [];
  for (const n of graphData.nodes) {
    const label = n.__parts?.label;
    if (!label || !isVisible(n)) continue;
    const u = label.userData;
    if (n.__parts.targetFade < 0.5) {  // 悬停别的球时已经淡掉了，不用占位置
      u.want = true;
      continue;
    }
    // 名字的大小不会变，量一次就够；还没画出来时量不到，下次再说
    if (!u.w) {
      u.w = label.element.offsetWidth;
      u.h = label.element.offsetHeight;
      if (!u.w) continue;
    }
    const depth = camera.position.distanceTo(n.__parts.group.position);
    // 正显示着的算近一点，免得两个差不多远的名字来回换
    items.push({ n, u, rank: labelRank(n), depth: u.want ? depth * 0.85 : depth });
  }
  items.sort((a, b) => a.rank - b.rank || a.depth - b.depth);

  // “我”、大类和核心技能的球又大又亮，名字挪到下方时不能压在它们上面
  const scale = h / 2 / Math.tan(camera.fov * Math.PI / 360);
  const balls = [];
  for (const { n } of items) {
    if (n.type !== "me" && n.type !== "kind" && !n.star) continue;
    const at = n.__parts.group.position;
    pos.copy(at).project(camera);
    if (pos.z > 1) continue;
    const size = (n.type === "me" ? 4.5 : n.size * 0.5) * scale / camera.position.distanceTo(at);
    const x = (pos.x + 1) / 2 * w, y = (1 - pos.y) / 2 * h;
    balls.push({ n, l: x - size, r: x + size, t: y - size, b: y + size });
  }

  const taken = [];
  for (const { n, u } of items) {
    const boxAt = (side) => {
      pos.copy(n.__parts.group.position);
      pos.y += side > 0 ? u.above : u.below;
      pos.project(camera);
      if (pos.z > 1) return null;  // 在镜头后面
      const x = (pos.x + 1) / 2 * w, y = (1 - pos.y) / 2 * h;
      const top = side > 0 ? y - u.h : y;
      const pad = u.want ? 0 : 4;  // 藏起来的名字要多空出一点才放回来，不会在边缘反复闪
      return { l: x - u.w / 2 - pad, r: x + u.w / 2 + pad, t: top - pad, b: top + u.h + pad };
    };
    const hits = (b, o) => b.l < o.r && o.l < b.r && b.t < o.b && o.t < b.b;
    const free = (b) => b && !taken.some((o) => hits(b, o));
    const up = boxAt(1);
    // 已经挪到下方的，上方要多空出 4 像素才搬回去
    const roomy = up && (u.wantSide < 0 ? { l: up.l - 4, r: up.r + 4, t: up.t - 4, b: up.b + 4 } : up);
    const down = free(roomy) ? null : boxAt(-1);
    // 大类的名字很重要，宁可压在别的球上也要显示
    const clear = down && free(down) && (n.type === "kind" || !balls.some((o) => o.n !== n && hits(down, o)));
    const box = down ? (clear ? down : null) : roomy && up;
    u.want = !!box || !up;
    if (!box) continue;
    u.wantSide = down ? -1 : 1;
    taken.push(box);
  }
}

// 逐帧淡入淡出；要换到另一侧时先淡出，看不见了再搬，不会跳一下
function stepLabel(label, ease) {
  const u = label.userData;
  if (u.side !== u.wantSide && u.show < 0.05) {
    u.side = u.wantSide;
    label.position.y = u.side > 0 ? u.above : u.below;
    label.center.y = u.side > 0 ? 1 : 0;  // 上方时文字底边对准球，下方时顶边对准球
  }
  const target = u.want && u.side === u.wantSide ? 1 : 0;
  u.show += (target - u.show) * ease;
  return u.show;
}

// ---------------------------------------------------------------- 高亮

function setHighlight(node) {
  highlightNodes.clear();
  highlightLinks.clear();
  if (node) {
    highlightNodes.add(node);
    node.neighbors.forEach((n) => highlightNodes.add(n));
    node.links.forEach((l) => highlightLinks.add(l));
  }
  state.hoverNode = node;
  // 只设定目标值，真正的明暗变化在 animate() 里逐帧渐变
  for (const n of graphData.nodes) {
    if (!n.__parts) continue;
    n.__parts.targetFade = !node || highlightNodes.has(n) ? 1 : 0.07;
    n.__parts.targetBoost = n === node ? 0.5 : 0;
  }
  refreshLinks();
}

function refreshLinks() {
  // “简洁”档下悬停会改变哪些连线可见，所以显隐也要一起刷新
  Graph.linkVisibility(Graph.linkVisibility())
    .linkColor(Graph.linkColor())
    .linkWidth(Graph.linkWidth())
    .linkDirectionalParticles(Graph.linkDirectionalParticles());
}

// 连线颜色：类型分支和技能连线用终点节点的颜色，机构和条目关联用固定颜色
const LINK_RGB = { org: "154,167,199", relation: "255,207,122", featured: "255,210,122" };
const linkRgb = (l) => LINK_RGB[l.type] ?? hexToRgb(l.target.color);

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return `${(v >> 16) & 255},${(v >> 8) & 255},${v & 255}`;
}

function linkColor(link) {
  const rgb = linkRgb(link);
  if (highlightLinks.has(link)) return `rgba(${rgb},0.85)`;
  return `rgba(${rgb},${highlightNodes.size ? 0.03 : { relation: 0.45, featured: 0.55 }[link.type] ?? 0.3})`;
}

// ---------------------------------------------------------------- 神经放电
// 每隔几秒随机挑一条经历，让一个光点从“我”出发，经过类型分支传到它，再传向它的某个技能或机构。

const HOP_MS = 650;

function linkBetween(a, b) {
  return a.links.find((l) => l.source === a && l.target === b);
}

function fire() {
  const entries = graphData.nodes.filter((n) => n.type === "entry" && n.__revealed && isVisible(n));
  if (state.lowFx || !entries.length || document.hidden) return;
  const featured = entries.filter((n) => n.featured);
  const toFeatured = featured.length > 0 && Math.random() < 0.4;  // 代表作更常收到信号
  const pool = toFeatured ? featured : entries;
  const entry = pool[Math.floor(Math.random() * pool.length)];
  if (state.linkMode === "none") {  // 连线都藏起来了：没有路可走，只让这颗星自己闪一下
    if (entry.__parts) entry.__parts.pulse = 1;
    return;
  }
  const kindNode = nodeById.get(`kind:${entry.kind}`);
  const me = nodeById.get("me");
  const path = toFeatured ? [linkBetween(me, entry)] : [linkBetween(me, kindNode), linkBetween(kindNode, entry)];
  const outward = entry.links.filter((l) => l.source === entry && linkShown(l));  // 只沿看得见的连线走
  if (outward.length) path.push(outward[Math.floor(Math.random() * outward.length)]);

  path.forEach((link, i) => {
    if (!link) return;
    // 出发前再看一眼：信号走到一半时，用户可能刚好把连线隐藏了
    setTimeout(() => { if (linkShown(link)) Graph.emitParticle(link); }, i * HOP_MS);
    setTimeout(() => { if (link.target.__parts) link.target.__parts.pulse = 1; }, (i + 1) * HOP_MS);
  });
}

(function scheduleFire() {
  setTimeout(() => { fire(); scheduleFire(); }, 2200 + Math.random() * 2000);
})();

// ---------------------------------------------------------------- 时间分层（星盘年轮）
// 开启后整张网压成一个水平的星盘，每条经历被吸到自己年份的轨道上（越早越靠里）。
// 轨道代表年份，固定不动；拖走小球时轨道亮起、拉出牵引线，松手后小球平滑地回到轨道。

const ringRadius = (year) => 45 + (year - state.minYear) * 32;

function orbitForce() {
  let nodes = [];
  function force(alpha) {
    for (const n of nodes) {
      if (n.type === "me") continue;
      // 压扁成星盘：经历几乎贴平，类型/技能/机构保留一点厚度，旋转时仍有立体感
      n.vy -= n.y * alpha * (n.type === "entry" ? 0.9 : 0.35);
      if (n.type !== "entry" || n.year == null) continue;
      const r = Math.hypot(n.x, n.z) || 1;
      const k = ((ringRadius(n.year) - r) / r) * Math.min(1, alpha * 3);
      n.vx += n.x * k;
      n.vz += n.z * k;
    }
  }
  force.initialize = (ns) => { nodes = ns; };
  return force;
}

const yearRings = new Map();  // 年份 → { ring, label }

function showYearRings(years) {
  yearRings.forEach(({ ring, label }) => Graph.scene().remove(ring, label));
  yearRings.clear();
  for (const y of years) {
    const radius = ringRadius(y);
    const points = Array.from({ length: 161 }, (_, i) => {
      const a = (i / 160) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    });
    const ring = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0x7b8fff, transparent: true, opacity: 0.14 }),
    );
    const div = document.createElement("div");
    div.className = "year-label";
    div.textContent = y;
    const label = new CSS2DObject(div);
    label.position.set(radius + 4, 0, 0);
    Graph.scene().add(ring, label);
    yearRings.set(y, { ring, label });
  }
}

function highlightRing(year, on) {
  const r = yearRings.get(year);
  if (!r) return;
  r.ring.material.opacity = on ? 0.7 : 0.14;
  r.ring.material.color.set(on ? 0xc4ceff : 0x7b8fff);
  r.label.element.classList.toggle("active", on);
}

// 牵引线：从被拖走的小球连到它原来在轨道上的位置，那里用一个小光点标出
const tether = { node: null, line: null, dot: null };

function startTether(node) {
  if (!state.layered || node.type !== "entry" || node.year == null) return;
  if (!tether.line) {
    tether.line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ transparent: true }),
    );
    tether.dot = new THREE.Sprite(new THREE.SpriteMaterial({
      map: GLOW_TEXTURE, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    tether.dot.scale.setScalar(7);
    Graph.scene().add(tether.line, tether.dot);
  }
  if (tether.node && tether.node !== node) highlightRing(tether.node.year, false);
  tether.node = node;
  tether.line.material.color.copy(tone(node.color));
  tether.dot.material.color.copy(tone(node.color));
  tether.line.visible = tether.dot.visible = true;
  highlightRing(node.year, true);
}

function updateTether() {
  const n = tether.node;
  const a = motion.moved.get(n)?.home;
  if (!a) return;
  const pos = tether.line.geometry.attributes.position;
  pos.setXYZ(0, n.x, n.y, n.z);
  pos.setXYZ(1, a.x, a.y, a.z);
  pos.needsUpdate = true;
  tether.line.geometry.computeBoundingSphere();
  tether.dot.position.copy(a);
  // 像橡皮筋：拉得越长越淡（越“细”）
  const len = a.distanceTo(new THREE.Vector3(n.x, n.y, n.z));
  tether.line.material.opacity = Math.max(0.15, Math.min(0.85, 18 / (len + 1)));
}

function endTether() {
  if (!tether.node) return;
  highlightRing(tether.node.year, false);
  tether.node = null;
  tether.line.visible = tether.dot.visible = false;
}

// ---------------------------------------------------------------- 拖动手感
// 3D 库自带的做法是一拖就给整张网重新“加热”，所有球一起乱动，松手后也回不到原位。
// 这里改成自己算：拖动时力学模拟保持静止，只有相连的球按比例柔和地跟着走；松手后全部平滑回到原位。

const FOLLOW_SPEED = 10;        // 拖动时跟随的快慢：越大跟得越紧
const RETURN_SPEED = 6;         // 松手后归位的快慢：越小越慢，6 大约 1 秒到位
const FOLLOW_CHILD = 0.7;       // 拖大类时，它的经历跟着走多少（1 = 完全同步）
const FOLLOW_NEAR = 0.3;        // 其他直接相连的球
const FOLLOW_FAR = 0.35;        // 再隔一层，在上一层的基础上打几折
const ALPHA_DECAY = 0.0228;     // 库的默认值：平时力学模拟冷却的速度

// 冻结力学模拟：把“热度”清零，并停掉不停把整张网重心拉回中心的那个力。
// 布局稳定后（或一开始拖动）就冻结，之后球的位置全由拖动和漂浮决定；重新排布局之前再解冻。
const layout = { frozen: false, center: null };

function freezeLayout() {
  if (layout.frozen) return;
  layout.frozen = true;
  layout.center = Graph.d3Force("center");
  Graph.d3Force("center", null);
  forceGraph().d3AlphaDecay(1);
}

function thawLayout() {
  if (!layout.frozen) return;
  layout.frozen = false;
  Graph.d3Force("center", layout.center);
  forceGraph().d3AlphaDecay(ALPHA_DECAY);
}

// moved：球 → { home 原位, pos 当前位置, vel 速度, weight 跟随比例 }
const motion = { node: null, moved: new Map() };

function moveState(n) {
  let m = motion.moved.get(n);
  if (!m) {
    // 原位不含漂浮的偏移；从这一刻起它归拖动管，漂浮从零重新开始
    m = { home: new THREE.Vector3(n.x, n.y, n.z).sub(n.__drift.off), pos: new THREE.Vector3(n.x, n.y, n.z), vel: new THREE.Vector3(), weight: 0 };
    n.__drift.off.set(0, 0, 0);
    n.__drift.amp = 0;
    motion.moved.set(n, m);
  }
  return m;
}

// 从被拖的球往外找两层，算出每个球跟着走多少
function followWeights(node) {
  const weights = new Map([[node, 1]]);
  let layer = [node];
  for (let depth = 0; depth < 2; depth++) {
    const next = [];
    for (const from of layer) {
      // 技能、机构常被很多经历共用，不再从它们往外传，否则半张网都会动
      if (from !== node && (from.type === "skill" || from.type === "org")) continue;
      for (const l of from.links) {
        const to = l.source === from ? l.target : l.source;
        if (l.type === "featured" || to.type === "me" || weights.has(to)) continue;
        const child = l.type === "tree" && l.source === from && from.type === "kind";
        let w = child ? FOLLOW_CHILD : FOLLOW_NEAR;
        if (depth > 0) w = weights.get(from) * FOLLOW_FAR;
        // 连着很多经历的技能、机构被其他线“拉住”，跟得少一些
        if (to.type === "skill" || to.type === "org") w /= Math.sqrt(to.neighbors.length);
        weights.set(to, w);
        next.push(to);
      }
    }
    layer = next;
  }
  return weights;
}

function startMotion(node, delta) {
  freezeLayout();
  // 库通知我们时球已经挪了第一步，要减回去才是真正的原位（归位途中又被抓住的，原位早就记好了）
  if (!motion.moved.has(node)) moveState(node).home.sub(new THREE.Vector3(delta.x, delta.y, delta.z));
  motion.node = node;
  motion.moved.forEach((m) => { m.weight = 0; });  // 上一次还没归位的球，继续回自己的原位
  followWeights(node).forEach((w, n) => { moveState(n).weight = w; });
}

function stepMotion(dt) {
  if (!motion.moved.size) return;
  const lead = motion.node && motion.moved.get(motion.node);
  if (lead) lead.pos.set(motion.node.x, motion.node.y, motion.node.z);
  const pull = lead ? lead.pos.clone().sub(lead.home) : new THREE.Vector3();
  const speed = lead ? FOLLOW_SPEED : RETURN_SPEED;
  const decay = Math.exp(-speed * dt);
  let moving = !!lead;

  motion.moved.forEach((m, n) => {
    if (n === motion.node) return;
    if (n.type !== "me" && n.fx != null) {  // 归位途中又被按住：停在手里
      m.pos.set(n.x, n.y, n.z);
      m.vel.set(0, 0, 0);
      moving = true;
      return;
    }
    // 临界阻尼：最快到位又不冲过头，和帧率无关
    const target = m.home.clone().addScaledVector(pull, m.weight);
    const off = m.pos.clone().sub(target);
    const push = m.vel.clone().addScaledVector(off, speed).multiplyScalar(dt);
    m.vel.addScaledVector(push, -speed).multiplyScalar(decay);
    m.pos.copy(target).add(off.add(push).multiplyScalar(decay));
    placeNode(n, m.pos);
    if (m.pos.distanceTo(m.home) > 0.05 || m.vel.length() > 0.1) moving = true;
  });

  updateTether();
  forceGraph().resetCountdown();  // 让引擎继续跑，连线才会跟着球动
  if (!moving) endMotion();
}

function placeNode(n, pos) {
  n.x = pos.x;
  n.y = pos.y;
  n.z = pos.z;
  n.vx = n.vy = n.vz = 0;
  if (n.type === "me") [n.fx, n.fy, n.fz] = [n.x, n.y, n.z];  // “我”一直是固定的
}

// 所有球准确放回原位
function endMotion() {
  if (!motion.moved.size) return;
  motion.moved.forEach((m, n) => placeNode(n, m.home));
  motion.moved.clear();
  motion.node = null;
  endTether();
}

// ---------------------------------------------------------------- 星体漂浮
// 布局稳定以后，每个大类带着自己的经历一起缓慢飘，每颗星再加一点自己的小浮动；“我”不动。
// 只是在原位上叠加偏移（每帧先减掉上一次的，再加新的），所以不会越飘越远。

const DRIFT_GROUP = 4.5;        // 整组一起飘的幅度（全景下 1 个单位约 1.3 像素）
const DRIFT_SELF = 1.6;         // 每颗星自己的小浮动
const DRIFT_SPEED = 1;          // 快慢：1 时一个来回约 10~20 秒
// 网站访客开了系统的“减少动画”就不飘、也没有流星和彩蛋，除非他在首页把 MOTION 切到了 FULL（见 site.js）；
// 自己本地用“低特效”控制
function choseFullMotion() { try { return localStorage.getItem("imap.site.motion") === "full"; } catch (err) { return false; } }
const CALM = !!VISITOR && matchMedia("(prefers-reduced-motion: reduce)").matches && !choseFullMotion();

const drift = { ready: false, flocks: new Map() };  // ready：布局稳定了；flocks：一起飘的组

// 一条平滑、不重样的路线：每个方向由两个周期不同的正弦叠成
function driftPath(period) {
  const axis = () => [0, 1].map((i) => ({
    w: (Math.PI * 2) / (period * (i ? 1.6 : 1) * (0.85 + Math.random() * 0.3)),
    p: Math.random() * Math.PI * 2,
  }));
  const axes = [axis(), axis(), axis()];
  return (t, out) => out.fromArray(axes.map(([a, b]) => 0.65 * Math.sin(t * a.w + a.p) + 0.35 * Math.sin(t * b.w + b.p)));
}

function setupDrift(nodes) {
  for (const n of nodes) {
    // 大类和它的经历共用一个组；技能、机构各飘各的
    const key = n.type === "kind" || n.type === "entry" ? `kind:${n.kind}` : n.id;
    if (!drift.flocks.has(key)) {
      drift.flocks.set(key, { path: driftPath(13), at: new THREE.Vector3(), t: 0, rate: 1, hold: false });
    }
    n.__drift = { flock: drift.flocks.get(key), path: driftPath(10), off: new THREE.Vector3(), amp: 0 };
  }
}

function stepDrift(dt) {
  const on = drift.ready && !state.lowFx && !CALM;
  // 悬停或选中的那一组慢慢停下来，方便看和点
  drift.flocks.forEach((f) => { f.hold = false; });
  for (const n of [state.hoverNode, state.selected]) if (n?.__drift) n.__drift.flock.hold = true;
  drift.flocks.forEach((f) => {
    f.rate += ((f.hold ? 0 : 1) - f.rate) * (1 - Math.exp(-dt * 4));
    f.t += dt * f.rate * DRIFT_SPEED;
    f.path(f.t, f.at);
  });

  const off = new THREE.Vector3();
  let active = false;
  for (const n of graphData.nodes) {
    const d = n.__drift;
    if (n.type === "me" || motion.moved.has(n)) continue;
    if (n.fx != null) { active = true; continue; }          // 被按住：停在原地
    if (!on && d.amp === 0) continue;
    // 幅度慢慢放大、收小，开关和归位之后都不会突然跳一下
    d.amp += ((on ? 1 : 0) - d.amp) * (1 - Math.exp(-dt * (on ? 0.8 : 3)));
    if (!on && d.amp < 0.005) d.amp = 0;

    d.path(d.flock.t, off).multiplyScalar(DRIFT_SELF);
    if (state.layered && n.type === "entry" && n.year != null) {
      // 时间分层：只沿着年份轨道来回滑，不离开轨道
      const x = n.x - d.off.x, z = n.z - d.off.z;
      const a = (d.flock.at.x * DRIFT_GROUP * d.amp) / (Math.hypot(x, z) || 1);
      off.set(x * Math.cos(a) - z * Math.sin(a) - x, off.y * d.amp, x * Math.sin(a) + z * Math.cos(a) - z);
    } else {
      off.addScaledVector(d.flock.at, state.layered ? DRIFT_GROUP * 0.4 : DRIFT_GROUP).multiplyScalar(d.amp);
    }
    n.x += off.x - d.off.x;
    n.y += off.y - d.off.y;
    n.z += off.z - d.off.z;
    d.off.copy(off);
    active = true;
  }
  if (active) forceGraph().resetCountdown();  // 让引擎继续跑，连线才会跟着球动
}

// 重新排布局之前：所有球回到不含漂浮的位置，等布局再次稳定后重新开始飘
function stopDrift() {
  drift.ready = false;
  for (const n of graphData.nodes) {
    n.x -= n.__drift.off.x;
    n.y -= n.__drift.off.y;
    n.z -= n.__drift.off.z;
    n.__drift.off.set(0, 0, 0);
    n.__drift.amp = 0;
  }
}

function setLayered(on, { moveCamera = true } = {}) {
  state.layered = on;
  const years = [...new Set(graphData.nodes.filter((n) => n.year != null).map((n) => n.year))].sort();
  state.minYear = years[0];
  endMotion();
  stopDrift();
  thawLayout();
  if (on && years.length) {
    Graph.d3Force("year", orbitForce());
    showYearRings(years);
    // 镜头抬高成俯视角度，方便看清一圈圈年轮
    if (moveCamera) {
      const d = Graph.camera().position.length();
      stopRotate();
      Graph.cameraPosition({ x: 0, y: d * 0.6, z: d * 0.8 }, { x: 0, y: 0, z: 0 }, 1200);
      scheduleRotate();
    }
  } else {
    Graph.d3Force("year", null);
    showYearRings([]);
  }
  Graph.d3ReheatSimulation();
}

// ---------------------------------------------------------------- 镜头、面板、筛选

// "我"固定在原点，所以只要算出最远节点的距离，就能让镜头正好装下整张网
function fitView(ms = 1000) {
  stopRotate();
  const radius = Math.max(40, ...graphData.nodes.map((n) => Math.hypot(n.x || 0, n.y || 0, n.z || 0) + n.size));
  const halfFov = (Graph.camera().fov * Math.PI) / 360;
  const dist = (radius / Math.sin(halfFov)) * 1.05;
  const cam = Graph.camera().position;
  const len = cam.length() || 1;  // 保持当前观察方向，只调整远近
  Graph.cameraPosition({ x: (cam.x / len) * dist, y: (cam.y / len) * dist, z: (cam.z / len) * dist }, { x: 0, y: 0, z: 0 }, ms);
  scheduleRotate();
}

// 镜头飞行动画和自动旋转会互相干扰，飞之前先停下旋转
function focusNode(node) {
  stopRotate();
  const dist = 110 + node.size * 4;
  const len = Math.hypot(node.x, node.y, node.z);
  const pos = len < 1
    ? { x: 0, y: 0, z: dist }
    : { x: node.x * (1 + dist / len), y: node.y * (1 + dist / len), z: node.z * (1 + dist / len) };
  Graph.cameraPosition(pos, { x: node.x, y: node.y, z: node.z }, 1200);
}

function selectNode(node) {
  state.selected = node;
  state.group = null;
  state.userMoved = true;
  setHighlight(node);
  focusNode(node);
  openPanel(node);
}

function clearSelection() {
  state.selected = null;
  state.group = null;
  levelCycle = { key: null, index: -1 };
  markCurrentRow(null);
  panel.hidden = true;
  setHighlight(null);
  scheduleRotate();
}

// labels：每一项前面的小标签（比如“产出”），可省略
function relatedList(nodes, labels = []) {
  if (!nodes.length) return `<p>${tr("暂无", "None")}</p>`;
  return `<ul class="related">${nodes.map((n, i) => `
    <li><button type="button" data-id="${esc(n.id)}" style="--c:${n.color}">${labels[i] ? `<em>${esc(labels[i])}</em>` : ""}${esc(n.label)}<small>${esc(n.period ?? "")}</small></button></li>`).join("")}</ul>`;
}

// ---------- 个人网站：公开 / 私密 ----------
// 三档：🔒 私密 / 不公开 / 🌐 公开。规则在后端（app/visibility.py）：从私密切走要二次确认
const VIS_OPTIONS = [["private", "🔒 私密"], ["", "不公开"], ["public", "🌐 公开"]];

function visibilitySwitch(node) {
  const current = node.visibility ?? "";
  return `<h3>个人网站</h3><div class="vis-switch">${VIS_OPTIONS.map(([value, label]) =>
    `<button type="button" data-vis="${value}" class="${value === current ? `on ${value}` : ""}" ${value === current ? "disabled" : ""}>${label}</button>`
  ).join("")}</div>`;
}

async function setVisibility(node, value, confirmed = false) {
  const body = new FormData();
  body.append("value", value);
  if (confirmed) body.append("confirm", "1");
  const resp = await fetch(`${node.url}/visibility`, { method: "POST", body, headers: { Accept: "application/json" } });
  const result = await resp.json();
  if (result.needConfirm) {
    if (confirm(result.msg)) return setVisibility(node, value, true);
    return;
  }
  if (result.ok) node.visibility = result.visibility;
  if (result.msg) showToast(esc(result.msg));
  if (state.selected === node) openPanel(node);
}

function openPanel(node) {
  let html = `<button type="button" class="panel-close" title="${tr("关闭", "Close")}">✕</button>`;
  if (node.type === "entry") {
    const meta = [node.org, node.role, node.level].filter(Boolean).join(" · ");
    const rels = relationsOf(node);
    html += `
      <div class="tip-head"><span class="tip-kind" style="--c:${node.color}">${esc(node.kindLabel)}</span><span class="tip-period">${esc(node.period)}</span></div>
      <h2>${esc(node.label)}</h2>
      ${meta ? `<p class="tip-meta">${esc(meta)}</p>` : ""}
      ${growthBlock(node)}
      ${node.description ? `<h3>${tr("描述", "About")}</h3><p>${esc(node.description)}</p>` : ""}
      ${node.highlights.length ? `<h3>${tr("成果要点", "Highlights")}</h3><ul>${node.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
      ${node.skills.length ? `<h3>${tr("技能", "Skills")}</h3><div class="tip-chips">${node.skills.map((s) => `<span class="tip-chip">${esc(s)}</span>`).join("")}</div>` : ""}
      ${rels.length ? `<h3>${tr("关联经历", "Related experiences")}</h3>${relatedList(rels.map((r) => r.node), rels.map((r) => r.label))}` : ""}
      <h3>${tr("证明文件", "Proof")}</h3><p>${node.files ? tr(`${node.files} 个`, some(node.files, "file")) : tr("暂无", "None")}</p>
      ${node.issues.length ? `<h3>待完善</h3><div class="tip-foot">${node.issues.map((i) => `<span class="tip-issue">${esc(i)}</span>`).join("")}</div>` : ""}
      ${VISITOR ? "" : visibilitySwitch(node)}
      ${node.url ? `<div class="panel-actions"><a class="primary" href="${node.url}">打开详情</a><a href="${node.url}/edit">编辑</a></div>` : ""}`;
  } else {
    const entries = node.neighbors.filter((n) => n.type === "entry");
    const sub = node.type === "me" || node.type === "kind" ? countEntries(node.count)
      : `${node.categoryLabel ? `${node.categoryLabel} · ` : ""}${countLinked(node.count)}`;
    html += `<h2>${esc(node.label)}</h2><p class="tip-meta">${sub}</p>`;
    if (node.type === "kind") html += growthBlock(node);
    html += node.type === "me"
      ? `<h3>${tr("经历类型", "Categories")}</h3>${relatedList(node.neighbors)}`
      : `<h3>${tr("相关条目", "Experiences")}</h3>${relatedList(entries)}`;
    if (node.url) html += `<div class="panel-actions"><a href="${node.url}">在素材库中筛选</a></div>`;
  }
  panel.innerHTML = html;
  panel.style.setProperty("--c", node.color);
  panel.hidden = false;
  panel.querySelector(".panel-close").addEventListener("click", clearSelection);
  panel.querySelectorAll("[data-id]").forEach((btn) =>
    btn.addEventListener("click", () => selectNode(nodeById.get(btn.dataset.id)))
  );
  panel.querySelectorAll("[data-vis]").forEach((btn) =>
    btn.addEventListener("click", () => setVisibility(node, btn.dataset.vis))
  );
}

function isVisible(node) {
  if (node.type === "entry" || node.type === "kind") return !state.hiddenKinds.has(node.kind);
  if (node.type === "me") return true;
  return node.neighbors.some((n) => n.type === "entry" && !state.hiddenKinds.has(n.kind));
}

// 连线开关四档（技能、机构、关联的线叠在一起像蜘蛛网，所以默认收起来）：
//   simple     简洁：只常驻主干（我 → 类型 → 经历），其余连线在悬停或选中某个球时才出现
//   all        全部
//   noRelation 全部（不含关联）：条目之间的关联线平时不显示
//   none       隐藏：主干和代表作金线也收起来，只看星星
// 任何一档下，悬停或选中的球自己的连线都会显示。
const LINK_MODES = ["simple", "all", "noRelation", "none"];

function linkModeAllows(l) {
  if (highlightLinks.has(l)) return true;
  if (state.linkMode === "none") return false;
  if (l.type === "tree" || l.type === "featured" || state.linkMode === "all") return true;
  return state.linkMode === "noRelation" && l.type !== "relation";
}

function linkShown(l) {
  // 入场动画期间，两端都“长出来”之后连线才接通
  return isVisible(l.source) && isVisible(l.target) && l.source.__revealed && l.target.__revealed
    && linkModeAllows(l);
}

function applyVisibility() {
  Graph.nodeVisibility(isVisible).linkVisibility(linkShown);
  renderAchievements();  // 图例隐藏了某个类型，点亮进度也跟着变
}

// ---------------------------------------------------------------- 自动旋转

let rotateTimer = null;
function stopRotate() {
  clearTimeout(rotateTimer);
  Graph.controls().autoRotate = false;
}
function scheduleRotate() {
  clearTimeout(rotateTimer);
  rotateTimer = setTimeout(() => {
    if (!state.selected && !state.hoverNode && !state.dragging) Graph.controls().autoRotate = true;
  }, 6000);
}

// ---------------------------------------------------------------- 背景星尘
// 远景星空：两层星星交替微微闪烁，跟着镜头走（像天空盒，永远在最远处）。
// 近景浮尘：散落在网络周围、缓慢漂移，转动视角时有前后错落的空间感。

function starLayer(count, rMin, rMax, size, opacity) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const r = rMin + Math.random() * (rMax - rMin);
    const s = Math.sqrt(1 - u * u);
    positions.set([r * s * Math.cos(theta), r * u, r * s * Math.sin(theta)], i * 3);
    c.setHSL(0.58 + Math.random() * 0.1, 0.45, 0.6 + Math.random() * 0.3);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    size, map: GLOW_TEXTURE, vertexColors: true, transparent: true, opacity,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  points.raycast = noRaycast;
  return points;
}

const stars = {
  sky: new THREE.Group(),
  twinkleA: starLayer(1300, 1000, 1700, 7, 0.5),
  twinkleB: starLayer(800, 1000, 1700, 10, 0.35),
  dust: starLayer(450, 90, 520, 2.4, 0.3),
};
stars.sky.add(stars.twinkleA, stars.twinkleB);

function updateStars(dt, t) {
  stars.sky.position.copy(Graph.camera().position);
  stars.sky.rotation.y += dt * 0.004;
  stars.twinkleA.material.opacity = 0.55 + 0.15 * Math.sin(t * 0.8);
  stars.twinkleB.material.opacity = 0.4 + 0.15 * Math.sin(t * 0.8 + Math.PI);
  stars.dust.visible = !state.lowFx;
  stars.dust.rotation.y -= dt * 0.012;
  stars.dust.rotation.x += dt * 0.003;
}

// ---------------------------------------------------------------- 星云（聚在一起的星）
// 经历多的大类，有机会被一片很淡的星云裹住。每次打开星图重新抽，一共 1~3 片，少才特别。
// 不是一个大圆罩：每颗星带一团雾，大类和星之间再补一团，靠得近自然连成一片，形状跟着星走。
// 挨得近的两类有机会连成一片“大星云”：两种颜色在中间交融，另有外纱、发光的丝缕和新生的小星。
// （和“星云之路”大类自己的特效 nebulaCloud 是两回事。）

const CLOUD_MIN_ENTRIES = 3;    // 至少几条经历才有资格
const CLOUD_NEXT = [0.7, 0.45]; // 有了第一片后，再有第二片、第三片的机会
const CLOUD_GRAND = 0.45;       // 有挨得近的两类时，连成大星云的机会
const CLOUD_GRAND_GAP = 80;     // 两类之间的空隙小于这个距离，才算挨得近
const CLOUD_PUFFS = 14;         // 每类最多几团雾，经历再多也不会越叠越亮
const CLOUD_OPACITY = 0.11;     // 每团雾的浓度

// 平滑的随机起伏（值噪声）：格点上放随机数，中间平滑过渡
function valueNoise(cells) {
  const grid = Array.from({ length: (cells + 1) ** 2 }, Math.random);
  const smooth = (v) => v * v * (3 - 2 * v);
  return (u, v) => {  // u、v 在 0~1 之间
    const x = u * cells, y = v * cells;
    const xi = Math.min(cells - 1, Math.floor(x)), yi = Math.min(cells - 1, Math.floor(y));
    const fx = smooth(x - xi), fy = smooth(y - yi);
    const at = (i, j) => grid[(yi + j) * (cells + 1) + xi + i];
    return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
  };
}

// 一团絮状的雾：大起伏定轮廓，细起伏出丝缕，低的地方就是暗缝；边缘渐渐消失。做 3 种，免得看出重复
const PUFF_TEXTURES = [0, 1, 2].map(() => canvasTexture(256, (ctx, s) => {
  const layers = [[3, 0.5], [7, 0.27], [15, 0.15], [31, 0.08]].map(([cells, w]) => [valueNoise(cells), w]);
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = x / s, v = y / s;
    const n = layers.reduce((sum, [noise, w]) => sum + noise(u, v) * w, 0);
    const edge = 1 - Math.hypot(u - 0.5, v - 0.5) * 2;  // 中心 1，边上 0
    const wisp = Math.min(1, Math.max(0, (n - 0.34) / 0.4)) ** 1.6;
    // 边界也跟着噪声起伏，外沿才不会是一个圆
    const fade = Math.min(1, Math.max(0, edge * 1.9 - (1 - n) * 0.75)) * Math.min(1, Math.max(0, edge * 4));
    img.data.set([255, 255, 255, 255 * wisp * fade ** 2], (y * s + x) * 4);
  }
  ctx.putImageData(img, 0, 0);
}));

// 发光的丝缕：噪声穿过中间值的地方连成细线，像星云里被照亮的边缘
const FILAMENT_TEXTURES = [0, 1].map(() => canvasTexture(256, (ctx, s) => {
  const big = valueNoise(6), mid = valueNoise(14), fine = valueNoise(30), soft = valueNoise(5);
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = x / s, v = y / s;
    const n = big(u, v) * 0.55 + mid(u, v) * 0.3 + fine(u, v) * 0.15;
    // 细线带一圈柔光；再乘一层大起伏，让它断断续续，不是一根连到底
    const d = Math.abs(n - 0.5);
    const line = Math.max(0, 1 - d * 26) ** 2 * 0.45 + Math.max(0, 1 - d * 7) ** 2 * 0.55;
    const broken = Math.min(1, Math.max(0, (soft(u, v) - 0.38) * 2.6));
    const edge = Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.5) * 2);
    img.data.set([255, 255, 255, 255 * line * broken * Math.min(1, edge * 1.6) ** 2], (y * s + x) * 4);
  }
  ctx.putImageData(img, 0, 0);
}));

// 正在显示的星云：{ kinds 裹住的大类, grand 是否大星云, puffs 雾团, stars 新生小星 }
const clouds = [];
const cloudFade = new Map();  // 大类 → 淡入淡出的进度

const nodePos = (n, out = new THREE.Vector3()) => out.set(n.x, n.y, n.z);

function weightedPick(items, weight) {
  let roll = Math.random() * items.reduce((sum, i) => sum + weight(i), 0);
  return items.find((i) => (roll -= weight(i)) < 0) ?? items[0];
}

// 抽星云，返回若干组大类：[一类] 是普通星云，[两类] 是连起来的大星云。经历越多越容易抽中
function pickClouds() {
  const pool = graphData.nodes.filter((n) => n.type === "kind").map((kind) => {
    const members = graphData.nodes.filter((n) => n.type === "entry" && n.kind === kind.kind);
    const center = new THREE.Vector3();
    members.forEach((n) => center.add(nodePos(n).divideScalar(members.length)));
    const spread = members.reduce((sum, n) => sum + center.distanceTo(nodePos(n)), 0) / members.length;
    // 走“星云之路”的大类自己就有星云，机会少一些
    return { kind, members, center, spread, weight: members.length * (kind.path === "nebula" ? 0.4 : 1) };
  }).filter((c) => c.members.length >= CLOUD_MIN_ENTRIES);
  if (!pool.length) return [];

  const gap = (a, b) => a.center.distanceTo(b.center) - a.spread - b.spread;
  const pairs = pool.flatMap((a, i) => pool.slice(i + 1).map((b) => [a, b]))
    .filter(([a, b]) => gap(a, b) < CLOUD_GRAND_GAP);
  const grand = pairs.length > 0 && Math.random() < CLOUD_GRAND;
  const groups = [grand ? weightedPick(pairs, ([a, b]) => a.weight + b.weight) : [weightedPick(pool, (c) => c.weight)]];

  // 再抽别的；离已有的太近就不要，免得没连起来又糊在一起
  for (const chance of CLOUD_NEXT.slice(grand ? 1 : 0)) {
    const rest = pool.filter((c) => groups.flat().every((g) => g !== c && gap(g, c) > 30));
    if (!rest.length || Math.random() > chance) break;
    groups.push([weightedPick(rest, (c) => c.weight)]);
  }
  return groups;
}

// 加一团雾。a、b、at：位置在 a → b 连线的哪一处；offset 再偏一点；power 浓度倍数
function addPuff(cloud, { a, b, at, offset = null, kinds, map, color, size, power = 1, spin = 0.03 }) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial(additive({
    map, color, opacity: 0, rotation: Math.random() * 6.28,
  })));
  sprite.scale.setScalar(size);
  sprite.renderOrder = -1;  // 先画雾，再画星
  sprite.raycast = noRaycast;
  Graph.scene().add(sprite);
  cloud.puffs.push({ sprite, a, b, at, offset, kinds, power, spin: (Math.random() - 0.5) * spin, phase: Math.random() * 6.28 });
}

const randomOf = (list) => list[Math.floor(Math.random() * list.length)];
const randomOffset = (r) => new THREE.Vector3().randomDirection().multiplyScalar(r * (0.4 + Math.random() * 0.6));

function makeClouds() {
  for (const group of pickClouds()) {
    const cloud = { kinds: group.map((c) => c.kind), grand: group.length > 1, puffs: [], stars: null };
    const grow = cloud.grand ? 1.2 : 1;
    for (const { kind, members } of group) {
      const chosen = [...members].sort(() => Math.random() - 0.5).slice(0, CLOUD_PUFFS / 2);
      for (const n of chosen) for (const at of [1, 0.45]) {
        addPuff(cloud, {
          a: kind, b: n, at, kinds: [kind], map: randomOf(PUFF_TEXTURES),
          // 里层是大类本来的颜色，外层往旁边的色相偏一点，像真的星云那样有层次
          color: tone(kind.color).offsetHSL(at === 1 ? -0.05 - Math.random() * 0.05 : 0, -0.08, 0),
          size: (at === 1 ? 62 + Math.random() * 18 : 78 + Math.random() * 20) * grow,
          power: cloud.grand ? 0.8 : 1,  // 大星云层数多，每层淡一点，免得里面的星星发白
        });
      }
    }
    if (cloud.grand) addGrandParts(cloud, group);
    clouds.push(cloud);
  }
}

// 大星云多出来的部分
function addGrandParts(cloud, [one, two]) {
  const kinds = cloud.kinds;
  const [a, b] = kinds;
  const colorAt = (t) => tone(a.color).lerp(tone(b.color), t);  // 沿途从一种颜色过渡到另一种
  const length = one.center.distanceTo(two.center);

  // 桥：把两片连起来，中间的颜色是两边混出来的
  for (let i = 1; i <= 5; i++) {
    const at = i / 6;
    addPuff(cloud, { a, b, at, offset: randomOffset(12), kinds, map: randomOf(PUFF_TEXTURES), color: colorAt(at), size: 80 + Math.random() * 25, power: 0.8 });
  }
  // 外纱：几层很大、很淡的雾，撑出体量
  for (const at of [0.2, 0.5, 0.8]) {
    addPuff(cloud, { a, b, at, offset: randomOffset(18), kinds, map: randomOf(PUFF_TEXTURES), color: colorAt(at).offsetHSL(-0.06, 0, 0), size: length * 1.1 + 90, power: 0.5, spin: 0.012 });
  }
  // 丝缕：细而亮的线，是大星云最显眼的地方
  for (const at of [0.05, 0.35, 0.65, 0.95]) {
    addPuff(cloud, { a, b, at, offset: randomOffset(10), kinds, map: randomOf(FILAMENT_TEXTURES), color: colorAt(at).lerp(new THREE.Color("#fff1dc"), 0.15), size: 105 + Math.random() * 30, power: 1.3, spin: 0.02 });
  }

  // 新生的小星：散在雾里，各自一明一暗
  const nodes = [...kinds, ...one.members, ...two.members];
  const anchors = Array.from({ length: 90 }, () => ({
    a: randomOf(nodes), b: randomOf(nodes), at: Math.random(), offset: randomOffset(20), phase: Math.random() * 6.28, speed: 0.5 + Math.random() * 1.2,
    color: colorAt(Math.random()).lerp(new THREE.Color("#ffffff"), 0.6),
  }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(anchors.length * 3), 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(anchors.length * 3), 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size: 2.6, map: GLOW_TEXTURE, vertexColors: true, opacity: 0,
  })));
  points.raycast = noRaycast;
  points.frustumCulled = false;  // 位置每帧都在变，不做视野裁剪
  Graph.scene().add(points);
  cloud.stars = { points, anchors };
}

function updateClouds(dt, t) {
  // 低特效、图例里隐藏了这一类时淡出
  for (const kind of new Set(clouds.flatMap((c) => c.kinds))) {
    const target = state.lowFx || !isVisible(kind) ? 0 : 1;
    const now = cloudFade.get(kind) ?? 0;
    cloudFade.set(kind, now + (target - now) * (1 - Math.exp(-dt * (target ? 0.7 : 4))));
  }
  // 悬停别的球时，跟着自己的大类一起变暗；大星云中间的部分要两类都在才显示
  const fadeOf = (kinds) => Math.min(...kinds.map((k) => cloudFade.get(k) * (k.__parts?.fade ?? 1)));
  const from = new THREE.Vector3(), to = new THREE.Vector3();
  const place = (p) => {
    nodePos(p.a, from).lerp(nodePos(p.b, to), p.at);
    return p.offset ? from.add(p.offset) : from;
  };

  for (const c of clouds) {
    for (const p of c.puffs) {
      const o = CLOUD_OPACITY * p.power * fadeOf(p.kinds);
      p.sprite.visible = o > 0.001;
      p.sprite.position.copy(place(p));
      p.sprite.material.rotation += dt * p.spin;
      p.sprite.material.opacity = o * (0.85 + 0.15 * Math.sin(t * 0.35 + p.phase));
    }
    if (!c.stars) continue;
    const { points, anchors } = c.stars;
    const { position, color } = points.geometry.attributes;
    anchors.forEach((s, i) => {
      const v = place(s);
      position.setXYZ(i, v.x, v.y, v.z);
      const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase)) ** 3;
      color.setXYZ(i, s.color.r * glow, s.color.g * glow, s.color.b * glow);
    });
    position.needsUpdate = color.needsUpdate = true;
    points.material.opacity = 0.8 * fadeOf(c.kinds);
    points.visible = points.material.opacity > 0.005;
  }
}

// ---------------------------------------------------------------- 背景：银河与远景星云
// 都放在 stars.sky 里，跟着镜头走，永远在最远处。亮度压得很低（低于泛光阈值），只让背景不空。

const SKY_BRIGHT = 0.6;         // 银河和远景星云的亮度，0~1

// 横向首尾相接的噪声，贴到球上才没有接缝
function wrapNoise(nx, ny) {
  const grid = Array.from({ length: nx * (ny + 1) }, Math.random);
  const smooth = (v) => v * v * (3 - 2 * v);
  return (u, v) => {
    const x = u * nx, y = v * ny;
    const xi = Math.floor(x) % nx, yi = Math.min(ny - 1, Math.floor(y));
    const fx = smooth(x - Math.floor(x)), fy = smooth(y - yi);
    const at = (i, j) => grid[(yi + j) * nx + ((xi + i) % nx)];
    return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
  };
}

function makeMilkyWay() {
  const w = 1024, h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(w, h);
  const layers = [[12, 8, 0.45], [28, 18, 0.3], [64, 40, 0.16], [140, 80, 0.09]].map(([a, b, k]) => [wrapNoise(a, b), k]);
  const lane = wrapNoise(18, 10);
  for (let y = 0; y < h; y++) {
    const lat = (y / h - 0.5) * Math.PI;
    if (Math.abs(lat) > 0.75) continue;  // 离银河远的地方留空
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const n = layers.reduce((sum, [noise, k]) => sum + noise(u, v) * k, 0);
      const core = Math.exp(-(((u - 0.5) / 0.13) ** 2));  // 银心：更宽、更亮、偏紫
      const bend = (lane(u, 0.3) - 0.5) * 0.16;
      const width = 0.17 + core * 0.09;
      const band = Math.exp(-(((lat - bend) / width) ** 2)) * Math.max(0, n - 0.27) * 2.1;
      // 中间一条弯弯曲曲的暗缝
      const dark = 1 - 0.75 * Math.exp(-(((lat - bend * 0.4 - (n - 0.5) * 0.25) / 0.045) ** 2)) * (0.4 + 0.6 * lane(u, v));
      const raw = band * dark * (0.75 + core * 0.4);
      const light = raw / (1 + raw * 0.9) + (Math.random() - 0.5) * 0.02 * band;  // 加一点颗粒，避免色带；最亮处压一压
      const i = (y * w + x) * 4;
      img.data[i] = light * (46 + core * 14);
      img.data[i + 1] = light * (56 - core * 2);
      img.data[i + 2] = light * (92 - core * 4);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const band = new THREE.Mesh(
    new THREE.SphereGeometry(1800, 48, 32),
    new THREE.MeshBasicMaterial(additive({ map, side: THREE.BackSide, fog: false, opacity: Math.min(1, SKY_BRIGHT) })),
  );
  band.renderOrder = -10;
  band.raycast = noRaycast;

  // 银河里密密的小星
  const dots = starLayer(1500, 1000, 1700, 5, 0.32);
  const pos = dots.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.random() * Math.PI * 2;
    const lat = (Math.random() + Math.random() + Math.random() - 1.5) * 0.28;
    pos.setXYZ(i, Math.cos(a) * Math.cos(lat) * 1500, Math.sin(lat) * 1500, Math.sin(a) * Math.cos(lat) * 1500);
  }

  const group = new THREE.Group();
  group.add(band, dots);
  // 先转经度（银心落在默认视角偏右），再整体倾斜：不管自转到哪个方向，都能看到一段斜着的银河
  group.rotation.set(0, 1.25, 0.5, "ZYX");
  return group;
}

// 三片远景星云：又大又暗，散在天空不同方向
function makeFarNebulae() {
  const group = new THREE.Group();
  [["#3f5fae", 0.4, 0.35], ["#7a3f8f", 2.6, -0.3], ["#2f7a78", 4.5, 0.15]].forEach(([color, a, lat]) => {
    for (let i = 0; i < 4; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial(additive({
        map: PUFF_TEXTURES[i % PUFF_TEXTURES.length], color: new THREE.Color(color).offsetHSL((Math.random() - 0.5) * 0.08, 0, 0),
        opacity: 0.08 * SKY_BRIGHT, rotation: Math.random() * 6.28, fog: false,
      })));
      const b = a + (Math.random() - 0.5) * 0.35, c = lat + (Math.random() - 0.5) * 0.25;
      sprite.position.set(Math.cos(b) * Math.cos(c), Math.sin(c), Math.sin(b) * Math.cos(c)).multiplyScalar(1600);
      sprite.scale.setScalar(650 + Math.random() * 350);
      sprite.renderOrder = -9;
      sprite.raycast = noRaycast;
      group.add(sprite);
    }
  });
  return group;
}

stars.deep = new THREE.Group();
stars.deep.add(makeMilkyWay(), makeFarNebulae());
stars.sky.add(stars.deep);

// ---------------------------------------------------------------- 背景：流星和稀有彩蛋
// 流星每 20~40 秒一颗，又小又淡。彩蛋一次只来一种（见 EGGS），轮完一遍才会重复：
// 打开后不久就来第一个，之后平均一分多钟一个（没有人会一直盯着星图，隔太久就看不到了）。
// 网址加上 ?eggs（/graph?eggs）会一个接一个地播，方便看效果。

const METEOR_EVERY = [20, 40];      // 秒
const EGG_FIRST = [12, 25];         // 打开星图后多久来第一个彩蛋
const EGG_EVERY = [30, 70];         // 上一个播完后，再过多久来下一个
const EGG_DEMO = new URLSearchParams(location.search).has("eggs");
const SKY_DIST = 900;               // 离镜头多远：在所有星球后面；这个距离上 1 个单位约 1 像素

stars.events = new THREE.Group();   // 跟着镜头平移，但不跟着天空自转
const skyEvents = [];               // 正在播放的，每个是 (dt) => 是否还要继续
const between = ([a, b]) => a + Math.random() * (b - a);
const skyTimer = { meteor: between([8, 20]), egg: EGG_DEMO ? 4 : between(EGG_FIRST), bag: [], last: null };

// 画面上的一点（-1~1）→ 相对镜头的位置。取出现那一刻的视角，之后转动镜头它留在天上原处
function skyPoint(x, y, dist = SKY_DIST) {
  const cam = Graph.camera();
  const half = Math.tan((cam.fov * Math.PI) / 360) * dist;
  return new THREE.Vector3(x * half * cam.aspect, y * half, -dist).applyQuaternion(cam.quaternion);
}

// 在 at 这一点朝 ahead 方向走，屏幕上是什么角度：让贴图朝着运动方向。
// 只看眼前一小步，不能拿航线的起点和终点算：转动视角后其中一头会跑到镜头背后，方向就反了
function screenAngle(at, ahead) {
  const inv = Graph.camera().quaternion.clone().invert();
  const p = at.clone().applyQuaternion(inv);
  const v = ahead.clone().applyQuaternion(inv);
  return Math.atan2(v.y * -p.z + p.y * v.z, v.x * -p.z + p.x * v.z);
}

function skySprite(map, color, w, h = w, opts = {}) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial(additive({ map, color, opacity: 0, fog: false, ...opts })));
  sprite.scale.set(w, h, 1);
  sprite.renderOrder = -5;
  sprite.raycast = noRaycast;
  stars.events.add(sprite);
  return sprite;
}

function dropSky(...objects) {
  for (const o of objects) {
    stars.events.remove(o);
    o.material.dispose();
    if (!o.isSprite) o.geometry.dispose();
  }
}

const fadeInOut = (k, edge = 0.15) => Math.min(1, k / edge, (1 - k) / edge);  // k：进度 0~1

// 光尾：右端是头，往左渐渐消失
const STREAK_TEXTURE = canvasTexture(128, (ctx, s) => {
  const g = ctx.createLinearGradient(0, 0, s, 0);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.7, "rgba(255,255,255,0.35)");
  g.addColorStop(1, "rgba(255,255,255,1)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  ctx.globalCompositeOperation = "destination-in";
  const v = ctx.createLinearGradient(0, 0, 0, s);
  v.addColorStop(0, "rgba(255,255,255,0)");
  v.addColorStop(0.5, "rgba(255,255,255,1)");
  v.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, s, s);
});

// 彗尾：右端是头，越往左越宽、越淡，边缘柔和
const TAIL_TEXTURE = canvasTexture(256, (ctx, s) => {
  const img = ctx.createImageData(s, s);
  const noise = valueNoise(9);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const far = 1 - x / s;                      // 0 = 头，1 = 尾巴尖
    const half = 0.04 + 0.42 * far ** 0.8;      // 这一处尾巴有多宽
    const side = Math.abs(y / s - 0.5) / half;
    const a = Math.exp(-side * side * 3.5) * (1 - far) ** 1.7 * Math.min(1, 0.09 / half + 0.35) * (0.75 + 0.5 * noise(x / s * 0.4, y / s));
    img.data.set([255, 255, 255, 255 * Math.min(1, a) * Math.min(1, (0.5 - Math.abs(y / s - 0.5)) * 12)], (y * s + x) * 4);
  }
  ctx.putImageData(img, 0, 0);
});

function meteor() {
  const side = Math.random() < 0.5 ? 1 : -1;
  const x = side * (0.1 + Math.random() * 0.8), y = 0.35 + Math.random() * 0.55;
  const from = skyPoint(x, y), to = skyPoint(x - side * (0.3 + Math.random() * 0.25), y - 0.3 - Math.random() * 0.3);
  const tail = skySprite(STREAK_TEXTURE, "#cfe0ff", 1, 2.6);
  tail.center.set(1, 0.5);
  const life = 0.9 + Math.random() * 0.5;
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const k = Math.min(1, t / life);
    tail.position.lerpVectors(from, to, k);
    tail.material.rotation = screenAngle(tail.position, to.clone().sub(from));
    tail.scale.x = 20 + 110 * Math.sin(Math.PI * Math.min(1, k * 1.2 + 0.1) * 0.8);
    tail.material.opacity = 0.6 * fadeInOut(k, 0.25);
    if (k < 1) return true;
    dropSky(tail);
    return false;
  });
}

// 飞船模型（vendor/ships.js，由 tools/ships/build.py 打包）：第一次用到时才解码。船头朝 +z，上方是 +y
const shipModels = {};

function shipModel(name) {
  if (shipModels[name]) return shipModels[name];
  const data = window.IMAP_SHIPS[name];
  const bytes = (key) => Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0)).buffer;
  const ints = new Int16Array(bytes("position"));
  const position = Float32Array.from(ints, (v) => (v / 32767) * data.span);
  const light = new Uint8Array(bytes("light"));
  const color = new Float32Array(light.length * 3);
  light.forEach((v, i) => color.fill(v / 255, i * 3, i * 3 + 3));  // 光照已经算好，存成顶点亮度
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Uint16Array(bytes("uv")), 2, true));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes("index")), 1));
  const map = new THREE.TextureLoader().load(data.texture);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map, color: "#b9c0cc", vertexColors: true, fog: false, side: THREE.DoubleSide });
  const lights = new THREE.BufferGeometry();
  lights.setAttribute("position", new THREE.Float32BufferAttribute(data.lights.flat(), 3));
  return (shipModels[name] = { data, geometry, material, lights });
}

function shipEgg() {
  const side = Math.random() < 0.5 ? 1 : -1;  // 1：从左往右
  const y = -0.1 + Math.random() * 0.75;
  // 由近飞向远（或反过来），不是贴着屏幕平移
  const near = Math.random() < 0.5 ? [0.8, 1.25] : [1.25, 0.8];
  const from = skyPoint(-1.3 * side, y, SKY_DIST * near[0]);
  const to = skyPoint(1.3 * side, y + (Math.random() - 0.5) * 0.3, SKY_DIST * near[1]);
  flyShip(from, to, 24);
}

// 一艘随机的飞船从 from 飞到 to，用 life 秒。
// gate：从虫洞里钻出来时用，虫洞在 from，还没穿过洞口的部分看不见（用裁剪面切掉）
function flyShip(from, to, life, gate = false) {
  const names = Object.keys(window.IMAP_SHIPS || {});
  if (!names.length) return;  // 模型文件没加载到
  const { data, geometry, material: base, lights } = shipModel(names[Math.floor(Math.random() * names.length)]);
  const material = gate ? base.clone() : base;
  const cut = new THREE.Plane();
  if (gate) {
    Graph.renderer().localClippingEnabled = true;
    material.clippingPlanes = [cut];
  }

  const ship = new THREE.Group();
  ship.scale.setScalar(data.scale);
  const windows = new THREE.Points(lights, new THREE.PointsMaterial(additive({
    size: 3.4, map: GLOW_TEXTURE, color: "#ffe2a8", opacity: 0.8, fog: false,
    clippingPlanes: gate ? [cut] : null,
  })));
  ship.add(new THREE.Mesh(geometry, material), windows);
  ship.traverse((o) => { o.raycast = noRaycast; });
  stars.events.add(ship);
  const flames = data.engines.map(([ex, ey, ez, r]) => {
    const trail = skySprite(STREAK_TEXTURE, data.accent, r * data.scale * 13, r * data.scale * 1.5);
    trail.center.set(1, 0.5);
    return { at: new THREE.Vector3(ex, ey, ez), r, trail, glow: skySprite(GLOW_TEXTURE, data.accent, r * data.scale * 3) };
  });

  const ahead = to.clone().sub(from).normalize();
  const up = skyUp(ahead);
  const basis = new THREE.Matrix4();
  const bankUp = new THREE.Vector3();
  const start = gate ? from.clone().addScaledVector(ahead, -data.scale * data.span) : from;  // 船头正好在洞口里
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const k = Math.min(1, t / life);
    ship.position.lerpVectors(start, to, k).addScaledVector(up, gate ? 0 : Math.sin(t * 0.7) * 3);
    if (gate) {
      stars.events.updateMatrixWorld();
      cut.setFromNormalAndCoplanarPoint(ahead, from.clone().applyMatrix4(stars.events.matrixWorld));
    }
    // 侧过身把船背露给镜头，再随着起伏轻轻左右晃
    const facing = ship.position.clone().negate().normalize();
    facing.addScaledVector(ahead, -facing.dot(ahead)).normalize();
    const bank = 0.6 + 0.12 * Math.sin(t * 0.55);
    bankUp.copy(up).multiplyScalar(Math.cos(bank)).addScaledVector(facing, Math.sin(bank)).normalize();
    basis.makeBasis(new THREE.Vector3().crossVectors(bankUp, ahead), bankUp, ahead);
    ship.quaternion.setFromRotationMatrix(basis);
    const angle = screenAngle(ship.position, ahead);
    flames.forEach(({ at, r, trail, glow }, i) => {
      glow.position.copy(at).multiplyScalar(data.scale).applyQuaternion(ship.quaternion).add(ship.position);
      trail.position.copy(glow.position);
      trail.material.rotation = angle;
      glow.material.opacity = 0.62 + 0.12 * Math.sin(t * 17 + i * 2);
      trail.material.opacity = 0.26 + 0.04 * Math.sin(t * 13 + i);
      if (!gate) return;
      const out = glow.position.clone().sub(from).dot(ahead);  // 引擎穿过洞口多远：尾焰跟着慢慢拉长
      glow.visible = trail.visible = out > 0;
      trail.scale.x = Math.min(r * data.scale * 13, Math.max(1, out * 0.8));
    });
    if (k < 1) return true;
    stars.events.remove(ship);  // 模型和贴图留着，下次再用
    windows.material.dispose();
    if (gate) material.dispose();
    dropSky(...flames.flatMap((f) => [f.trail, f.glow]));
    return false;
  });
}

// 和运动方向垂直、大致朝上的方向
function skyUp(ahead) {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(Graph.camera().quaternion);
  return up.addScaledVector(ahead, -up.dot(ahead)).normalize();
}

function cometEgg() {
  const side = Math.random() < 0.5 ? 1 : -1;
  const from = skyPoint(-1.1 * side, 0.75), to = skyPoint(0.75 * side, -0.05 + Math.random() * 0.3);
  const dust = skySprite(TAIL_TEXTURE, "#ffe3b8", 340, 120);
  const ion = skySprite(TAIL_TEXTURE, "#8fc4ff", 440, 38);
  dust.center.set(1, 0.5);
  ion.center.set(1, 0.5);
  const head = skySprite(GLOW_TEXTURE, "#e9f3ff", 20);
  const life = 26;
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const k = Math.min(1, t / life);
    const o = fadeInOut(k, 0.2);
    for (const p of [dust, ion, head]) p.position.lerpVectors(from, to, k);
    const angle = screenAngle(head.position, to.clone().sub(from));
    ion.material.rotation = angle;
    dust.material.rotation = angle + 0.07 * side;  // 两条尾巴微微分开，和真的彗星一样
    dust.material.opacity = 0.32 * o;
    ion.material.opacity = 0.5 * o;
    head.material.opacity = 0.9 * o;
    if (k < 1) return true;
    dropSky(dust, ion, head);
    return false;
  });
}

function supernovaEgg() {
  const at = skyPoint((Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.45), 0.15 + Math.random() * 0.6);
  const core = skySprite(GLOW_TEXTURE, "#fff2dc", 10);
  const rays = skySprite(SPARKLE_TEXTURE, "#ffe2bd", 90);
  // 一圈冲击波，里面裹着两团颜色不同的残骸
  const shells = [
    [SHOCK_TEXTURE, "#ff9d7a", 1, 0.22], [PUFF_TEXTURES[0], "#ff8f6b", 1.15, 0.5], [PUFF_TEXTURES[1], "#7fa8ff", 0.85, 0.6],
  ].map(([map, color, k, o]) => ({ sprite: skySprite(map, color, 1), k, o }));
  const life = 16;
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    // 先慢慢变亮，2 秒时亮到顶，然后暗下去，留下越来越大的残骸
    const flash = t < 2 ? (t / 2) ** 4 : Math.exp(-(t - 2) / 1.6);
    for (const p of [core, rays]) p.position.copy(at);
    core.scale.setScalar(8 + 34 * flash);
    core.material.opacity = Math.min(1, 0.25 + flash) * fadeInOut(t / life, 0.08);
    rays.scale.setScalar(30 + 110 * flash);
    rays.material.opacity = 0.8 * flash;
    const s = Math.max(0, (t - 2) / (life - 2));
    for (const { sprite, k, o } of shells) {
      sprite.position.copy(at);
      sprite.scale.setScalar(1 + 150 * k * s ** 0.5);
      sprite.material.opacity = t < 2 ? 0 : o * (1 - s) ** 1.5;
    }
    if (t < life) return true;
    dropSky(core, rays, ...shells.map((x) => x.sprite));
    return false;
  });
}

// 星鲸：半透明的身体贴在一张会起伏的网格上，身上缀着星点；尾巴摆得比头大
const WHALE_PATH = "M236 128 C232 104 200 88 160 88 C120 88 84 102 56 118 C46 112 34 96 14 92 C18 108 26 118 36 125 C26 132 18 142 14 158 C34 154 46 140 57 134 C84 146 108 152 128 153 C120 168 108 180 94 188 C118 188 142 174 154 154 C196 156 232 148 236 128 Z";

const whaleTexture = () => canvasTexture(256, (ctx) => {
  const body = new Path2D(WHALE_PATH);
  const g = ctx.createLinearGradient(0, 86, 0, 190);
  g.addColorStop(0, "rgba(150,200,255,0.75)");
  g.addColorStop(0.45, "rgba(80,120,210,0.3)");
  g.addColorStop(1, "rgba(120,170,255,0.5)");
  ctx.shadowColor = "rgba(130,180,255,0.9)";
  ctx.shadowBlur = 12;
  ctx.fillStyle = g;
  ctx.fill(body);
  ctx.strokeStyle = "rgba(200,225,255,0.8)";
  ctx.lineWidth = 1.5;
  ctx.stroke(body);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(190,215,255,0.35)";  // 腹部的褶纹
  for (let i = 0; i < 4; i++) ctx.stroke(new Path2D(`M222 ${137 + i * 3} Q180 ${146 + i * 3} 140 ${143 + i * 2}`));
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(206, 124, 2.4, 0, 7);  // 眼睛
  ctx.fill();
});

function whaleEgg() {
  const side = Math.random() < 0.5 ? 1 : -1;
  const y = 0.1 + Math.random() * 0.45;
  const from = skyPoint(-0.95 * side, y - 0.12), to = skyPoint(0.8 * side, y + 0.12);
  const size = 230;
  const wave = (x, t) => Math.sin(t * 1.1 + x * 3.2) * 13 * (0.12 + (0.5 - x) ** 2);  // x：-0.5 尾 ~ 0.5 头

  const map = whaleTexture();
  const body = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size, 28, 1),
    new THREE.MeshBasicMaterial(additive({ map, opacity: 0, fog: false, side: THREE.DoubleSide })),
  );
  // 在身体轮廓里随机撒星点
  const probe = document.createElement("canvas").getContext("2d");
  const outline = new Path2D(WHALE_PATH);
  const spots = [];
  while (spots.length < 90) {
    const x = Math.random() * 256, py = Math.random() * 256;
    if (probe.isPointInPath(outline, x, py)) spots.push([x / 256 - 0.5, 0.5 - py / 256]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(spots.length * 3), 3));
  const dots = new THREE.Points(geometry, new THREE.PointsMaterial(additive({
    size: 5, map: GLOW_TEXTURE, color: "#dcebff", opacity: 0, fog: false,
  })));
  const rest = body.geometry.attributes.position.clone();
  for (const o of [body, dots]) {
    o.renderOrder = -5;
    o.raycast = noRaycast;
    o.frustumCulled = false;
    stars.events.add(o);
  }

  // 身体的朝向：x 轴沿着游动方向，y 轴朝上，正对出现那一刻的镜头
  const ahead = to.clone().sub(from).normalize();
  const up = skyUp(ahead);
  const basis = new THREE.Matrix4().makeBasis(ahead, up, new THREE.Vector3().crossVectors(ahead, up));
  const life = 40;
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const k = Math.min(1, t / life);
    for (const o of [body, dots]) {
      o.position.lerpVectors(from, to, k).addScaledVector(up, Math.sin(t * 0.4) * 10);
      o.quaternion.setFromRotationMatrix(basis);
    }
    const pos = body.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, rest.getY(i) + wave(rest.getX(i) / size, t) * 4);
    spots.forEach(([x, sy], i) => geometry.attributes.position.setXYZ(i, x * size, sy * size + wave(x, t) * 4, 0));
    pos.needsUpdate = geometry.attributes.position.needsUpdate = true;
    const o = fadeInOut(k, 0.18);
    body.material.opacity = 0.13 * o;
    dots.material.opacity = (0.55 + 0.15 * Math.sin(t * 1.7)) * o;
    if (k < 1) return true;
    dropSky(body, dots);
    map.dispose();
    return false;
  });
}

// 虫洞：空间拧开一个旋涡，飞船从里面钻出来，然后合上
function wormholeEgg() {
  const side = Math.random() < 0.5 ? 1 : -1;
  const y = 0.1 + Math.random() * 0.5;
  const from = skyPoint(-0.5 * side, y, SKY_DIST * 1.35);
  const to = skyPoint(1.45 * side, y - 0.35 + Math.random() * 0.3, SKY_DIST * 0.62);  // 斜着朝镜头这边飞
  const ahead = to.clone().sub(from).normalize();
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { time: { value: 0 }, open: { value: 0 } },
    vertexShader: "varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      varying vec2 p;
      uniform float time, open;
      void main() {
        float r = length(p);
        if (r > 1.0) discard;
        float a = atan(p.y, p.x);
        float turn = log(r + 0.03) * 3.2 + time * 0.9;             // 越靠里拧得越紧
        float arms = 0.5 + 0.5 * sin(a * 3.0 + turn * 2.0);
        float fine = 0.5 + 0.5 * sin(a * 7.0 - turn * 3.1 + 1.7);
        float rim = exp(-pow((r - 0.5) / 0.07, 2.0));              // 洞口亮边
        float veil = smoothstep(1.0, 0.5, r) * smoothstep(0.36, 0.56, r);  // 洞口外面被卷进来的光
        float deep = smoothstep(0.5, 0.1, r);                      // 洞里面：越深越黑
        vec3 cool = vec3(0.30, 0.48, 1.0), warm = vec3(0.72, 0.42, 1.0);
        vec3 color = mix(cool, warm, arms) * (veil * (0.05 + 0.27 * arms * fine) + rim * (0.2 + 0.2 * fine));
        color += cool * (1.0 - deep) * step(r, 0.5) * 0.16 * arms;
        float alpha = clamp(max(max(color.r, color.b) * 1.2, step(r, 0.5) * 0.92), 0.0, 1.0);
        gl_FragColor = vec4(color / max(alpha, 0.001), alpha * open);
      }`,
  });
  const hole = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  hole.position.copy(from);
  hole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ahead);  // 洞口正对着飞船出来的方向
  hole.renderOrder = -6;
  hole.raycast = noRaycast;
  stars.events.add(hole);
  const life = 15, size = 215;
  let t = 0, sent = false;
  skyEvents.push((dt) => {
    t += dt;
    const grow = Math.min(1, t / 2.2), shut = Math.min(1, Math.max(0, (life - t) / 1.8));
    const open = easeOutBack(grow) * shut ** 2;
    material.uniforms.time.value = t;
    material.uniforms.open.value = Math.min(1, grow * 2) * shut;
    hole.scale.setScalar(Math.max(0.01, size * open));
    if (!sent && t > 2.4) {
      sent = true;
      flyShip(from, to, 21, true);
    }
    if (t < life) return true;
    dropSky(hole);
    return false;
  });
}

// 星座：几颗远星依次亮起，连成图案，停一会儿再散掉。坐标大致照真实星座画，单位是图案的一半宽
const CONSTELLATIONS = [
  { stars: [[-1, 0.42], [-0.62, 0.5], [-0.34, 0.3], [0, 0.12], [0.1, -0.3], [0.72, -0.36], [0.82, 0.1]],            // 北斗七星
    lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] },
  { stars: [[-0.45, 0.85], [0.4, 0.75], [-0.14, 0.05], [0, 0], [0.14, -0.05], [-0.36, -0.8], [0.48, -0.75], [0.02, 1.08]],  // 猎户座
    lines: [[7, 0], [7, 1], [0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [5, 6]] },
  { stars: [[-0.95, 0.3], [-0.45, -0.28], [0, 0.18], [0.45, -0.32], [0.95, 0.25]],                                  // 仙后座
    lines: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  { stars: [[0, 1], [0.03, 0.42], [0.08, -0.25], [0.14, -1], [-0.55, 0.2], [-1, -0.15], [0.52, 0.56], [0.92, 0.85]],  // 天鹅座
    lines: [[0, 1], [1, 2], [2, 3], [1, 4], [4, 5], [1, 6], [6, 7]] },
];

function constellationEgg() {
  const shape = CONSTELLATIONS[Math.floor(Math.random() * CONSTELLATIONS.length)];
  const center = skyPoint((Math.random() < 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.2), 0.3 + Math.random() * 0.25);
  const cam = Graph.camera().quaternion.clone();
  const tilt = (Math.random() - 0.5) * 0.7, size = 135;
  const points = shape.stars.map(([x, y]) => new THREE.Vector3(x, y, 0).multiplyScalar(size)
    .applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt).applyQuaternion(cam).add(center));
  const dots = points.map((p) => {
    const dot = skySprite(GLOW_TEXTURE, "#dbe8ff", 9 + Math.random() * 6);
    dot.position.copy(p);
    return dot;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(shape.lines.length * 6), 3));
  const web = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial(additive({ color: "#8fb2ff", opacity: 0, fog: false })));
  web.renderOrder = -5;
  web.raycast = noRaycast;
  web.frustumCulled = false;
  stars.events.add(web);
  const each = 0.7, drawn = 1.2 + shape.lines.length * each, life = drawn + 9;
  const at = new Map();  // 每颗星什么时候亮：连线碰到它的那一刻
  shape.lines.forEach(([a, b], i) => {
    if (!at.has(a)) at.set(a, 0.4 + i * each);
    if (!at.has(b)) at.set(b, 1.2 + (i + 1) * each);
  });
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const out = Math.min(1, (life - t) / 2.5);
    dots.forEach((dot, i) => {
      const since = t - at.get(i);
      const flash = since > 0 ? Math.exp(-since * 2.2) : 0;  // 刚连上时闪一下
      dot.material.opacity = Math.max(0, Math.min(1, since * 2)) * (0.6 + 0.12 * Math.sin(t * 2 + i * 1.7) + 0.28 * flash) * out;
    });
    shape.lines.forEach(([a, b], i) => {
      const k = Math.min(1, Math.max(0, (t - 1.2 - i * each) / each));
      const end = points[a].clone().lerp(points[b], k * k * (3 - 2 * k));
      geometry.attributes.position.setXYZ(i * 2, ...points[a]);
      geometry.attributes.position.setXYZ(i * 2 + 1, ...end);
    });
    geometry.attributes.position.needsUpdate = true;
    web.material.opacity = 0.42 * out;
    if (t < life) return true;
    dropSky(web, ...dots);
    return false;
  });
}

// 宇航员：几个圆滚滚的零件拼起来。星图里没有灯光，用 matcap（画好明暗的小球贴图）做出立体感
const matcap = (light, mid, dark) => canvasTexture(128, (ctx, s) => {
  ctx.fillStyle = dark;
  ctx.fillRect(0, 0, s, s);
  const g = ctx.createRadialGradient(s * 0.36, s * 0.3, 0, s * 0.5, s * 0.5, s * 0.56);
  g.addColorStop(0, light);
  g.addColorStop(0.5, mid);
  g.addColorStop(1, dark);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
});

function makeAstronaut() {
  const paint = (...colors) => new THREE.MeshMatcapMaterial({ matcap: matcap(...colors), fog: false });
  const suit = paint("#9aa5b8", "#5d6880", "#141a28"), pack = paint("#66718a", "#39435a", "#0e131f");
  const visor = paint("#e8c078", "#8a5222", "#22101a"), stripe = paint("#d97f58", "#97402f", "#2e121a");
  const body = new THREE.Group();
  const add = (parent, geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.raycast = noRaycast;
    parent.add(mesh);
    return mesh;
  };
  const limb = (x, y, z, r, len, band) => {  // 从关节往下长的一段，转动关节就能弯
    const joint = new THREE.Group();
    joint.position.set(x, y, z);
    add(joint, new THREE.CapsuleGeometry(r, len, 6, 12), suit, 0, -len / 2, 0);
    if (band) add(joint, new THREE.CylinderGeometry(r * 1.06, r * 1.06, 0.12, 14), stripe, 0, -len * 0.45, 0);
    return joint;
  };
  add(body, new THREE.CapsuleGeometry(0.62, 0.62, 8, 18), suit, 0, 0, 0).scale.z = 0.8;
  add(body, new THREE.BoxGeometry(1.05, 1.35, 0.5), pack, 0, 0.12, -0.62);
  add(body, new THREE.BoxGeometry(0.5, 0.3, 0.12), pack, 0, 0.12, 0.5);
  add(body, new THREE.SphereGeometry(0.6, 24, 18), suit, 0, 1.22, 0);
  add(body, new THREE.SphereGeometry(0.5, 24, 18), visor, 0, 1.22, 0.2).scale.set(0.98, 0.8, 0.9);
  const joints = {};
  for (const [name, x] of [["L", -1], ["R", 1]]) {
    const arm = (joints["arm" + name] = limb(0.66 * x, 0.42, 0, 0.21, 0.5, true));
    const fore = (joints["fore" + name] = limb(0, -0.6, 0, 0.19, 0.42));
    add(fore, new THREE.SphereGeometry(0.22, 14, 10), pack, 0, -0.6, 0);
    arm.add(fore);
    const leg = (joints["leg" + name] = limb(0.3 * x, -0.72, 0, 0.27, 0.55, true));
    const shin = (joints["shin" + name] = limb(0, -0.68, 0, 0.25, 0.5));
    add(shin, new THREE.SphereGeometry(0.3, 14, 10), pack, 0, -0.72, 0.08).scale.set(0.9, 0.65, 1.25);
    leg.add(shin);
    body.add(arm, leg);
  }
  return { body, joints };
}
let astronaut = null;  // 第一次用到时才做，之后重复用

function astronautEgg() {
  astronaut ||= makeAstronaut();
  const { body, joints } = astronaut;
  if (body.parent) return;  // 已经有一个在飘
  const side = Math.random() < 0.5 ? 1 : -1;
  const y = Math.random() * 0.6;
  const from = skyPoint(-1.12 * side, y), to = skyPoint(1.12 * side, y + (Math.random() - 0.5) * 0.5);
  const facing = Graph.camera().quaternion.clone();  // 脸大致朝着出现时的镜头
  const lamp = skySprite(GLOW_TEXTURE, "#9fd0ff", 9);
  body.scale.setScalar(16);
  stars.events.add(body);
  const spin = new THREE.Quaternion(), pose = new THREE.Euler();
  const life = 46;
  let t = 0;
  skyEvents.push((dt) => {
    t += dt;
    const k = Math.min(1, t / life);
    body.position.lerpVectors(from, to, k);
    // 慢慢翻跟头，同时左右转一点，露出背包
    pose.set(0.25 * Math.sin(t * 0.31), 0.7 * Math.sin(t * 0.23 + 1), -side * t * 0.2);
    body.quaternion.copy(facing).multiply(spin.setFromEuler(pose));
    // 每 11 秒挥一次手，其余时间手脚自然飘着
    const wave = Math.min(1, Math.max(0, Math.sin((t - 4) * Math.PI * 2 / 11) * 2.5));
    const drift = Math.sin(t * 0.8);
    joints.armR.rotation.set(-0.2, 0, 0.7 + 0.1 * drift + wave * 1.5);
    joints.foreR.rotation.set(-0.3 * (1 - wave), 0, wave * (0.55 + 0.5 * Math.sin(t * 7)));
    joints.armL.rotation.set(-0.35, 0, -0.75 + 0.12 * drift);
    joints.foreL.rotation.set(-0.7, 0, 0);
    joints.legL.rotation.set(-0.5 + 0.1 * drift, 0, -0.18);
    joints.legR.rotation.set(-0.15 - 0.1 * drift, 0, 0.18);
    joints.shinL.rotation.x = 0.85;
    joints.shinR.rotation.x = 0.5;
    lamp.position.set(0.42, 1.68, 0.3).multiplyScalar(16).applyQuaternion(body.quaternion).add(body.position);
    lamp.material.opacity = t % 2 < 0.2 ? 0.8 : 0.15;  // 头盔灯
    if (k < 1) return true;
    stars.events.remove(body);
    dropSky(lamp);
    return false;
  });
}

const EGGS = {
  ship: shipEgg, comet: cometEgg, supernova: supernovaEgg, whale: whaleEgg,
  wormhole: wormholeEgg, constellation: constellationEgg, astronaut: astronautEgg,
};

function updateSkyEvents(dt) {
  const cam = Graph.camera().position;
  stars.events.position.copy(cam);
  // 镜头拉远时整组等比放大：看起来一样大，但始终在所有星球后面
  stars.events.scale.setScalar(Math.max(1, cam.length() / 500));
  stars.events.visible = stars.deep.visible = !state.lowFx;
  if (state.lowFx) return;  // 低特效：停在原处，也不再出现新的
  for (let i = skyEvents.length - 1; i >= 0; i--) {
    if (!skyEvents[i](dt)) skyEvents.splice(i, 1);
  }
  if (CALM || !drift.ready) return;  // 入场和庆祝时不抢戏
  skyTimer.meteor -= dt;
  if (skyTimer.meteor < 0) {
    meteor();
    skyTimer.meteor = between(METEOR_EVERY);
  }
  if (skyEvents.length) return;  // 等上一个播完再计时，不会两个彩蛋同时出现
  skyTimer.egg -= dt;
  if (skyTimer.egg < 0) {
    // 像从袋子里摸球：全部摸完一遍才放回去，不会老是同一种
    if (!skyTimer.bag.length) {
      skyTimer.bag = Object.keys(EGGS).sort(() => Math.random() - 0.5);
      if (skyTimer.bag.at(-1) === skyTimer.last) skyTimer.bag.reverse();
    }
    skyTimer.last = skyTimer.bag.pop();
    EGGS[skyTimer.last]();
    skyTimer.egg = EGG_DEMO ? 3 : between(EGG_EVERY);
  }
}

// ---------------------------------------------------------------- 入场动画
// 打开页面时网络从中心逐层长出来：我 → 类型分支 → 经历 → 技能/机构。
// 每层小球弹出放大，连线随之接通，同时一道信号从上一层传过来。

const INTRO_STEP = 420;  // 每一层间隔的毫秒数
const depthOf = (n) => ({ me: 0, kind: 1, entry: 2 }[n.type] ?? 3);
const easeOutBack = (x) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2;

function playIntro(nodes) {
  const start = performance.now();
  const levels = [[], [], [], []];
  nodes.forEach((n) => levels[depthOf(n)].push(n));
  levels.forEach((level, d) => {
    level.forEach((n, i) => { n.__appearAt = start + d * INTRO_STEP + Math.min(i * 45, 400); });
    setTimeout(() => {
      level.forEach((n) => { n.__revealed = true; });
      applyVisibility();
      if (d > 0 && !state.lowFx) {
        level.forEach((n) => n.links
          .filter((l) => l.target === n && linkShown(l))
          .forEach((l) => Graph.emitParticle(l)));
      }
    }, d * INTRO_STEP);
  });
}

// ---------------------------------------------------------------- 升级庆祝
// 浏览器里记着每个节点上次看到时的等级，以及每套等级“点亮”到了第几级。
// 这次打开发现升级了，就飞过去放庆祝动画；某一级第一次被点亮，额外提示“首次点亮”。
// 第一次打开星图只记录、不庆祝；新加的经历如果一上来就到了 Lv3 以上，也算升级。
// 键名带版本号：等级规则改过（大类从 5 级改成 8 级），旧记录不能拿来比较。

const LEVELS_KEY = "imap.graph.levels.v2";
const LIT_KEY = "imap.graph.lit.v2";
const effects = [];  // 正在播放的一次性特效，每个是 (dt) => 是否还要继续

function readAndSave(key, value) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify(value));
    return saved;
  } catch {
    return null;
  }
}

// 已经有大类走上的进化路线
const FORK_LEVEL = 3;
const foundPaths = () => [...new Set(graphData.nodes.filter((n) => n.type === "kind" && n.path).map((n) => n.path))];
const pathInfo = (key) => (levelTables.paths ?? []).find((p) => p.key === key);

function findCelebrations(nodes) {
  const tracked = nodes.filter((n) => n.type === "entry" || n.type === "kind");
  const savedLevels = readAndSave(LEVELS_KEY, Object.fromEntries(tracked.map((n) => [n.id, n.growth])));
  const lit = { kind: maxLevel("kind"), entry: maxLevel("entry"), paths: foundPaths() };
  const savedLit = readAndSave(LIT_KEY, lit);
  if (!savedLevels || !savedLit) return { ups: [], newlyLit: [], newPaths: [] };

  tracked.forEach((n) => { n.__from = savedLevels[n.id] ?? Math.min(n.growth, 2); });  // 上次看到时的等级
  const ups = tracked
    .filter((n) => n.growth > n.__from)
    .sort((a, b) => (b.type === "kind") - (a.type === "kind") || b.growth - a.growth)  // 大类优先
    .slice(0, 3);  // 一次最多庆祝 3 个，免得太长
  const newlyLit = ["kind", "entry"]
    .filter((type) => lit[type] > (savedLit[type] ?? 0))
    .map((type) => ({ type, level: lit[type], name: levelTables[type][lit[type] - 1].name }));
  // 新发现的路线（旧记录里没有 paths，说明是刚加进化分支后第一次打开，现有的路线都算新发现）
  const newPaths = lit.paths.filter((p) => !(savedLit.paths ?? []).includes(p));
  return { ups, newlyLit, newPaths };
}

// 大类刚升过 Lv3、走上了进化路线
const isFork = (node) => node.type === "kind" && node.path && node.__from < FORK_LEVEL;

function forkToast(node) {
  const p = pathInfo(node.path);
  return node.path === "blackhole"
    ? `<b>✦ 稀有进化！</b>「${esc(node.label)}」坠入了 <b>${p.icon} ${esc(p.name)}</b>`
    : `<b>✦ 进化分支</b>「${esc(node.label)}」踏上了 <b>${p.icon} ${esc(p.name)}</b>`;
}

function burst(node) {
  const scene = Graph.scene();
  const center = new THREE.Vector3(node.x, node.y, node.z);
  const color = tone(node.color);

  // 冲击波：一圈光环迅速扩散并淡出
  const wave = new THREE.Sprite(new THREE.SpriteMaterial({
    map: SHOCK_TEXTURE, color: 0xffe2a0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  wave.position.copy(center);

  // 粒子迸发：向四面八方飞散，逐渐减速、淡出
  const count = 70;
  const positions = new Float32Array(count * 3);
  const velocities = Array.from({ length: count }, () =>
    new THREE.Vector3().randomDirection().multiplyScalar(18 + Math.random() * 30));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const sparks = new THREE.Points(geometry, new THREE.PointsMaterial({
    size: 2.4, map: GLOW_TEXTURE, color: color.clone().lerp(new THREE.Color(1, 0.9, 0.6), 0.5),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sparks.position.copy(center);

  scene.add(wave, sparks);
  if (node.__parts) node.__parts.pulse = 1.8;

  let t = 0;
  effects.push((dt) => {
    t += dt;
    const k = Math.min(1, t / 1.5);
    wave.scale.setScalar(4 + (1 - (1 - k) ** 3) * node.size * 10);
    wave.material.opacity = 1 - k;
    velocities.forEach((v, i) => {
      positions[i * 3] += v.x * dt;
      positions[i * 3 + 1] += v.y * dt;
      positions[i * 3 + 2] += v.z * dt;
      v.multiplyScalar(1 - dt * 1.8);
    });
    geometry.attributes.position.needsUpdate = true;
    sparks.material.opacity = 1 - k * k;
    if (k < 1) return true;
    scene.remove(wave, sparks);
    geometry.dispose();
    return false;
  });
}

let toastTimer = null;
function showToast(html) {
  const toast = document.getElementById("toast");
  toast.innerHTML = html;
  toast.hidden = false;
  toast.classList.remove("show");
  void toast.offsetWidth;  // 重新触发 CSS 动画
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3400);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function celebrate({ ups, newlyLit, newPaths }) {
  state.celebrating = true;
  stopRotate();
  for (const node of ups) {
    setHighlight(node);
    focusNode(node);
    await sleep(1300);
    burst(node);
    if (isFork(node)) {
      showToast(forkToast(node));
      if (node.path === "blackhole") {  // 稀有路线：多炸一次，多停一会儿
        await sleep(700);
        burst(node);
      }
    } else {
      const who = node.type === "kind" ? `「${esc(node.label)}」大类` : `「${esc(node.label)}」`;
      showToast(`<b>✦ 升级</b>${who}升到 <b>Lv.${node.growth} · ${esc(node.growthName)}</b>`);
    }
    await sleep(2800);
  }
  // 新发现的路线：图鉴里对应的图标闪几下；上面已经播过分叉庆祝的，就不再弹提示
  const announced = new Set(ups.filter(isFork).map((n) => n.path));
  for (const key of newPaths) {
    document.getElementById("achv").classList.remove("collapsed");
    document.querySelector(`.path-chip[data-path="${key}"]`)?.classList.add("flash");
    if (announced.has(key)) continue;
    const p = pathInfo(key);
    const kinds = graphData.nodes.filter((n) => n.type === "kind" && n.path === key).map((n) => `「${esc(n.label)}」`);
    showToast(`<b>✦ 发现新路线</b>${p.icon} <b>${esc(p.name)}</b>：${kinds.join("")}`);
    await sleep(2800);
  }
  // 首次点亮：点亮面板里对应的那一行闪几下
  for (const { type, level, name } of newlyLit) {
    document.getElementById("achv").classList.remove("collapsed");
    document.querySelector(`.achv-row[data-type="${type}"][data-level="${level}"]`)?.classList.add("flash");
    showToast(`<b>✦ 首次点亮</b>${type === "kind" ? "大类" : "经历"}等级 <b>Lv.${level} · ${esc(name)}</b>`);
    await sleep(2800);
  }
  state.celebrating = false;
  restoreHighlight();
  if (!state.selected) fitView();
}

// ---------------------------------------------------------------- 点亮进度
// 某个等级只要有节点达到过（当前等级 ≥ 它）就算“点亮”，像收集图鉴。点击已点亮的等级：
// 只有一个节点就直接飞过去；多个就一起点亮、镜头框住它们，再点一次就在它们之间依次切换。

let levelTables = { entry: [], kind: [], paths: [] };
let evolutionInfo = null;  // 黑洞保底进度：{ blackHoleFound, blackHoleChance, pityLeft }
const ACHV_GROUPS = [
  { type: "kind", title: "大类", badge: "◆" },
  { type: "entry", title: "经历", badge: "●" },
];
let levelCycle = { key: null, index: -1 };

function nodesAtLeast(type, level) {
  return graphData.nodes
    .filter((n) => n.type === type && isVisible(n) && n.growth >= level)
    .sort((a, b) => b.growth - a.growth);
}

function maxLevel(type) {
  return Math.max(0, ...graphData.nodes.filter((n) => n.type === type && isVisible(n)).map((n) => n.growth));
}

// 离升级最近：大类看还差几点成长值；经历看等级最高、还缺的东西最少
function closestToUpgrade() {
  if (VISITOR) return [];  // 访客数据里没有升级提示（nextSteps 被清空了）
  const kind = graphData.nodes
    .filter((n) => n.type === "kind" && isVisible(n) && n.need > 0)
    .sort((a, b) => a.need - b.need)[0];
  const entry = graphData.nodes
    .filter((n) => n.type === "entry" && isVisible(n) && n.nextSteps.length)
    .sort((a, b) => b.growth - a.growth || a.nextSteps.length - b.nextSteps.length)[0];
  return [kind, entry].filter(Boolean);
}

// 黑洞保底提示：还没出过黑洞时显示下次分叉的概率和还差几次必出；出过就不显示
function blackHolePityText() {
  if (!evolutionInfo || evolutionInfo.blackHoleFound) return "";
  if (evolutionInfo.pityLeft <= 1) return "黑洞保底：下次分叉必出黑洞！";
  return `黑洞保底：下次分叉 ${Math.round(evolutionInfo.blackHoleChance * 100)}%，最晚再分叉 ${evolutionInfo.pityLeft} 次必出`;
}

function renderAchievements() {
  const body = document.getElementById("achv-body");
  let lit = 0;
  let total = 0;
  let html = "";
  for (const g of ACHV_GROUPS) {
    const table = levelTables[g.type];
    const top = maxLevel(g.type);
    lit += top;
    total += table.length;
    html += `<div class="achv-group"><div class="achv-title"><b>${g.title}</b>
      <span class="badges">${table.map((l) => `<span class="${l.level <= top ? "on" : "off"}">${g.badge}</span>`).join("")}</span>
      <span class="achv-count">已点亮 ${top} / ${table.length}</span></div>`;
    for (const l of [...table].reverse()) {
      const nodes = nodesAtLeast(g.type, l.level);
      const on = nodes.length > 0;
      const who = nodes.length === 1 ? esc(nodes[0].label) : on ? `×${nodes.length}` : "未点亮";
      html += `<button type="button" class="achv-row ${on ? "lit" : "unlit"}" data-type="${g.type}" data-level="${l.level}" ${on ? "" : "disabled"}>
        <span class="lvn">Lv.${l.level}</span><span>${esc(l.name)}</span><span class="who">${who}</span>${on ? '<span class="go">›</span>' : ""}</button>`;
    }
    html += "</div>";
  }
  // 进化路线图鉴：发现了的显示图标和名字，点击飞到走这条路的大类；没发现的是问号
  const paths = levelTables.paths ?? [];
  if (paths.length) {
    const found = new Set(foundPaths());
    html += `<div class="achv-group"><div class="achv-title"><b>进化路线</b>
      <span class="achv-count">已发现 ${found.size} / ${paths.length}</span></div><div class="path-chips">`;
    const pity = blackHolePityText();
    html += paths.map((p) => (found.has(p.key)
      ? `<button type="button" class="path-chip" data-path="${p.key}" title="${esc(p.name)}：点击飞过去">${p.icon}<span>${esc(p.name)}</span></button>`
      : `<span class="path-chip unknown" title="${p.key === "blackhole" && pity ? pity : "还没有大类走上这条路"}">？</span>`)).join("");
    html += "</div>";
    if (pity) html += `<div class="path-pity">⚫ ${pity}</div>`;
    html += "</div>";
  }
  for (const n of closestToUpgrade()) {
    html += `<button type="button" class="achv-next" data-id="${esc(n.id)}">🎯 离升级最近：${esc(n.label)}（Lv.${n.growth} → ${n.growth + 1}）
      <small>${esc(n.nextSteps[0].split("（")[0])}</small></button>`;
  }
  body.innerHTML = html;
  document.getElementById("achv-sum").textContent = `已点亮 ${lit} / ${total}`;
  body.querySelectorAll(".achv-row.lit").forEach((row) =>
    row.addEventListener("click", () => jumpToLevel(row.dataset.type, Number(row.dataset.level))));
  body.querySelectorAll(".path-chip[data-path]").forEach((chip) =>
    chip.addEventListener("click", () => jumpToGroup(`path:${chip.dataset.path}`,
      graphData.nodes.filter((n) => n.type === "kind" && isVisible(n) && n.path === chip.dataset.path))));
  body.querySelectorAll(".achv-next").forEach((btn) =>
    btn.addEventListener("click", () => selectNode(nodeById.get(btn.dataset.id))));
  markCurrentRow(levelCycle.key);
}

function markCurrentRow(key) {
  document.querySelectorAll(".achv-row").forEach((row) =>
    row.classList.toggle("current", `${row.dataset.type}:${row.dataset.level}` === key));
}

function jumpToLevel(type, level) {
  jumpToGroup(`${type}:${level}`, nodesAtLeast(type, level));
}

// 一组节点：只有一个就直接飞过去；多个先一起框住，再点就在它们之间依次切换。key 用来认出“同一组”
function jumpToGroup(key, nodes) {
  if (!nodes.length) return;
  if (nodes.length === 1 || levelCycle.key === key) {
    // 只有一个，或者已经框住过这一组：逐个飞过去
    levelCycle.index = levelCycle.key === key ? (levelCycle.index + 1) % nodes.length : 0;
    levelCycle.key = key;
    selectNode(nodes[levelCycle.index]);
  } else {
    levelCycle = { key, index: -1 };
    showGroup(nodes);
  }
  markCurrentRow(key);
}

// 一组节点一起点亮（其余淡出），镜头框住它们
function showGroup(nodes) {
  state.selected = null;
  state.group = nodes;
  state.userMoved = true;
  panel.hidden = true;
  applyGroupHighlight(nodes);
  fitNodes(nodes);
}

function applyGroupHighlight(nodes) {
  highlightNodes.clear();
  highlightLinks.clear();
  nodes.forEach((n) => highlightNodes.add(n));
  state.hoverNode = null;
  for (const n of graphData.nodes) {
    if (!n.__parts) continue;
    n.__parts.targetFade = highlightNodes.has(n) ? 1 : 0.07;
    n.__parts.targetBoost = highlightNodes.has(n) ? 0.3 : 0;
  }
  refreshLinks();
}

// 鼠标移开、庆祝结束后，回到当前的高亮状态（一组节点 / 选中的节点 / 无）
function restoreHighlight() {
  if (state.group) applyGroupHighlight(state.group);
  else setHighlight(state.selected);
}

function fitNodes(nodes) {
  stopRotate();
  const points = nodes.map((n) => new THREE.Vector3(n.x, n.y, n.z));
  const center = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(points.length);
  const radius = Math.max(30, ...points.map((p, i) => center.distanceTo(p) + nodes[i].size * 3));
  const dist = (radius / Math.sin((Graph.camera().fov * Math.PI) / 360)) * 1.1;
  const dir = Graph.camera().position.clone().sub(Graph.controls().target).normalize();
  const pos = center.clone().addScaledVector(dir, dist);
  Graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: center.x, y: center.y, z: center.z }, 1100);
}

// ---------------------------------------------------------------- 记住开关
// “连线”“时间分层”“低特效”存在浏览器里，下次打开星图自动恢复。读写失败（比如隐私模式）就当没存过。

const PREFS_KEY = "imap.graph.prefs";

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      layered: state.layered, lowFx: state.lowFx, achvCollapsed: state.achvCollapsed,
      linkMode: state.linkMode, drawerCollapsed: state.drawerCollapsed,
    }));
  } catch {
    // 存不了就算了，不影响使用
  }
}

// ---------------------------------------------------------------- 逐帧动画
// 明暗渐变、悬停加亮、放电闪光、中心呼吸、拖动归位、景深雾都在这里更新。

let lastFrame = performance.now();

function animate(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const ease = 1 - Math.exp(-dt * 10);  // 大约 0.2 秒完成一次渐变
  const breath = Math.sin(now / 1000 * 1.3);

  for (const n of graphData.nodes) {
    const p = n.__parts;
    if (!p) continue;
    p.fade += (p.targetFade - p.fade) * ease;
    p.boost += (p.targetBoost - p.boost) * ease;
    p.pulse *= Math.exp(-dt * 2.5);
    const b = n.type === "me" ? 0.12 * breath : 0;
    // 入场：从无到有弹出放大，同时淡入
    const appear = n.__appearAt == null ? 1 : Math.min(1, Math.max(0, (now - n.__appearAt) / 650));
    p.group.scale.setScalar(Math.max(0.001, easeOutBack(appear)));
    const fade = p.fade * appear;

    p.shell.material.uniforms.opacity.value = p.baseOpacity * fade;
    p.shell.material.uniforms.intensity.value = 1 + p.boost + p.pulse * 0.8 + b;
    p.nucleus.material.opacity = 0.9 * fade;
    p.nucleus.scale.setScalar(1 + p.pulse * 0.5 + b);
    p.halo.visible = !state.lowFx;
    p.halo.material.opacity = p.baseHalo * fade * (1 + p.boost * 1.5 + p.pulse * 2.5 + b * 2);
    if (p.ring) p.ring.material.opacity = 0.55 * fade;
    for (const s of p.sats) {
      s.pivot.rotateY(dt * s.speed);
      s.moon.material.opacity = 0.95 * fade;
    }
    for (const belt of p.belts) belt.material.opacity = belt.userData.base * fade;
    p.coronas.forEach((c, i) => {
      c.material.rotation += dt * (i ? -0.1 : 0.06);
      const amp = c.userData.strong ? 0.45 : 0.2;
      c.material.opacity = c.userData.base * fade * (1 + amp * Math.sin(now / 1000 * 1.6 + i * 2));
    });
    for (const a of p.auras) {
      a.material.opacity = a.userData.base * fade * (a.userData.pulse ? 1 + 0.4 * Math.sin(now / 1000 * 1.1) : 1);
      if (a.userData.breathe) a.scale.setScalar(a.userData.size * (1 + 0.09 * Math.sin(now / 1000 * 1.1)));
      if (a.userData.spin) a.material.rotation += dt * a.userData.spin;
    }
    for (const update of p.updaters) update(dt, now / 1000, fade);
    for (const pr of p.prominences) {
      const w = 0.5 + 0.5 * Math.sin(now / 1000 * 0.7 + pr.phase);
      pr.arc.scale.set(1, 0.55 + 0.75 * w, 1);  // 光弧一会儿高高跃起，一会儿落回球面
      pr.arc.material.opacity = (0.3 + 0.45 * w) * fade;
    }
    if (p.galaxy) {
      p.galaxy.disc.rotation.y += dt * 0.12;
      p.galaxy.disc.material.opacity = 0.75 * fade;
    }
    if (p.sparkle) {
      // 尖峰函数：大部分时间接近 0，大约每 7 秒冒一次尖，像星星“叮”地闪一下
      const flash = Math.max(0, Math.sin(now / 1000 * 0.9 + p.sparkle.userData.phase)) ** 12;
      p.sparkle.material.opacity = (0.22 + 0.78 * flash) * fade;
      p.sparkle.material.rotation = flash * 0.4;  // 闪的时候顺手转一点点
      p.sparkle.scale.setScalar(p.sparkle.userData.size * (0.85 + 0.45 * flash));
    }
    if (p.crystal) {
      p.crystal.rotation.y += dt * 0.25;
      p.crystal.rotation.x += dt * 0.09;
      p.crystal.material.opacity = 0.42 * fade;
    }
    if (p.label) {
      const o = (fade < 0.5 ? fade * 0.6 : fade) * stepLabel(p.label, ease);
      if (Math.abs(o - p.labelOpacity) > 0.01) {
        p.label.element.style.opacity = o;
        p.labelOpacity = o;
      }
      p.label.visible = isVisible(n);
    }
  }

  if (now - labelsAt > LABEL_EVERY) {
    labelsAt = now;
    layoutLabels();
  }
  stepMotion(dt);
  stepDrift(dt);
  updateStars(dt, now / 1000);
  updateClouds(dt, now / 1000);
  updateSkyEvents(dt);
  for (let i = effects.length - 1; i >= 0; i--) {
    if (!effects[i](dt)) effects.splice(i, 1);
  }

  // 景深雾：随镜头远近调整，远处的节点自然变淡
  const fog = Graph.scene().fog;
  const d = Graph.camera().position.distanceTo(Graph.controls().target);
  fog.near = d * 0.75;
  fog.far = d * 2.3;

  requestAnimationFrame(animate);
}

// ---------------------------------------------------------------- 初始化

const Graph = ForceGraph3D({ controlType: "orbit", extraRenderers: [new CSS2DRenderer()] })(el)
  .backgroundColor("rgba(0,0,0,0)")
  .showNavInfo(false)
  .warmupTicks(120)  // 先在后台把网络大致展开，再开始绘制
  .cooldownTime(6000)
  .nodeThreeObject(makeNodeObject)
  .nodeLabel(tooltip)
  .linkColor(linkColor)
  .linkWidth((l) => (highlightLinks.has(l) ? 0.5 : 0))
  // 连线带一点弧度、朝向随机，更像神经纤维
  .linkCurvature((l) => ({ tree: 0.12, relation: 0.45, featured: 0.2 }[l.type] ?? 0.28))
  .linkCurveRotation((l) => l.rotation)
  // 平时没有流动光点（由“放电”偶尔点亮），悬停时相关连线上才有持续的信号
  .linkDirectionalParticles((l) => (!state.lowFx && highlightLinks.has(l) ? 3 : 0))
  .linkDirectionalParticleSpeed(0.022)
  .linkDirectionalParticleWidth(1.4)
  .linkDirectionalParticleColor((l) => `rgb(${linkRgb(l)})`)
  .onNodeHover((node) => {
    el.style.cursor = node ? "pointer" : "";
    if (node === state.hoverNode) return;
    if (node) {
      stopRotate();
      setHighlight(node);
    } else {
      restoreHighlight();  // 鼠标移开后，回到之前的高亮状态
      scheduleRotate();
    }
  })
  .onNodeDrag((node, delta) => {
    state.dragging = node;
    state.userMoved = true;
    forceGraph().d3AlphaTarget(0);  // 库刚把模拟加热，马上压回去，免得整张网跟着抖
    if (motion.node !== node) {
      startMotion(node, delta);
      endTether();
      startTether(node);
    }
  })
  .onNodeDragEnd((node) => {
    state.dragging = null;
    motion.moved.get(node)?.pos.set(node.x, node.y, node.z);  // 从真正放手的位置出发
    motion.node = null;  // 松手：stepMotion() 会把大家平滑送回原位
  })
  .onNodeClick(selectNode)
  .onBackgroundClick(clearSelection);

// 底层的力导向引擎对象：拖动和归位时要用它保持引擎运转
const forceGraph = () => Graph.scene().children.find((c) => typeof c.resetCountdown === "function");

// 辉光：阈值调高，只让小球的内核发光，连线和文字不会糊
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.85, 0.45, 0.2);
Graph.postProcessingComposer().addPass(bloom);

Graph.scene().fog = new THREE.Fog(BG_COLOR, 300, 900);
Graph.scene().add(stars.sky, stars.dust, stars.events);

// 力学参数：我固定在中心，类型分支离得远一些
Graph.d3Force("charge").strength(-50);
Graph.d3Force("link").distance((l) => (l.source.type === "me" ? 38 : l.type === "tree" ? 24 : 20));
// 代表作连到“我”的金线只用于显示：力度设为 0，不改变网络原来的形状
const defaultLinkStrength = Graph.d3Force("link").strength();
Graph.d3Force("link").strength((l) => (l.type === "featured" ? 0 : defaultLinkStrength(l)));

const controls = Graph.controls();
controls.autoRotate = true;
controls.autoRotateSpeed = 0.4;
controls.enableDamping = true;  // 松开鼠标后旋转有惯性，更顺滑
controls.addEventListener("start", () => { state.userMoved = true; stopRotate(); });
controls.addEventListener("end", scheduleRotate);

let graphData = { nodes: [], links: [] };
const nodeById = new Map();

fetch(VISITOR ? VISITOR.data : "/api/graph").then((r) => {
  if (!r.ok) throw new Error(`读取星图数据失败（${r.status}）`);
  return r.json();
}).then((data) => {
  data.nodes.forEach((n) => {
    n.neighbors = [];
    n.links = [];
    nodeById.set(n.id, n);
  });
  // 把连线两端从 id 换成节点对象，并记录邻居，悬停时用来点亮
  data.links.forEach((l) => {
    l.source = nodeById.get(l.source);
    l.target = nodeById.get(l.target);
    l.rotation = Math.random() * Math.PI * 2;
    l.source.neighbors.push(l.target);
    l.target.neighbors.push(l.source);
    l.source.links.push(l);
    l.target.links.push(l);
  });
  const me = nodeById.get("me");
  me.fx = me.fy = me.fz = 0;
  setupDrift(data.nodes);

  graphData = data;
  levelTables = data.levels;
  evolutionInfo = data.evolution ?? null;
  playIntro(data.nodes);
  Graph.graphData(data);
  applyVisibility();
  if (prefs.layered) {
    document.getElementById("layered").checked = true;
    setLayered(true, { moveCamera: false });  // 镜头角度在下面第一帧时一起处理
  }
  requestAnimationFrame(animate);

  // 图例只显示实际存在的类型、技能类别和关联
  const kindsPresent = new Set(data.nodes.filter((n) => n.type === "kind").map((n) => n.kind));
  document.querySelectorAll(".legend-item[data-kind]").forEach((btn) => {
    btn.hidden = !kindsPresent.has(btn.dataset.kind);
  });
  const catsPresent = new Set(data.nodes.filter((n) => n.type === "skill").map((n) => n.category));
  document.querySelectorAll(".legend-item[data-skillcat]").forEach((item) => {
    item.hidden = !catsPresent.has(item.dataset.skillcat);
  });
  document.getElementById("legend-core").hidden = !data.nodes.some((n) => n.star);
  document.getElementById("legend-relation").hidden = !data.links.some((l) => l.type === "relation");
  document.getElementById("empty").hidden = data.nodes.some((n) => n.type === "entry");

  // 第一帧：先从稍远处看，再配合入场动画缓缓推近；网络稳定后再平滑微调一次
  let firstTick = true;
  Graph.onEngineTick(() => {
    if (firstTick) {
      firstTick = false;
      if (state.layered) {
        // 星盘用俯视角度（fitView 只调远近）；位置和朝向要一起改，否则镜头会看偏
        Graph.camera().position.set(0, 0.6, 0.8);
        Graph.camera().lookAt(0, 0, 0);
        Graph.controls().target.set(0, 0, 0);
      }
      fitView(0);
      Graph.camera().position.multiplyScalar(1.6);
      fitView(2600);
    }
  });
  Graph.onEngineStop(() => {
    if (drift.ready) return;  // 只是低特效下引擎歇了，布局早就稳定了
    drift.ready = true;
    freezeLayout();
    if (!clouds.length) makeClouds();  // 布局稳定后才知道哪几类离得远，所以现在才抽
    if (!state.userMoved && !state.selected && !state.celebrating) fitView();
  });

  // 入场动画结束后，播放升级庆祝（访客看的是别人的星图，不庆祝）
  if (VISITOR) return;
  const celebrations = findCelebrations(data.nodes);
  if (celebrations.ups.length || celebrations.newlyLit.length || celebrations.newPaths.length) {
    setTimeout(() => celebrate(celebrations), INTRO_STEP * 4 + 900);
  }
}).catch((err) => {
  // 数据读不出来时说清楚，不要只剩一片星空
  console.error(err);
  const box = document.getElementById("empty");
  box.innerHTML = tr('<p class="empty-title">星图没能打开</p><p>数据没有读取成功，刷新页面再试一次。</p>',
    '<p class="empty-title">The star map could not load</p><p>Please refresh the page and try again.</p>');
  box.hidden = false;
});

// 图例：显示/隐藏某个类型
document.querySelectorAll(".legend-item[data-kind]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const kind = btn.dataset.kind;
    state.hiddenKinds.has(kind) ? state.hiddenKinds.delete(kind) : state.hiddenKinds.add(kind);
    btn.classList.toggle("off", state.hiddenKinds.has(kind));
    applyVisibility();
  });
});

// 搜索：回车飞到第一个匹配的节点
document.getElementById("search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = e.target.value.trim().toLowerCase();
  if (!q) return;
  const hit = graphData.nodes.find((n) => isVisible(n) && n.label.toLowerCase().includes(q))
    ?? graphData.nodes.find((n) => isVisible(n) && (n.skills ?? []).some((s) => s.toLowerCase().includes(q)));
  if (hit) selectNode(hit);
  else e.target.animate([{ borderColor: "#ff6b6f" }, { borderColor: "" }], 600);
});

document.getElementById("layered").addEventListener("change", (e) => {
  setLayered(e.target.checked);
  savePrefs();
});

function setLowFx(on) {
  state.lowFx = on;
  bloom.enabled = !on;
  refreshLinks();
}

document.getElementById("lowfx").addEventListener("change", (e) => {
  setLowFx(e.target.checked);
  savePrefs();
});

const prefs = loadPrefs();

// 点亮进度面板的折叠：记住上次的状态；没记过时，小屏幕默认收起
const achvPanel = document.getElementById("achv");
state.achvCollapsed = prefs.achvCollapsed ?? innerWidth < 720;
achvPanel.classList.toggle("collapsed", state.achvCollapsed);
document.getElementById("achv-toggle").addEventListener("click", () => {
  state.achvCollapsed = achvPanel.classList.toggle("collapsed");
  document.getElementById("achv-toggle").setAttribute("aria-expanded", String(!state.achvCollapsed));
  savePrefs();
});

// 访客第一次打开时，手机等触屏设备默认低特效（访客自己改过就按他的来）
if (prefs.lowFx ?? (VISITOR && matchMedia("(pointer: coarse)").matches)) {
  document.getElementById("lowfx").checked = true;
  setLowFx(true);
}
if (VISITOR?.embed) Graph.controls().enableZoom = false;

const linkModeSelect = document.getElementById("linkmode");
if (LINK_MODES.includes(prefs.linkMode)) state.linkMode = prefs.linkMode;
linkModeSelect.value = state.linkMode;
linkModeSelect.addEventListener("change", (e) => {
  state.linkMode = e.target.value;
  refreshLinks();
  savePrefs();
});

// 左栏抽屉：右边缘的把手点一下收起/展开；按住左右拖，松手时拖过一半就收起，否则弹回
const leftCol = document.querySelector(".left-col");
const grip = document.getElementById("drawer-grip");
let gripDrag = null;

function setDrawer(collapsed) {
  state.drawerCollapsed = collapsed;
  leftCol.classList.toggle("collapsed", collapsed);
  grip.setAttribute("aria-expanded", String(!collapsed));
  grip.title = collapsed ? tr("展开左栏（可拖动）", "Show sidebar") : tr("收起左栏（可拖动）", "Hide sidebar");
}

grip.addEventListener("pointerdown", (e) => {
  grip.setPointerCapture(e.pointerId);
  const width = leftCol.offsetWidth + 16;  // 收起时整列要移出屏幕的距离（含左边距）
  gripDrag = { x: e.clientX, width, from: state.drawerCollapsed ? -width : 0, offset: 0, moved: false };
  leftCol.style.transition = "none";  // 拖动时跟手，不要过渡
});
grip.addEventListener("pointermove", (e) => {
  if (!gripDrag) return;
  const dx = e.clientX - gripDrag.x;
  if (Math.abs(dx) > 4) gripDrag.moved = true;  // 动了几个像素以内算点击
  if (!gripDrag.moved) return;
  gripDrag.offset = Math.min(0, Math.max(-gripDrag.width, gripDrag.from + dx));
  leftCol.style.transform = `translateX(${gripDrag.offset}px)`;
});
function endGripDrag(cancelled) {
  if (!gripDrag) return;
  const { moved, offset, width } = gripDrag;
  gripDrag = null;
  // 去掉拖动时的内联样式，交给 .collapsed 类，过渡动画会从松手的位置滑到终点
  leftCol.style.transition = leftCol.style.transform = "";
  if (moved) setDrawer(offset < -width / 2);
  else if (!cancelled) setDrawer(!state.drawerCollapsed);
  savePrefs();
}
grip.addEventListener("pointerup", () => endGripDrag(false));
grip.addEventListener("pointercancel", () => endGripDrag(true));
grip.addEventListener("click", (e) => {
  if (e.detail === 0) {  // 键盘（回车、空格）触发的点击；鼠标点击已经在 pointerup 里处理了
    setDrawer(!state.drawerCollapsed);
    savePrefs();
  }
});
// 恢复上次的状态：打开页面时直接就位，不播滑动动画
leftCol.style.transition = "none";
setDrawer(prefs.drawerCollapsed ?? false);
leftCol.offsetWidth;  // 强制浏览器先应用上面的位置，再恢复过渡
leftCol.style.transition = "";

// 沉浸模式：只想欣赏星图时，隐藏所有面板，只留星图慢慢自转。H 切换，Esc 退出，角落的小眼睛也能退出
function setImmersive(on) {
  state.immersive = on;
  document.body.classList.toggle("immersive", on);
  if (on) {
    clearSelection();
    Graph.controls().autoRotate = true;  // 直接开始自转，不用等 6 秒
  }
}

document.getElementById("immersive").addEventListener("click", () => setImmersive(true));
document.getElementById("immersive-exit").addEventListener("click", () => setImmersive(false));
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  // 在搜索框里打字时不响应
  if (e.target instanceof Element && e.target.closest("input, select, textarea, [contenteditable]")) return;
  if (e.key === "h" || e.key === "H") setImmersive(!state.immersive);
  else if (e.key === "Escape" && state.immersive) setImmersive(false);
});

document.getElementById("reset").addEventListener("click", () => {
  clearSelection();
  fitView();
});

addEventListener("resize", () => {
  Graph.width(innerWidth).height(innerHeight);
  bloom.setSize(innerWidth, innerHeight);
});
