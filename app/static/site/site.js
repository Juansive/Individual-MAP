// 个人网站的脚本（会原样复制到生成的网站里 assets/site.js）。
// 内容已经在 HTML 里了，这里只加效果：开场流星和名字星点、下滑转场、年轮星图、一步一屏、经历展开、大图浏览、回到起点。
// 数据来自页面里的 <script id="page-data">（sitegen.page_data() 生成，只含公开内容）。
// 设计稿：docs/mockup/site-v2.html。不引用任何外部文件。
(() => {
"use strict";

// ══════════════ 数据 ══════════════
const D = JSON.parse(document.getElementById("page-data").textContent);
const ENTRIES = D.entries;                       // 已按类型分组、组内时间倒序排好，编号全站连续
const KINDS = Object.fromEntries(D.kinds.map(k => [k.key, k]));
const presentKinds = D.kinds.map(k => k.key);
const BUILD_YEAR = D.year;                       // 生成网站的那一年
// 首屏的大字：英文名（没填就是中文名；都没填就是 PORTFOLIO）
const NAME_EN = (D.profile.nameEn || document.getElementById("name").textContent).trim().toUpperCase();

// ══════════════ 小工具 ══════════════
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutExpo = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOut = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeIn = t => t * t * t;
// "2024-09" → 2024.67；没填时间的当作今年
const ymVal = s => { const [y, m] = (s || "").split("-").map(Number); return y ? y + ((m || 1) - 1) / 12 : BUILD_YEAR; };
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace', CN = 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const DISPLAY = '"Site Display", "Bahnschrift Condensed", Impact, sans-serif';
// 动画模式：full 完整（慢慢过渡、有流星）/ quick 简洁（翻页很快、没有开场和流星）。
// 访客点过左上角的 MOTION 就按他选的（记在浏览器里）；没点过时，系统开了“减少动画”的用简洁，其他人用完整
const MOTION_KEY = "imap.site.motion";
function savedMotion() { try { return localStorage.getItem(MOTION_KEY); } catch (err) { return null; } }
let quick = (savedMotion() || (matchMedia("(prefers-reduced-motion: reduce)").matches ? "quick" : "full")) === "quick";
document.documentElement.classList.toggle("quick", quick);
const ACCENT = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#f2c35b";
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// 邮箱在 HTML 里是拆开的，这里拼回 mailto 链接（不让爬虫直接从源码里抓到完整地址）
if (D.profile.email.length === 2) {
  const mail = "mailto:" + D.profile.email.join("@");
  $$("[data-mail]").forEach(a => { a.href = mail; });
  $$("[data-mail-text]").forEach(a => { a.textContent = D.profile.email.join("@"); });
}

// ══════════════ 画布 ══════════════
const cv = $("#sky"), ctx = cv.getContext("2d");
const fxc = $("#fx"), fx = fxc.getContext("2d");     // 流星画在这张上（盖在内容上面）
let W = 0, H = 0, DPR = 1;
let F = null;              // 星图的位置和大小
let nameL = null;          // 名字的排版
let parts = [];            // 名字星点
const bg = [];             // 背景星

function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  fxc.width = W * DPR; fxc.height = H * DPR;
  fx.setTransform(DPR, 0, 0, DPR, 0, 0);
  F = W >= 900
    ? { cx: W * .26, cy: H * .52, R: Math.min(W * .175, H * .4), clipX: W * .52, mobile: false }
    : { cx: W / 2, cy: H * .225, R: Math.min(W * .3, H * .165), clipX: W, mobile: true };
  layoutName();
  sampleName();
}

// 背景星：很淡，偶尔闪
for (let i = 0; i < 240; i++) bg.push({ x: Math.random(), y: Math.random(), r: .3 + Math.random() * .9, ph: Math.random() * 6.3, sp: .4 + Math.random() * 1.2 });
function drawBg(now) {
  for (const s of bg) {
    const a = .12 + .22 * (.5 + .5 * Math.sin(now / 1000 * s.sp + s.ph));
    ctx.fillStyle = `rgba(239,234,224,${a})`;
    ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 6.283); ctx.fill();
  }
}

// ── 名字排版：要大。两种排法都试一下，哪种字更大用哪种 ──
//   一行：XIAOMING ZHANG 横跨整屏；
//   两行：名在上、姓在下，错位排（上行靠左、下行靠右），字能大很多，名字短的人基本都会选这种
// 姓用淡金描边，名用实心；只有一个词（比如中文名）时整个实心
const LH = .86;
function nameFont(size) { return `700 ${size}px ${DISPLAY}`; }
function layoutName() {
  const words = NAME_EN.split(/\s+/).filter(Boolean);
  const given = words.slice(0, -1), surnameW = words[words.length - 1];
  ctx.font = nameFont(100);
  const space = ctx.measureText(" ").width;
  const lineW = l => l.reduce((s, w) => s + ctx.measureText(w).width, 0) + space * (l.length - 1);
  const maxW = W * (W < 720 ? .9 : .92);                       // 左右各留 4vw，和四角的文字对齐
  const options = [
    { lines: [words], cap: H * .36 },                                       // 一行
    ...(given.length ? [{ lines: [given, [surnameW]], cap: H * (W < 720 ? .2 : .33) }] : []),   // 两行
  ].map(o => ({ ...o, size: Math.min(100 * maxW / Math.max(...o.lines.map(lineW)), o.cap) }));
  const best = options.reduce((a, b) => (b.size > a.size * 1.08 ? b : a));   // 两行要明显更大才换
  const lines = best.lines, size = best.size;
  ctx.font = nameFont(size);
  const sp = ctx.measureText(" ").width;
  const cap = ctx.measureText(words[0]).actualBoundingBoxAscent;
  const wOf = l => l.reduce((s, w) => s + ctx.measureText(w).width, 0) + sp * (l.length - 1);
  const nameEl = $("#name");
  nameEl.style.height = `${lines.length * size * LH}px`;
  const blockW = Math.max(...lines.map(wOf));
  $("#nameBlock").style.width = `${blockW}px`;
  // 排完版再读位置。相对首屏那一块量（首屏固定在顶上），这样页面滚到别处时改窗口大小也不会量错
  const top = nameEl.getBoundingClientRect().top - $("#heroPin").getBoundingClientRect().top;
  const left = W / 2 - blockW / 2;
  const surname = words.length > 1 ? words.length - 1 : -1;
  let wi = 0;
  nameL = { size, lines: lines.map((l, li) => {
    // 两行时错位：第一行靠左，最后一行靠右；一行时居中
    let x = lines.length === 1 ? left : li === lines.length - 1 ? left + blockW - wOf(l) : left;
    const y = top + li * size * LH + size * LH / 2 + cap / 2;   // 大写字母垂直居中
    return { y, words: l.map(w => { const o = { text: w, x, stroke: wi++ === surname }; x += ctx.measureText(w).width + sp; return o; }) };
  }) };
}
// 把名字画到一张离屏画布上：名实心；姓只描外轮廓（字体的笔画轮廓有重叠，直接描边会露出内部的线，
// 所以先描一条两倍宽的边，再把字形内部挖掉，只剩外侧一半）
function renderName(color, outline, dpr = DPR) {
  const c = document.createElement("canvas");
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.font = nameFont(nameL.size); g.textBaseline = "alphabetic"; g.textAlign = "left";
  const tmp = document.createElement("canvas");
  tmp.width = c.width; tmp.height = c.height;
  const tg = tmp.getContext("2d");
  tg.setTransform(dpr, 0, 0, dpr, 0, 0);
  tg.font = g.font; tg.textBaseline = "alphabetic";
  for (const l of nameL.lines) for (const w of l.words) {
    if (w.stroke) {
      tg.lineWidth = outline * 2; tg.lineJoin = "round"; tg.strokeStyle = color.sur;
      tg.strokeText(w.text, w.x, l.y);
      tg.globalCompositeOperation = "destination-out";
      tg.fillText(w.text, w.x, l.y);
      tg.globalCompositeOperation = "source-over";
    } else {
      g.fillStyle = color.given; g.fillText(w.text, w.x, l.y);
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(tmp, 0, 0);
  return c;
}
let nameCache = null;
function drawName(alpha) {
  if (alpha <= 0) return;
  if (!nameCache) nameCache = renderName({ given: "#efeae0", sur: ACCENT }, Math.max(1.2, nameL.size * .009));
  ctx.save(); ctx.globalAlpha = alpha; ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(nameCache, 0, 0); ctx.restore();
}

// ══════════════ 年轮星图的几何 ══════════════
// 中心是“我”，一年一圈（越早越靠里，像年轮）；每种经历类型占一个扇区
const SPAN = Math.PI * 2 / Math.max(1, presentKinds.length), A0 = -Math.PI / 2, RIN = .17;
const Y0 = Math.floor(Math.min(BUILD_YEAR, ...ENTRIES.map(e => ymVal(e.start))));
const Y1 = Math.max(BUILD_YEAR, ...ENTRIES.map(e => Math.floor(ymVal(e.end && e.end !== "now" ? e.end : e.start))));
const radFrac = v => RIN + (v - Y0) / (Y1 + 1 - Y0) * (1 - RIN);
presentKinds.forEach((k, ki) => {
  const list = ENTRIES.filter(e => e.kind === k).sort((a, b) => ymVal(a.start) - ymVal(b.start));
  list.forEach((e, i) => {
    // 几条时按时间顺序铺开；很多条时用黄金分割跳着放，时间挨着的（半径差不多）角度就错开，不会挤成一团
    const f = list.length === 1 ? .5 : list.length <= 6 ? .2 + .6 * i / (list.length - 1) : .1 + .8 * ((i * .618 + .3) % 1);
    e.ang = A0 + SPAN * (ki + f);
    e.rf = radFrac(ymVal(e.start));
    e.small = clamp(6 / list.length, .6, 1);     // 这一类条数多，星画小一点
    e.hot = 0;                                   // 悬停 / 选中的亮度 0~1
  });
});
const view = { s: 1, tx: 0, ty: 0 };
let rot = 0;               // 整张星图转了多少（转盘：当前分组的扇区总是转到朝右、对着列表）
let zoomK = 0;             // 分组放大的程度 0~1（用来淡化其他扇区、换年份的位置）
const CAM_FOLLOW = () => (quick ? .35 : .2);    // 镜头每 1/60 秒跟上多少（位置本身由滚动决定，这里只是磨掉抖动）
const GLOW_FOLLOW = () => (quick ? .35 : .06);  // 扇区亮起、熄灭的快慢
const wrapA = d => ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
const kindGlow = Object.fromEntries(presentKinds.map(k => [k, 0]));
let activeKind = null, hoverId = null, selId = null, selRel = [], selT = 0;
let pingStart = 0;         // 星图“可以点”的波纹提示从什么时候开始
function starPos(e) {
  const lx = Math.cos(e.ang + rot) * e.rf * F.R, ly = Math.sin(e.ang + rot) * e.rf * F.R;
  return { x: F.cx + lx * view.s + view.tx, y: F.cy + ly * view.s + view.ty };
}

// 某个板块的镜头：经历分组 → 星图像表盘一样转动，把那一类的扇区转到朝右并放大铺满左边；其他板块看全景
const WIDE = { s: 1, tx: 0, ty: 0, rot: 0, zoom: 0 };
function kindView(kind) {
  const mid = A0 + SPAN * (presentKinds.indexOf(kind) + .5);
  const area = F.mobile ? { w: W, y0: H * .02, y1: H * .43 } : { w: F.clipX, y0: 0, y1: H };
  const ah = area.y1 - area.y0;
  // 按扇区（朝右时）的外接框算放大倍数，让它刚好铺满左边
  const h = Math.min(SPAN / 2, Math.PI * .45), ci = RIN * Math.cos(h);
  const s = Math.min(area.w * .86 / (F.R * (1.08 - ci)), ah * .8 / (2 * F.R * 1.08 * Math.sin(h)), 3.2);
  const w = F.R * s * (1.08 - ci);
  return { s, tx: (area.w - w) / 2 - F.R * s * ci - F.cx, ty: (area.y0 + area.y1) / 2 - F.cy, rot: -mid, zoom: 1 };
}
// 镜头该在哪：由滚动位置决定。快到下一个板块的最后一屏里，从这一板块的镜头慢慢转到下一个的，
// 所以星图和翻页同时起步、同时停下；手机上手指拖着页面时，星图也跟着手指转
function viewTarget() {
  const stops = mainStops();
  let i = 0;
  while (i < stops.length - 1 && stops[i + 1].y <= scrollY) i++;
  const viewOf = j => {
    while (j > 0 && !stops[j].kind && stops[j].name !== "ATLAS") j--;     // 关于我、技能、结尾：保持最后一组的镜头，跟着星图一起淡出
    return stops[j].kind ? kindView(stops[j].kind) : WIDE;
  };
  const from = viewOf(i), next = stops[i + 1];
  if (!next) return from;
  const to = viewOf(i + 1), span = Math.max(1, Math.min(H, next.y - stops[i].y));
  const k = clamp((scrollY - (next.y - span)) / span);
  const out = {};
  for (const key of ["s", "tx", "ty", "zoom"]) out[key] = lerp(from[key], to[key], k);
  out.rot = from.rot + wrapA(to.rot - from.rot) * k;                       // 走最短的方向转
  return out;
}
let lastFrame = 0;
function moveCamera(now) {
  // 按经过的时间算，不按帧数算：高刷新率的屏幕和慢一点的电脑上，转动快慢一样
  const n = clamp((now - lastFrame) / 16.7, 0, 12), T = viewTarget();
  const follow = 1 - Math.pow(1 - CAM_FOLLOW(), n), glow = 1 - Math.pow(1 - GLOW_FOLLOW(), n), warm = 1 - Math.pow(1 - .16, n);
  lastFrame = now;
  for (const k of ["s", "tx", "ty"]) view[k] = lerp(view[k], T[k], follow);
  rot += wrapA(T.rot - rot) * follow;
  zoomK = lerp(zoomK, T.zoom, follow);
  for (const k of presentKinds) kindGlow[k] = lerp(kindGlow[k], k === activeKind ? 1 : 0, glow);
  for (const e of ENTRIES) e.hot = lerp(e.hot, e.id === hoverId || e.id === selId ? 1 : 0, warm);
  selT = quick ? 1 : Math.min(1, selT + .035 * n);
}

// ── 在名字的字形上取点，生成星点 ──
const KEEPERS_PER_STAR = 7;   // 转场时每颗经历星由几个星点汇成
function sampleName() {
  nameCache = null;                                  // 排版变了，名字要重画
  const step = Math.max(3, Math.round(nameL.size / 30));
  const off = renderName({ given: "#fff", sur: "#fff" }, step * .75, 1);   // 取点用 1 倍图就够了；描边取粗一点，免得漏掉
  const data = off.getContext("2d").getImageData(0, 0, W, H).data;
  const pts = [];
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    if (data[(y * W + x) * 4 + 3] > 140) pts.push([x + (Math.random() - .5) * step * .6, y + (Math.random() - .5) * step * .6]);
  }
  // 太多就随机抽掉一些，控制在 1800 个以内
  while (pts.length > 1800) pts.splice(Math.floor(Math.random() * pts.length), 1);
  // 姓（描边）的点用淡金
  const surname = nameL.lines.flatMap(l => l.words).find(w => w.stroke);
  const surY = surname ? nameL.lines.find(l => l.words.includes(surname)).y : 0;
  parts = pts.map(([gx, gy]) => {
    const isSur = !!surname && gx >= surname.x - 2 && Math.abs(gy - (surY - nameL.size * .35)) < nameL.size * .6;
    const ang = Math.random() * 6.283, far = Math.max(W, H) * (.35 + Math.random() * .5);
    return {
      gx, gy, gold: isSur,
      ca: ang, cf: far,                                                     // 开场：从炸开点往这个方向甩出去，再弯回字形
      delay: INTRO.meteor + Math.random() * 220 + (gx / W) * 140,           // 流星撞上之后几乎同时炸开
      ring: Y0 + Math.floor(Math.random() * (Y1 + 2 - Y0)),               // 转场：落到哪一圈年轮上
      ringAng: A0 + Math.random() * Math.PI * 2,
      bend: (Math.random() - .5) * .9,                                      // 飞行弧线的弯曲程度
      target: null,
    };
  });
  // 随机挑一部分星点，转场时飞向各段经历在星图上的位置
  const idx = parts.map((_, i) => i).sort(() => Math.random() - .5);
  ENTRIES.forEach((e, j) => {
    for (let k = 0; k < KEEPERS_PER_STAR; k++) { const q = parts[idx[j * KEEPERS_PER_STAR + k]]; if (q) q.target = e; }
  });
}

// ══════════════ 开场 + 转场 ══════════════
// 开场：一颗流星划进来，撞在名字中间炸开，星点甩出去再聚成名字，然后逐字打出英文状态
const INTRO = { meteor: 600, converge: 1900, solid: 450, typeAt: 2300, charMs: 24, readyAt: 2850 };
let introStart = performance.now();
let fastIntro = false;         // 绕圈回到首页时用短版开场：状态句直接出现，不再逐字打
let loop = null;               // 正在绕圈回首页的流星（见“回到起点”）
let p = 0, pTarget = 0;        // 转场进度 0~1（跟着滚动）
let typed = -1;
const statusEl = $("#status"), statusText = statusEl && $(".text", statusEl);
const STATUS = statusText ? statusText.textContent : "";
const introEnd = () => INTRO.typeAt + STATUS.length * INTRO.charMs + 200;
function skipIntro() { if (!loop && performance.now() - introStart < introEnd()) introStart = performance.now() - 99999; }
// 开场每次访问只播一次：同一个标签页里刷新、从 3D 星图回来，都直接看到名字
function introSeen() {
  try {
    const seen = sessionStorage.getItem("imap.site.intro");
    sessionStorage.setItem("imap.site.intro", "1");
    return !!seen;
  } catch (err) { return false; }                        // 浏览器不让存就每次都播
}
function bez(a, c, b, t) { return (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b; }
// 名字的中心（开场流星撞上的点，星点从这里炸开）
function nameCenter() {
  const ls = nameL.lines;
  return { x: W / 2, y: (ls[0].y + ls[ls.length - 1].y) / 2 - nameL.size * .35 };
}

// ══════════════ 画年轮星图 ══════════════
// ringP = 年轮画出来的进度，starsA = 星的亮度，A = 整张图的亮度
function drawChart(ringP, starsA, A, now) {
  const C = { x: F.cx + view.tx, y: F.cy + view.ty }, S = F.R * view.s;
  const lineA = clamp((ringP - .5) / .5) * A;
  const circle = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); };
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, F.clipX, F.mobile ? H * .44 : H); ctx.clip();   // 只画在自己的地方：电脑是左半边，手机是顶上一条

  // 当前浏览到的类型，扇区淡淡亮起
  presentKinds.forEach((k, ki) => {
    const g = kindGlow[k] * A;
    if (g < .01) return;
    const grad = ctx.createRadialGradient(C.x, C.y, S * RIN, C.x, C.y, S * 1.05);
    grad.addColorStop(0, rgba(KINDS[k].color, 0));
    grad.addColorStop(1, rgba(KINDS[k].color, .13 * g));
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.moveTo(C.x, C.y); ctx.arc(C.x, C.y, S * 1.05, A0 + rot + SPAN * ki, A0 + rot + SPAN * (ki + 1)); ctx.closePath(); ctx.fill();
  });

  // 年轮：一年一圈，按进度画出来；最外面一圈是虚线（今年还没过完）；最里面一圈是“我”
  ctx.lineWidth = 1;
  for (let y = Y0; y <= Y1 + 1; y++) {
    const last = y === Y1 + 1;
    ctx.strokeStyle = `rgba(239,234,224,${(last ? .2 : .09) * A})`;
    ctx.setLineDash(last ? [2, 5] : []);
    ctx.beginPath(); ctx.arc(C.x, C.y, S * radFrac(y), A0, A0 + Math.PI * 2 * ringP); ctx.stroke();
  }
  ctx.setLineDash([]);

  // 扇区分隔线（只有一类时不用分）
  if (presentKinds.length > 1) {
    ctx.strokeStyle = `rgba(239,234,224,${.06 * lineA})`;
    presentKinds.forEach((k, ki) => {
      const a = A0 + rot + SPAN * ki;
      ctx.beginPath();
      ctx.moveTo(C.x + Math.cos(a) * S * RIN, C.y + Math.sin(a) * S * RIN);
      ctx.lineTo(C.x + Math.cos(a) * S * 1.06, C.y + Math.sin(a) * S * 1.06);
      ctx.stroke();
    });
  }

  // 年份：全景时写在正上方；放大到某一组时，改写在这个扇区的上边沿外侧（两种位置交叉淡入淡出）。
  // 年头多、圈挨得近时隔几年写一个，从最近的一年往回数
  const every = Math.ceil(15 / (S * (1 - RIN) / (Y1 + 1 - Y0)));
  ctx.font = `11px ${MONO}`; ctx.textBaseline = "middle";
  const ea = zoomK > .5 && activeKind ? A0 + rot + SPAN * presentKinds.indexOf(activeKind) : null;   // 扇区起始那条边
  for (let y = Y1; y >= Y0; y -= every) {
    const r = S * radFrac(y + .5);
    ctx.textAlign = "left"; ctx.fillStyle = `rgba(138,135,144,${.9 * lineA * clamp(1 - zoomK * 2)})`;
    ctx.fillText(String(y), C.x + 5, C.y - r);
    if (ea === null) continue;
    ctx.textAlign = "center"; ctx.fillStyle = `rgba(138,135,144,${.9 * lineA * (zoomK * 2 - 1)})`;
    ctx.fillText(String(y), C.x + Math.cos(ea) * r + Math.sin(ea) * 14, C.y + Math.sin(ea) * r - Math.cos(ea) * 14);
  }

  // 扇区名。放大到某一组时都收起来（列表那边已经有大标题）
  ctx.font = `${F.mobile ? 10 : 12}px ${MONO}`;
  const nameA = lineA * (1 - zoomK);
  if (nameA > .01) presentKinds.forEach((k, ki) => {
    const a = A0 + rot + SPAN * (ki + .5), cs = Math.cos(a);
    ctx.textAlign = Math.abs(cs) < .25 ? "center" : cs > 0 ? "left" : "right";
    ctx.fillStyle = kindGlow[k] > .3 ? rgba(KINDS[k].color, nameA) : `rgba(138,135,144,${.75 * nameA})`;
    ctx.fillText(KINDS[k].en, C.x + cs * S * 1.12, C.y + Math.sin(a) * S * 1.12);
  });

  // 中心：我
  ctx.fillStyle = rgba(ACCENT, .9 * lineA); circle(C.x, C.y, 2.5); ctx.fill();
  ctx.font = `600 13px ${CN}`; ctx.textAlign = "center";
  ctx.fillStyle = `rgba(239,234,224,${.7 * lineA})`;
  ctx.fillText(D.profile.name || "我", C.x, C.y + 16);

  const sel = ENTRIES.find(e => e.id === selId);
  if (sel && starsA > 0) drawRelated(sel, C, starsA);

  // 经历星：大小 = 成长等级
  const focus = selId || hoverId;
  const labels = [];                                     // 已经写上的编号，用来避免互相压住
  for (const e of ENTRIES) {
    const P = starPos(e), col = KINDS[e.kind].color;
    const isRel = !!sel && selRel.some(r => r.e === e);
    let a = starsA;
    if (focus && e.id !== focus && !isRel) a *= .35;
    if (activeKind && e.kind !== activeKind && !isRel) a *= lerp(.4, .1, zoomK);   // 不是这一组的星，淡进背景
    e.r = (2 + e.lv * .85) * e.small * (1 + e.hot * .6) * Math.sqrt(Math.min(view.s, 2.2)) * clamp(F.R / 190, .75, 1.4);
    if (a <= .01) continue;
    const r = e.r;
    const glow = ctx.createRadialGradient(P.x, P.y, 0, P.x, P.y, r * 6);
    glow.addColorStop(0, rgba(col, .55 * a)); glow.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = glow; circle(P.x, P.y, r * 6); ctx.fill();
    ctx.fillStyle = `rgba(255,250,240,${a})`; circle(P.x, P.y, r); ctx.fill();
    if (e.fx) {   // 代表作：一圈淡金细环，环上三个小点慢慢转
      ctx.strokeStyle = rgba(ACCENT, .8 * a); ctx.lineWidth = 1; circle(P.x, P.y, r + 5); ctx.stroke();
      ctx.fillStyle = rgba(ACCENT, a);
      for (let i = 0; i < 3; i++) {
        const t = (quick ? 0 : now / 2400) + i * 2.094;
        circle(P.x + Math.cos(t) * (r + 5), P.y + Math.sin(t) * (r + 5), 1.4); ctx.fill();
      }
    }
    if (!quick && pingStart) {   // 星图出现时，每颗星依次泛起一圈波纹，不用文字也看得出“可以点”
      const w = (now - pingStart - Math.min((e.id - 1) * 90, 2000)) / 1100;
      if (w > 0 && w < 1) { ctx.strokeStyle = rgba(col, (1 - w) * .9 * a); ctx.lineWidth = 1.2; circle(P.x, P.y, r + 3 + w * 26); ctx.stroke(); }
    }
    if (e.id === selId) {   // 选中：一圈慢慢扩散的波纹
      const w = quick ? .3 : (now / 1600) % 1;
      ctx.strokeStyle = rgba(ACCENT, (1 - w) * .7 * a); ctx.lineWidth = 1; circle(P.x, P.y, r + 6 + w * 22); ctx.stroke();
    }
    // 放大到这一组时，星旁边标上编号，和右边列表对得上（和别的编号挤在一起就不写，悬停还是看得到）
    if (zoomK > .3 && e.kind === activeKind && e.hot < .5) {
      const x = P.x + r + 10;
      if (!labels.some(l => Math.abs(l.x - x) < 20 && Math.abs(l.y - P.y) < 13)) {
        labels.push({ x, y: P.y });
        ctx.font = `12px ${MONO}`; ctx.textAlign = "left";
        ctx.fillStyle = rgba(ACCENT, (zoomK - .3) / .7 * .85 * a);
        ctx.fillText(e.no, x, P.y);
      }
    }
  }
  // 悬停 / 选中的星最后写标题，压在其他星上面
  for (const e of ENTRIES) if (e.hot > .05) drawStarTitle(e, starsA);
  ctx.restore();

  const lead = ENTRIES.find(e => e.id === focus);
  if (lead && !F.mobile && starsA > .5) drawLead(lead, starsA);
}
// 星旁边的编号和标题：右边放不下就写到左边，两边都放不下就截短
function drawStarTitle(e, A) {
  const P = starPos(e), gap = e.r + 12, room = { right: F.clipX - 12 - (P.x + gap), left: P.x - gap - 12 };
  ctx.font = `600 ${F.mobile ? 13 : 15}px ${CN}`;
  let text = e.title;
  const fits = w => ctx.measureText(text).width <= w;
  const right = fits(room.right) || (!fits(room.left) && room.right >= room.left);
  while (text.length > 2 && !fits(right ? room.right : room.left)) text = text.replace(/…$/, "").slice(0, -1) + "…";
  const x = right ? P.x + gap : P.x - gap;
  ctx.textAlign = right ? "left" : "right"; ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(239,234,224,${e.hot * A})`; ctx.fillText(text, x, P.y);
  ctx.font = `11px ${MONO}`; ctx.fillStyle = rgba(ACCENT, e.hot * A); ctx.fillText(e.no, x, P.y - 17);
}
// 选中时：和相关经历之间连上往圆心弯的弧线，中点写上为什么相关（关联 / 机构 / 共同技能）
function drawRelated(sel, C, A) {
  const P = starPos(sel), prog = easeInOut(clamp(selT)), steps = 24;
  ctx.font = `10px ${CN}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineWidth = 1;
  const written = new Set();      // 几条弧线理由一样时只写一次
  for (const { e, why } of selRel) {
    const Q = starPos(e);
    const cx = lerp((P.x + Q.x) / 2, C.x, .35), cy = lerp((P.y + Q.y) / 2, C.y, .35);
    ctx.strokeStyle = rgba(KINDS[sel.kind].color, .55 * A);
    ctx.beginPath(); ctx.moveTo(P.x, P.y);
    for (let i = 1; i <= steps * prog; i++) ctx.lineTo(bez(P.x, cx, Q.x, i / steps), bez(P.y, cy, Q.y, i / steps));
    ctx.stroke();
    if (prog > .95 && !written.has(why)) { written.add(why); ctx.fillStyle = `rgba(239,234,224,${.6 * A})`; ctx.fillText(why, bez(P.x, cx, Q.x, .5), bez(P.y, cy, Q.y, .5) - 6); }
  }
}
// 引线：从星拉一根折线到列表里对应那一行（像工程图的标注线）
function drawLead(e, A) {
  const rr = $(`#exp-${e.no} .num`).getBoundingClientRect();
  if (rr.bottom <= 0 || rr.top >= H) return;
  const P = starPos(e), y = rr.top + rr.height / 2, x2 = rr.left - 16;
  if (P.x > F.clipX || P.x < 0) return;
  ctx.strokeStyle = rgba(ACCENT, .55 * e.hot * A); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(Math.min(F.clipX - 10, x2 - 40), y); ctx.lineTo(x2, y); ctx.stroke();
  ctx.fillStyle = rgba(ACCENT, e.hot * A);
  ctx.beginPath(); ctx.arc(x2, y, 2.2, 0, 6.283); ctx.fill();
}

const outro = $("#outro"), after = $("#after");
const fadeEls = $$(".corner, .name-meta, .status");
function frame(now) {
  requestAnimationFrame(frame);
  const t = now - introStart;
  p = pTarget;               // 滚动本身已经是平滑的动画，这里不再加惯性
  moveCamera(now);

  // 开场的英文状态：逐字打出来；最后四角淡入
  if (statusEl) {
    if (t > INTRO.typeAt) {
      statusEl.classList.add("typing");
      const n = fastIntro ? STATUS.length : Math.min(STATUS.length, Math.floor((t - INTRO.typeAt) / INTRO.charMs));
      if (n !== typed) { typed = n; statusText.textContent = STATUS.slice(0, n); }
    } else { statusEl.classList.remove("typing"); if (typed !== 0) { typed = 0; statusText.textContent = ""; } }
  }
  document.body.classList.toggle("ready", t > INTRO.readyAt);

  // 往下滑时，首屏的文字淡出
  const fadeHero = 1 - clamp(p / .14);
  for (const el of fadeEls) el.style.opacity = t > INTRO.readyAt || el === statusEl ? fadeHero : "";

  // 经历翻完，后面几屏出现时，星图淡出
  const chartA = clamp((after.getBoundingClientRect().top - H * .3) / (H * .4));
  const atlasOn = p > .92 && chartA > .5 && ENTRIES.length > 0;
  if (atlasOn && !document.body.classList.contains("atlas-on")) pingStart = now + 250;   // 每次回到星图都提示一遍
  document.body.classList.toggle("atlas-on", atlasOn);
  document.body.classList.toggle("past-hero", p > .9);

  ctx.clearRect(0, 0, W, H);
  drawFx(now, t, fadeHero);
  drawBg(now);
  const ringP = easeInOut(clamp((p - .38) / .5));
  if (ENTRIES.length && ringP > 0 && chartA > 0) drawChart(ringP, clamp((p - .8) / .2) * chartA, chartA, now);

  // 名字：开场是星点聚成，然后凝固成实心字；往下滑又碎成星点，飞到星图上
  const solid = clamp((t - INTRO.converge) / INTRO.solid);
  const dissolve = clamp(p / .1);
  const move = easeInOut(clamp((p - .06) / .74));
  drawName(solid * (1 - dissolve));
  // 名字已经凝固、或者已经全部变成星图时，星点都看不见，不用算也不用画
  if ((solid === 1 && p === 0) || p === 1) return;
  const B = nameCenter();
  for (const q of parts) {
    const k = easeOutExpo(clamp((t - q.delay) / 1000));
    let x = bez(B.x, B.x + Math.cos(q.ca) * q.cf, q.gx, k), y = bez(B.y, B.y + Math.sin(q.ca) * q.cf, q.gy, k);
    let a = clamp((t - q.delay) / 260) * (1 - solid);         // 凝固后星点隐去
    a = Math.max(a, dissolve);                                 // 下滑：重新变回星点
    let size = 1.5, col = q.gold ? ACCENT : "#efeae0";
    if (move > 0) {
      let tx, ty;
      if (q.target) { const P = starPos(q.target); tx = P.x; ty = P.y; size = 1.8; }
      else {        // 其余的落到年轮上，名字就变成了一圈圈年轮
        const r = F.R * radFrac(q.ring) * view.s;
        tx = F.cx + view.tx + Math.cos(q.ringAng) * r; ty = F.cy + view.ty + Math.sin(q.ringAng) * r;
      }
      const dx = tx - x, dy = ty - y;
      const cx = (x + tx) / 2 - dy * q.bend, cy = (y + ty) / 2 + dx * q.bend;   // 飞成一条弧线
      x = bez(x, cx, tx, move); y = bez(y, cy, ty, move);
      if (q.target) { a *= 1 - clamp((p - .82) / .18); if (move > .5) col = KINDS[q.target.kind].color; }
      else { a *= .75 * (1 - clamp((p - .72) / .26)); size = 1.2; }   // 年轮画出来后，星点隐去
    }
    if (a <= .01) continue;
    ctx.fillStyle = rgba(col, a);
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  }
}

// ══════════════ 流星：开场 / 首屏提示 / 转场 ══════════════
// 一颗直线飞的流星：(x, y) 是星头，(ux, uy) 是飞行方向，尾巴拖在反方向
function meteor(x, y, ux, uy, len, a, w = 2) {
  if (a <= .01) return;
  const g = fx.createLinearGradient(x - ux * len, y - uy * len, x, y);
  g.addColorStop(0, rgba(ACCENT, 0)); g.addColorStop(.7, rgba(ACCENT, .45 * a)); g.addColorStop(1, `rgba(255,248,232,${a})`);
  fx.strokeStyle = g; fx.lineWidth = w; fx.lineCap = "round";
  fx.beginPath(); fx.moveTo(x - ux * len, y - uy * len); fx.lineTo(x, y); fx.stroke();
  head(x, y, a, w);
}
function head(x, y, a, w) {
  const glow = fx.createRadialGradient(x, y, 0, x, y, w * 7);
  glow.addColorStop(0, rgba(ACCENT, .6 * a)); glow.addColorStop(1, rgba(ACCENT, 0));
  fx.fillStyle = glow; fx.beginPath(); fx.arc(x, y, w * 7, 0, 6.283); fx.fill();
  fx.fillStyle = `rgba(255,250,240,${a})`; fx.beginPath(); fx.arc(x, y, w * 1.1, 0, 6.283); fx.fill();
}
// 撞上时的一圈闪光
function flash(x, y, k, rMax = 90) {
  if (k <= 0 || k >= 1) return;
  fx.strokeStyle = rgba(ACCENT, (1 - k) * .9); fx.lineWidth = 1.5;
  fx.beginPath(); fx.arc(x, y, 6 + easeOutExpo(k) * rMax, 0, 6.283); fx.stroke();
  const g = fx.createRadialGradient(x, y, 0, x, y, 40);
  g.addColorStop(0, `rgba(255,250,240,${(1 - k) * .8})`); g.addColorStop(1, rgba(ACCENT, 0));
  fx.fillStyle = g; fx.beginPath(); fx.arc(x, y, 40, 0, 6.283); fx.fill();
}
const cue = $(".bc");
function drawFx(now, t, fadeHero) {
  fx.clearRect(0, 0, W, H);
  if (loop) return drawLoop(now);
  if (quick) return;
  const B = nameCenter();
  // 1. 开场：从右上方斜着划进来，撞在名字中间
  if (t >= 0 && t < INTRO.meteor + 600) {
    const S = { x: B.x + W * .5, y: B.y - H * .62 }, d = Math.hypot(B.x - S.x, B.y - S.y);
    const ux = (B.x - S.x) / d, uy = (B.y - S.y) / d;
    if (t < INTRO.meteor) {
      const k = easeIn(t / INTRO.meteor);
      meteor(lerp(S.x, B.x, k), lerp(S.y, B.y, k), ux, uy, 60 + 160 * k, 1, 2.4);
    }
    flash(B.x, B.y, (t - INTRO.meteor) / 600, 120);
  }
  // 2. 首屏：SCROLL TO EXPLORE 下面，每隔一会儿落下一颗流星，落出屏幕底部
  if (cue && document.body.classList.contains("ready") && fadeHero > 0) {
    const r = cue.getBoundingClientRect();
    const c = ((now - introStart) % 2600) / 1300;
    if (c < 1) {
      const k = easeIn(c), y0 = r.bottom + 10, y = lerp(y0, H + 100, k);
      meteor(W / 2, y, 0, 1, Math.min(90, 20 + 90 * k, y - y0 + 4), fadeHero * (1 - k * .3), 2);
    }
  }
  // 3. 转场：一颗流星从右上方冲下来，落进星图中心（“我”），落点闪一下
  if (ENTRIES.length && p > .2 && p < .9) {
    const C = { x: F.cx, y: F.cy }, S = { x: W * .96, y: -H * .06 };
    const k = clamp((p - .24) / .36), d = Math.hypot(C.x - S.x, C.y - S.y);
    if (k > 0 && k < 1) { const e = easeIn(k); meteor(lerp(S.x, C.x, e), lerp(S.y, C.y, e), (C.x - S.x) / d, (C.y - S.y) / d, 80 + 140 * e, 1, 2.2); }
    flash(C.x, C.y, (p - .6) / .26, 70);
  }
  // 4. 结尾：按钮上方一颗头朝上的流星；蓄力时尾巴拉长、星头升高、轻轻抖动，满了就发射
  if (holding) charge = Math.max(charge, (now - holding) / 900);
  else if (now - lastCharge > 700) charge = lerp(charge, 0, .12);
  againBtn.classList.toggle("charging", charge > .05);
  if (charge >= 1) { launch(); return; }
  const A = againAnchor();
  if (A.top < H && A.y > 0) {
    const len = 64 + charge * 70 + Math.sin(now / 500) * 4;
    const jit = charge > .3 ? (Math.random() - .5) * charge * 2.4 : 0;
    meteor(A.x + jit, A.y - len, 0, -1, len, .8 + charge * .2, 2.6 + charge * .9);
  }
}

// ══════════════ 回到起点 ══════════════
// 到底了继续往下滑 / 往上拉 / 长按：给流星蓄力，满了就发射；点一下直接发射。
// 流星绕屏幕一大圈，画面暗下、悄悄回到顶部，再螺旋着冲进名字，名字重新聚出来
const againBtn = $("#again"), veil = $("#veil");
const LOOP_MS = 1700;
let charge = 0, lastCharge = 0, holding = 0;
function addCharge(v) {
  if (quick) return launch();                                  // 简洁模式：没有流星可以蓄力，直接回去
  charge = Math.min(1, charge + v); lastCharge = performance.now();
}
againBtn.addEventListener("pointerdown", e => { if (e.button) return; holding = performance.now(); againBtn.setPointerCapture(e.pointerId); });
againBtn.addEventListener("pointerup", () => {
  if (holding && performance.now() - holding < 260) launch();
  holding = 0;
});
againBtn.addEventListener("pointercancel", () => { holding = 0; });
againBtn.addEventListener("contextmenu", e => e.preventDefault());   // 手机长按不弹菜单
againBtn.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); launch(); } });
function againAnchor() {           // 结尾那颗流星尾巴的根部（按钮文字上方）
  const r = againBtn.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.bottom - 26, top: r.top };
}
function launch() {
  if (loop) return;
  charge = 0; holding = 0;
  select(null); anim = null;
  if (quick) { animateTo(0); return; }
  const A = againAnchor();
  loop = { t0: performance.now(), trail: [], jumped: false, sx: A.x, sy: A.y - 40 };
}
function drawLoop(now) {
  const u = clamp((now - loop.t0) / LOOP_MS);
  veil.style.opacity = u < .28 ? u / .28 : u < .4 ? 1 : Math.max(0, 1 - (u - .4) / .25);
  if (u >= .28 && !loop.jumped) {             // 幕布全黑时回到顶部，名字先藏着，等流星撞上再出现
    loop.jumped = true;
    document.body.classList.add("looping");
    scrollTo({ top: 0, behavior: "instant" });
    onScroll();
    introStart = now + 1e9;
  }
  // 路线：从结尾那颗流星出发，沿着一大圈椭圆绕屏幕一周，后半段收紧，螺旋着冲进名字中间
  const B = nameCenter(), k = easeInOut(clamp((u - .45) / .55)), rs = 1 - easeInOut(clamp((u - .5) / .5));
  const ang = Math.PI / 2 - Math.PI * 2.15 * easeInOut(u);
  let x = lerp(W / 2, B.x, k) + Math.cos(ang) * W * .42 * rs, y = lerp(H / 2, B.y, k) + Math.sin(ang) * H * .4 * rs;
  if (u < .12) { x = lerp(loop.sx, x, u / .12); y = lerp(loop.sy, y, u / .12); }   // 起飞那一下接上原来的位置
  // 弯曲的尾巴：只留最近 0.42 秒的轨迹，越旧的点越淡越细
  const T = loop.trail;
  T.push([x, y, now]);
  while (now - T[0][2] > 420) T.shift();
  fx.lineCap = "round";
  for (let i = 1; i < T.length; i++) {
    const f = i / T.length;
    fx.strokeStyle = rgba(ACCENT, f * f * .8); fx.lineWidth = 2.6 * f;
    fx.beginPath(); fx.moveTo(T[i - 1][0], T[i - 1][1]); fx.lineTo(T[i][0], T[i][1]); fx.stroke();
  }
  head(x, y, 1, 2.6);
  if (u >= 1) {                               // 撞上名字：直接从“炸开”那一刻开始短版开场
    loop = null; fastIntro = true; veil.style.opacity = 0;
    document.body.classList.remove("looping");
    introStart = now - INTRO.meteor;
  }
}

// ══════════════ 滚动 ══════════════
const hero = $("#hero");
const groups = $$(".group");
function onScroll() {
  pTarget = clamp(scrollY / Math.max(1, hero.offsetHeight - innerHeight));
  if (scrollY > 4) skipIntro();
  activeKind = null;       // 当前浏览到的分组：屏幕中线落在哪一组
  for (const g of groups) {
    const r = g.getBoundingClientRect();
    if (r.top < H * .55 && r.bottom > H * .45) activeKind = g.dataset.kind;
  }
  if (pTarget < .9) activeKind = null;
  // 右侧刻度：当前在哪个板块
  const here = mainStops().filter(s => s.y <= scrollY + innerHeight * .3).pop();
  stepBtns.forEach(b => {
    const on = !!here && b.dataset.name === here.name;
    b.classList.toggle("on", on);
    b.setAttribute("aria-current", on);
  });
  moveComet(here && stepBtns.find(b => b.dataset.name === here.name));
}
addEventListener("scroll", onScroll, { passive: true });
hero.addEventListener("click", skipIntro);

// ══════════════ 一步一屏：滑一下就到下一个板块 ══════════════
// 停靠点：首屏 → 星图开篇 → 每个经历分组 → 关于我 → 技能 → 结尾。一个板块比一屏还高（比如展开了某条经历），
// 就在板块中间每隔大半屏多加一个停靠点，不会跳过内容。
const docTop = el => el.getBoundingClientRect().top + scrollY;
const mobileGap = () => (innerWidth < 900 ? innerHeight * .43 : 0);   // 手机上顶部那一条是星图
function mainStops() {
  const max = document.documentElement.scrollHeight - innerHeight;
  const marks = [{ y: 0, name: "HOME" }];
  if (ENTRIES.length) marks.push({ y: docTop($("#intro")) - mobileGap(), name: "ATLAS" });
  groups.forEach(g => marks.push({ y: docTop(g) - mobileGap(), name: KINDS[g.dataset.kind].en, kind: g.dataset.kind }));
  $$("[data-stop]").forEach(el => marks.push({ y: docTop(el), name: el.dataset.stop }));   // 关于我、技能
  marks.push({ y: docTop(outro), name: "CONTACT" });
  marks.forEach(m => { m.y = Math.round(clamp(m.y, 0, max)); });
  return marks;
}
function allStops() {
  const vh = innerHeight, max = document.documentElement.scrollHeight - vh;
  const marks = mainStops(), out = [];
  marks.forEach((m, i) => {
    out.push(m);
    if (m.name === "HOME") return;                       // 首屏到星图之间是转场，不停
    const next = i + 1 < marks.length ? marks[i + 1].y : max;
    for (let y = m.y + vh * .8; y < next - vh * .25; y += vh * .8) out.push({ y: Math.round(y), name: m.name });
  });
  if (out[out.length - 1].y < max - 4) out.push({ y: max, name: "CONTACT" });
  return out;
}

let anim = null, cooldown = false, arrivedAt = 0;
// 翻一页要多久（毫秒）。完整模式故意慢：普通一屏约 2 秒，首屏和星图之间 3.5 秒，看得清星点和星图的变化。
// 只剩一小段路时（比如手机上已经拖过去一截）相应缩短
const TURN_MS = 2000, HERO_MS = 3500, QUICK_MS = 350;
function turnMs(from, to) {
  const dist = Math.abs(to - from), heroLen = hero.offsetHeight;
  if (Math.min(from, to) < heroLen - innerHeight) return Math.max(900, HERO_MS * Math.sqrt(clamp(dist / heroLen)));
  return clamp(TURN_MS * Math.sqrt(dist / innerHeight), 900, 2800);
}
// 滚到 y：慢起慢停。y 可以是数字，也可以是函数（目标位置会变时用，比如上面一行正在收起）
// turn = 这是在翻页（途中再滑一下可以加速，往回滑可以折返）；v = 起步时已有的速度（像素 / 毫秒），接着手指的劲儿走
function animateTo(y, { dur, turn = false, v = 0 } = {}, tries = 0) {
  const target = typeof y === "function" ? y : () => y;
  const from = scrollY, dist = target() - from;
  if (Math.abs(dist) < 2) { anim = null; return; }
  if (dur == null) dur = turnMs(from, target());
  if (quick) dur = Math.min(dur, QUICK_MS);             // 简洁模式：不瞬移（会迷失位置），只是快一点
  const m = clamp(v * dur / dist, -1, 3);
  const me = { turn, dir: Math.sign(dist), rate: 1, fast: false, v: 0, t0: performance.now() };
  let k = 0, last = me.t0;
  anim = me;
  (function step(now) {
    if (anim !== me) return;                             // 被新的动画接替了
    const dt = Math.max(0, now - last), before = scrollY;
    last = now;
    if (me.fast) me.rate = lerp(me.rate, 3.5, 1 - Math.pow(.88, dt / 16.7));      // 加速也是渐渐加上去
    k = clamp(k + dt * me.rate / dur);
    scrollTo(0, from + (target() - from) * ((k * k * k - 2 * k * k + k) * m + k * k * (3 - 2 * k)));
    if (dt) me.v = (scrollY - before) / dt;
    if (k < 1) return requestAnimationFrame(step);
    // 结束时目标还在变（比如上面那行还没收完），再补一小段
    if (Math.abs(target() - scrollY) > 2 && tries < 3) { anim = null; return animateTo(y, { dur: 300 }, tries + 1); }
    anim = null; cooldown = true; arrivedAt = performance.now();
  })(me.t0);
}
// 往下 / 往上走一站。cur = 从哪里算起（手机上拖着走时，从手指按下的地方算）
function go(dir, { cur = scrollY, v = 0 } = {}) {
  const list = allStops();
  const target = dir > 0 ? list.find(s => s.y > cur + 4) : [...list].reverse().find(s => s.y < cur - 4);
  if (!target) return;
  // 离开展开的经历所在的分组时，自动收起它。收起会让下面的内容往上挪，所以目标位置按板块名实时去找
  const sel = ENTRIES.find(e => e.id === selId);
  if (sel && KINDS[sel.kind].en !== target.name) {
    const isMain = mainStops().some(s => s.name === target.name && Math.abs(s.y - target.y) < 2);
    select(null);
    if (isMain) return animateTo(() => mainStops().find(s => s.name === target.name).y, { turn: true, v });
  }
  animateTo(target.y, { turn: true, v });
}
// 翻页途中又滑了一下：同方向就加速走完，反方向就折回去（只有完整模式才需要，简洁模式本来就快）
function nudge(dir) {
  if (quick || !anim || !anim.turn || performance.now() - anim.t0 < 300) return;
  if (dir === anim.dir) anim.fast = true;
  else go(dir, { v: anim.v });
}
function jumpTo(name) {
  const s = mainStops().find(x => x.name === name);
  if (s) animateTo(s.y, { turn: true });
}
const atEnd = () => scrollY >= document.documentElement.scrollHeight - innerHeight - 4;

// 滚轮 / 触控板：一次手势只走一站。触控板松手后还会“惯性”地发来一串事件，间隔很短，忽略掉
let lastWheel = 0;
addEventListener("wheel", e => {
  if (e.ctrlKey) return;                                  // 双指缩放，不管
  e.preventDefault();
  if (lb.classList.contains("show") || loop) return;      // 正在绕圈回首页时不响应
  skipIntro();
  const now = performance.now(), gap = now - lastWheel;
  lastWheel = now;
  if (Math.abs(e.deltaY) < 3) return;
  if (anim) { if (gap > 180) nudge(Math.sign(e.deltaY)); return; }   // 停顿过再滑才算新的一下，惯性不算
  if (cooldown && gap < 180) return;
  cooldown = false;
  if (e.deltaY > 0 && atEnd()) {                           // 到底了还往下滑：给“回到起点”的流星蓄力（鼠标滚轮大约三格）
    if (now - arrivedAt > 500) addCharge(Math.min(Math.abs(e.deltaY), 120) / 300);
    return;
  }
  go(Math.sign(e.deltaY));
}, { passive: false });

// 键盘：↑↓ / PageUp / PageDown / 空格 / Home / End
addEventListener("keydown", e => {
  if (loop) return;
  skipIntro();
  if (lb.classList.contains("show")) {                     // 看大图时：Esc 只关大图；Tab 不跑到后面的页面上
    if (e.key === "Escape") closeLightbox();
    if (e.key === "Escape" || e.key === "Tab") e.preventDefault();
    return;
  }
  if (e.key === "Escape") { select(null); return; }
  const dir = { ArrowDown: 1, PageDown: 1, " ": e.shiftKey ? -1 : 1, ArrowUp: -1, PageUp: -1 }[e.key];
  if (dir) {
    if (e.key === " " && e.target.closest("button, a")) return;   // 空格按在按钮上是“点击”
    e.preventDefault();
    if (anim) { if (!e.repeat) nudge(dir); return; }
    if (dir > 0 && atEnd()) addCharge(.5);                       // 到底了再按两下 ↓ 就回到起点
    else go(dir);
  } else if (e.key === "Home") { e.preventDefault(); animateTo(0, { turn: true }); }
  else if (e.key === "End") { e.preventDefault(); animateTo(document.documentElement.scrollHeight - innerHeight, { turn: true }); }
});

// 手机：上下划一下走一站（两根手指是在缩放，不拦）。
// 完整模式下页面先跟着手指走，带一点阻力，越拉越沉；松手时够远（或甩得够快）就滑到下一站，不够就弹回来
let touchY = null, drag = null;      // drag = { from: 按下时的滚动位置, y, t, v: 手指最近的速度 }
const SWIPE = 40;                    // 划多远算翻页
function dragOffset(dy) {
  const soft = innerHeight * .5, nearHero = drag.from < 4 && dy > 0;                  // 首屏那一段路长，跟得紧一点，名字才散得开
  return Math.sign(dy) * soft * (1 - Math.exp(-Math.abs(dy) * (nearHero ? 1.2 : .6) / soft));
}
function dropDrag() {                // 没翻过去：弹回原位
  if (drag) animateTo(drag.from, { dur: 600 });
  drag = null; touchY = null;
}
addEventListener("touchstart", e => {
  if (e.touches.length > 1) { dropDrag(); return; }
  touchY = e.touches[0].clientY;
  skipIntro();
}, { passive: true });
addEventListener("touchmove", e => {
  if (e.touches.length > 1) { dropDrag(); return; }
  if (touchY === null || lb.classList.contains("show")) return;
  e.preventDefault();
  const y = e.touches[0].clientY, dy = touchY - y, now = performance.now();
  if (loop || quick) return;
  if (atEnd() && !drag && dy > 0) {                                      // 到底了继续往上拉：拉得越长蓄得越满
    charge = Math.max(charge, dy / (innerHeight * .28)); lastCharge = now;
    return;
  }
  if (!drag && !anim && Math.abs(dy) > 6) drag = { from: scrollY, y, t: now, v: 0 };   // 动了几个像素才算拖，免得点一下也晃
  if (!drag) return;
  if (now > drag.t) drag.v = lerp(drag.v, (drag.y - y) / (now - drag.t), .5);
  drag.y = y; drag.t = now;
  scrollTo(0, drag.from + dragOffset(dy));
}, { passive: false });
addEventListener("touchend", e => {
  if (touchY === null) return;
  const dy = touchY - e.changedTouches[0].clientY, d = drag, dir = Math.sign(dy);
  if (loop || lb.classList.contains("show")) { drag = null; touchY = null; return; }
  if (d) {
    const v = performance.now() - d.t < 80 ? d.v : 0;                     // 停住再松手，不算甩
    const far = Math.abs(dy) > innerHeight * .12, flick = Math.abs(dy) > SWIPE && v * dir > .3;
    if ((!far && !flick) || v * dir < -.3) return dropDrag();             // 拉得不够，或者松手前又往回带
    drag = null; touchY = null;
    go(dir, { cur: d.from, v: v * .6 });
    return;
  }
  touchY = null;
  if (Math.abs(dy) <= SWIPE) return;
  if (anim) return nudge(dir);
  if (dy > 0 && atEnd()) { if (quick) launch(); return; }
  go(dir);
});
addEventListener("touchcancel", dropDrag);

// 右侧刻度和开篇页的类型目录
const stepsEl = $("#steps");
stepsEl.innerHTML = mainStops().map(s => `<button type="button" data-name="${s.name}"><span>${s.name}</span><i></i></button>`).join("");
const stepBtns = $$("button", stepsEl);
const comet = document.createElement("span");
comet.className = "comet"; stepsEl.appendChild(comet);
let cometBtn = null, cometTimer = 0;
function moveComet(btn) {
  if (!btn || btn === cometBtn) return;
  const top = btn.offsetTop + btn.offsetHeight / 2;
  if (cometBtn) {                       // 第一次只是放好位置，不拖尾巴
    comet.classList.toggle("up", top < parseFloat(comet.style.top));
    comet.classList.add("moving");
    clearTimeout(cometTimer);
    cometTimer = setTimeout(() => comet.classList.remove("moving"), 820);
  }
  comet.style.top = top + "px";
  cometBtn = btn;
}
stepBtns.forEach(b => b.addEventListener("click", () => jumpTo(b.dataset.name)));
$$("[data-go]").forEach(a => a.addEventListener("click", ev => { ev.preventDefault(); jumpTo(KINDS[a.dataset.go].en); }));

// 经历一行行滑进来
const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } }), { rootMargin: "0px 0px -8% 0px" });
$$(".row, .rise").forEach(r => io.observe(r));

// ══════════════ 经历：悬停预览 / 点击展开 ══════════════
const CAN_HOVER = matchMedia("(hover: hover)").matches;   // 手机点一下也会触发“悬停”，不理它
const peek = $("#peek"), peekImg = $("img", peek);
$$(".row").forEach(row => {
  const id = +row.dataset.id, e = ENTRIES.find(x => x.id === id);
  const head = $(".row-head", row);
  const img = e.files.find(f => f.image);
  head.addEventListener("mouseenter", () => {
    if (!CAN_HOVER) return;
    hoverId = id;
    if (img && !row.classList.contains("open")) { peekImg.src = img.path; peek.classList.add("show"); }
  });
  head.addEventListener("mouseleave", () => { hoverId = null; peek.classList.remove("show"); });
  // 预览图跟着鼠标，但不越过日期那一栏（日期一直看得见）
  head.addEventListener("mousemove", ev => {
    const limit = $(".side", row).getBoundingClientRect().left - 110;
    peek.style.left = Math.min(ev.clientX + 120, limit) + "px"; peek.style.top = ev.clientY - 10 + "px";
  });
  head.addEventListener("click", () => { peek.classList.remove("show"); select(row.classList.contains("open") ? null : id); });
});

function select(id, far = false) {
  $$(".row.open").forEach(r => {
    const head = $(".row-head", r);
    if ($(".row-body", r).contains(document.activeElement)) head.focus({ preventScroll: true });   // 焦点在要收起的内容里：退回标题
    r.classList.remove("open"); head.setAttribute("aria-expanded", "false");
  });
  selId = id; selT = 0;
  const e = ENTRIES.find(x => x.id === id);
  selRel = e ? e.rel.map(r => ({ e: ENTRIES[r.id - 1], why: r.why })) : [];   // 编号从 1 连续排，直接当下标
  if (!e) { setHash(""); return; }
  const row = $(`#exp-${e.no}`);
  row.classList.add("open"); $(".row-head", row).setAttribute("aria-expanded", "true");
  setHash(`#exp-${e.no}`);   // 网址带上这一条，方便单独分享
  animateTo(() => revealY(row, far), { dur: far ? 1100 : 800 });
}
// 展开一行后滚到哪：能不动就不动；放不下时只滚到刚好放下，而且尽量让这一组的大标题留在屏幕上。
// 从别处跳过来（far = true）时，这一行可能在屏幕外，就以“标题在顶上”为起点
function revealY(row, far) {
  const vh = innerHeight, max = document.documentElement.scrollHeight - vh;
  const topGap = innerWidth < 900 ? vh * .46 : vh * .08;          // 手机顶部被星图那一条挡住
  const head = $(".row-head", row), inner = $(".inner", row);
  const rowTop = docTop(row), rowBottom = rowTop + head.offsetHeight + inner.scrollHeight;   // 按展开后的高度算
  const headY = docTop($(".gh", row.closest(".group"))) - topGap;
  const minY = rowBottom - vh * (innerWidth < 900 ? .98 : .92);        // 再往上，这一行的底就看不到
  const maxY = rowTop - topGap;             // 再往下，这一行的头就被盖住
  let y = far ? headY : scrollY;
  y = Math.min(Math.max(y, minY), maxY);
  return clamp(y, 0, max);
}
// 改网址里的 #锚点，不新增历史记录（有的打开方式不允许，失败就算了）
function setHash(h) {
  try { history.replaceState(null, "", h || location.href.split("#")[0]); } catch (err) { /* 忽略 */ }
}

// ══════════════ 点星图上的星 → 列表滚到那一行并展开 ══════════════
function starAt(x, y) {
  let best = null, bd = F.mobile ? 26 : 16;              // 手指粗，手机上放宽一点
  for (const e of ENTRIES) {
    if (zoomK > .5 && e.kind !== activeKind && !selRel.some(r => r.e === e)) continue;   // 淡进背景的星不响应
    const P = starPos(e), d = Math.hypot(P.x - x, P.y - y);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
const inChart = ev => document.body.classList.contains("atlas-on") && !ev.target.closest(".row, a, button, #lightbox")
  && (F.mobile ? ev.clientY < H * .44 : ev.clientX < F.clipX);
let chartHover = false;     // 当前的 hoverId 是不是从星图上来的（列表的悬停自己管）
addEventListener("mousemove", ev => {
  if (!F || !CAN_HOVER) return;
  const e = inChart(ev) ? starAt(ev.clientX, ev.clientY) : null;
  if (e) { hoverId = e.id; chartHover = true; }
  else if (chartHover) { hoverId = null; chartHover = false; }
  document.body.style.cursor = e ? "pointer" : "";
});
addEventListener("click", ev => {
  if (!F || !inChart(ev)) return;
  const e = starAt(ev.clientX, ev.clientY);
  if (e) select(e.id === selId ? null : e.id, true);
});

// ══════════════ 大图浏览 ══════════════
const lb = $("#lightbox");
let lbFrom = null;          // 从哪张图打开的，关掉后焦点还回去
// 监听链接而不是图片：键盘选中后按回车也能打开
$$(".fig:not(.doc) a").forEach(a => a.addEventListener("click", ev => {
  if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;     // 按住 Ctrl 点：照常在新标签页打开原图
  ev.preventDefault(); ev.stopPropagation();
  const img = $("img", a);
  lbFrom = a;
  $("img", lb).src = img.src; $(".cap", lb).textContent = img.dataset.cap + "　　ESC / CLICK TO CLOSE";
  lb.classList.add("show");
  lb.focus({ preventScroll: true });
}));
function closeLightbox() {
  lb.classList.remove("show");
  if (lbFrom) lbFrom.focus({ preventScroll: true });
  lbFrom = null;
}
lb.addEventListener("click", closeLightbox);

// ══════════════ 动画模式开关（左上角 MOTION: FULL / QUICK） ══════════════
const motionBtn = $("#motion");
function showMotion() {
  document.documentElement.classList.toggle("quick", quick);
  $("b", motionBtn).textContent = quick ? "QUICK" : "FULL";
  $("span", againBtn).textContent = quick ? "BACK TO START" : "HOLD TO RETURN";   // 完整模式：长按、上拉给流星蓄力
}
motionBtn.addEventListener("click", () => {
  quick = !quick;
  try { localStorage.setItem(MOTION_KEY, quick ? "quick" : "full"); } catch (err) { /* 浏览器不让存：只在这一页有效 */ }
  charge = 0; holding = 0;
  showMotion();
  if (quick) skipIntro();
  else if (scrollY < 4) { fastIntro = false; introStart = performance.now(); }    // 在首屏切到完整：重播一遍开场，马上看得到区别
});
showMotion();

// ══════════════ 启动 ══════════════
// 大标题字号按栏宽收一收：COMPETITIONS 这种长词在窄一点的屏幕上会顶出去
const atlasEl = $("#atlas");
function fitHeads() {
  const cs = getComputedStyle(atlasEl);
  const colW = atlasEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  $$(".intro h2, .gh-en").forEach(el => {
    el.style.fontSize = "";
    const w = el.getBoundingClientRect().width, avail = colW - (el.classList.contains("gh-en") ? 0 : 4);
    if (w > avail) el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * avail / w + "px";
  });
}
function start() {
  history.scrollRestoration = "manual";
  scrollTo(0, 0);
  addEventListener("resize", () => { fitHeads(); resize(); onScroll(); });
  fitHeads();
  resize();
  onScroll();
  introStart = performance.now();
  if (introSeen() || quick) skipIntro();
  // 从 3D 星图点“返回主页”回来（#atlas）：回到星图开篇，不用从首屏重新翻
  if (location.hash === "#atlas" && ENTRIES.length) {
    skipIntro(); setHash("");
    scrollTo(0, mainStops().find(s => s.name === "ATLAS").y);
    onScroll();
  }
  // 网址里带着 #exp-07 打开时：跳过开场，直接滚到那一条并展开
  if (/^#exp-\d+$/.test(location.hash)) {
    const e = ENTRIES.find(x => x.no === location.hash.slice(5));
    if (e) { skipIntro(); setTimeout(() => select(e.id, true), 80); }
  }
  requestAnimationFrame(frame);
}
// 名字是画在画布上的，要等英文字体加载好再排版；字体出问题时最多等 1.5 秒
let started = false;
const go1 = () => { if (!started) { started = true; start(); } };
document.fonts.load(`700 100px "Site Display"`).then(go1, go1);
setTimeout(go1, 1500);
})();
