# Individual Map · 个人素材库

**获奖、证书、项目、实习……写简历时一搜就有，证明文件一点就开。** 再把这些经历画成一张会成长的 3D 星图：写得越完整，星星越亮；积累越多，星系越大。挑出想公开的，一键生成**个人网站**发布到 GitHub Pages。

![星图总览](docs/images/graph-overview.jpg)

- **本地运行**：数据只存在你自己电脑上（SQLite + 普通文件夹）；只有你标了“公开”、并在发布时确认过的内容才会出现在个人网站上
- **纯 Python 后端**：FastAPI + Jinja2，不需要 Node；3D 库已打包在项目里，离线可用

> 本页截图用的是一位虚构同学的示例数据。

---

## 🔍 找东西，一步到位

<table>
<tr>
<td width="50%"><img src="docs/images/search.jpg" alt="搜索"></td>
<td width="50%"><img src="docs/images/detail.png" alt="条目详情"></td>
</tr>
<tr>
<td><b>一搜就有</b>：标题、机构、描述、技能、文件名，出现过就能搜到；还能按类型、年份、技能筛选，按年份排好</td>
<td><b>证明文件跟着经历走</b>：证书、奖状、录用通知就挂在旁边，点开就是原件；还能记下“这个奖来自哪个项目”</td>
</tr>
<tr>
<td><img src="docs/images/inbox.png" alt="待归类"></td>
<td>

```
data/vault/
├─ 2023/
│  ├─ 竞赛/2023-09_大学生数学建模竞赛_获奖证书.svg
│  └─ 奖项荣誉/2023-11_一等学业奖学金_奖学金证书.svg
├─ 2025/
│  └─ 科研_论文/2025-12_多模态检索论文_录用通知.svg
└─ _待归类/
   └─ 扫描件_001.svg
```

</td>
</tr>
<tr>
<td><b>先丢进来再说</b>：散落在电脑、微信、邮箱里的证书截图，先一股脑丢进“待归类”，内容相同的文件只存一份，有空再归到经历上</td>
<td><b>脱离软件也能找</b>：文件自动按 <code>年份/类型/</code> 改名归档，就是普通文件夹，直接在资源管理器里也能翻</td>
</tr>
</table>

还有这些小帮手：

- **🏅 代表作**：给最有含金量的几条经历打上标记（最多 5 条），可以只看代表作，导出时排在最前，星图里还有专属特效（见下文）

- **完整度提示**：缺时间、缺证明文件、成果没量化……用橙色标签标出来，可以“只看待完善”
- **技能和机构管理**：统一名字、合并重复的；同一家机构只差空格、大小写的写法，星图和网站上会自动归到一起
- **导出与备份**：一键导出 Markdown（可以直接贴给 AI 写简历）；数据库 + 全部文件打包成 zip；启动时自动做数据库快照

---

## ✦ 星图

整个素材库是一张 3D 神经网络：**我（中心）→ 类型分支 → 每条经历 ↔ 技能 / 机构**。悬停看详情，单击飞过去，每隔几秒还有一道信号从“我”出发传向某条经历。

<table>
<tr>
<td width="50%"><img src="docs/images/graph-tooltip.png" alt="悬停信息卡"></td>
<td width="50%"><img src="docs/images/graph-immersive.jpg" alt="沉浸模式"></td>
</tr>
<tr>
<td><b>悬停信息卡</b>：等级、进度条、所走的进化路线，以及“再补什么就能升级”</td>
<td><b>沉浸模式</b>：按 <kbd>H</kbd> 隐藏所有面板，只留星图慢慢自转，<kbd>Esc</kbd> 退出</td>
</tr>
</table>

- **连线开关**：默认“简洁”，只显示主干，悬停时才显示技能、机构、关联的连线，不再像蜘蛛网；也可以全部隐藏，只看星星
- **时间分层**：整张网压成星盘，经历落在各自年份的轨道上
- **拖动**：拖一颗星，相连的星会跟着走一点，松手后平滑回到原位
- **名字避让**：名字多的地方自动让开，“我”、大类和代表作优先显示，挤不下的先淡出
- **左栏抽屉**：图例和点亮面板可以点一下或拖一下收起来
- **低特效**：电脑卡时关掉辉光、浮尘、放电、星云和彩蛋

### 会动的星空

<img src="docs/images/graph-nebula.jpg" alt="星云">

- **星体漂浮**：每个大类带着自己的经历慢慢飘，每颗星还有一点自己的浮动；鼠标停上去就慢慢停下来
- **星云**：每次打开都重新抽，1~3 个大类会被星云裹住；挨得近的两类，还可能连成一整片大星云
- **银河**：背景里有一条很暗的银河和几片远景星云，每次打开形状都不一样
- **流星和彩蛋**：多看一会儿，会有流星划过，还有 7 种彩蛋轮流出现，全部出完一轮才会重复：

| <img src="docs/images/egg-whale.jpg" width="200" alt="星鲸"> | <img src="docs/images/egg-wormhole.jpg" width="200" alt="虫洞"> | <img src="docs/images/egg-astronaut.jpg" width="200" alt="宇航员"> | <img src="docs/images/egg-ship.jpg" width="200" alt="飞船"> |
|:---:|:---:|:---:|:---:|
| **星鲸**<br>慢慢游过去 | **虫洞**<br>飞船从里面钻出来 | **宇航员**<br>一边飘一边挥手 | **飞船**<br>三种，每次随机一艘 |

另外三种是长尾彗星、超新星和星座连线。等不及的话，打开 http://127.0.0.1:8765/graph?eggs ，它们会一个接一个地来。

### 每条经历的成长

每条经历写得越完整，星星的“排面”越大。每一级都要先满足上一级。

| <img src="docs/images/entry-1.png" width="120"> | <img src="docs/images/entry-2.png" width="120"> | <img src="docs/images/entry-3.png" width="120"> | <img src="docs/images/entry-4.png" width="120"> | <img src="docs/images/entry-5.png" width="120"> |
|:---:|:---:|:---:|:---:|:---:|
| **Lv1 星尘** | **Lv2 行星** | **Lv3 卫星行星** | **Lv4 光晕行星** | **Lv5 闪耀行星** |
| 只有标题 | 有时间和描述 | 有证明文件或成果要点<br>（每个一颗卫星） | 完整度检查全部通过<br>（柔和的金色光晕） | 2 条带数字的成果 + 2 个技能<br>或国家级 / 国际级<br>（偶尔一闪的十字星芒） |

橙色虚线圈表示“还缺东西”，补全后就会消失。被 4 条以上经历用到的**核心技能**，会套上一层缓慢旋转的晶体外壳：

<img src="docs/images/skill-core.png" width="160" alt="核心技能">

### 大类的进化分支

每个大类（教育、竞赛、项目……）的等级由下面所有经历累积而来，一共 8 级。Lv1 星云、Lv2 原恒星大家都一样，**升到 Lv3 时会分化出一条进化路线**，之后沿着这条路一直长到 Lv8：

<table>
<tr>
<th>路线</th><th>Lv3 起步</th><th>Lv5 成长</th><th>Lv8 满级</th>
</tr>
<tr>
<td><b>☀️ 恒星之路</b><br><sub>伴星恒星 → 光冕恒星 → 日珥恒星 → 日冕恒星 → 旋涡星系 → 璀璨星系</sub></td>
<td><img src="docs/images/path-star-3.png" width="170"></td>
<td><img src="docs/images/path-star-5.png" width="170"></td>
<td><img src="docs/images/path-star-8.png" width="170"></td>
</tr>
<tr>
<td><b>🪐 行星之路</b><br><sub>卫星群 → 环带行星 → 双环行星 → 环带卫星系 → 环带星系 → 王冠环系</sub></td>
<td><img src="docs/images/path-planet-3.png" width="170"></td>
<td><img src="docs/images/path-planet-5.png" width="170"></td>
<td><img src="docs/images/path-planet-8.png" width="170"></td>
</tr>
<tr>
<td><b>🌌 星云之路</b><br><sub>星云丝 → 星云团 → 脉冲星云 → 极光星云 → 星云海 → 超新星遗迹</sub></td>
<td><img src="docs/images/path-nebula-3.png" width="170"></td>
<td><img src="docs/images/path-nebula-5.png" width="170"></td>
<td><img src="docs/images/path-nebula-8.png" width="170"></td>
</tr>
<tr>
<td><b>⚫ 黑洞之路</b>（稀有）<br><sub>暗核 → 吸积黑洞 → 透镜黑洞 → 喷流黑洞 → 双喷流黑洞 → 类星体</sub></td>
<td><img src="docs/images/path-blackhole-3.png" width="170"></td>
<td><img src="docs/images/path-blackhole-5.png" width="170"></td>
<td><img src="docs/images/path-blackhole-8.png" width="170"></td>
</tr>
</table>

**走哪条路？** 由这个大类的数据倾向，再加一点运气决定：

| 路线 | 更容易走上这条路，如果这个大类…… |
|---|---|
| ☀️ 恒星 | 带数字的成果多（“发光发热”） |
| 🪐 行星 | 证明文件多（“证据环绕”） |
| 🌌 星云 | 技能标签和关联经历多（“连接弥散”） |
| ⚫ 黑洞 | 和数据无关，纯看运气：每次分叉 15%，没抽中下次 +10%，**最晚第 5 次分叉必出**（保底只保第一个） |

路线一旦选定就不再改变。**大类怎么升级**：每条经历按自己的等级计 1~5 点成长值，加起来对照这个大类的目标（教育 2 条、奖项 6 条……写满算满级），按进度 0 / 10 / 20 / 35 / 50 / 65 / 80 / 100% 分成 8 级，前面升得快、后面慢。

### 🏅 代表作

等级只看“写得全不全”，看不出“这件事有多牛”——这只有你自己知道。所以可以给最得意的经历打上 **代表作**（最多 5 条，限量才珍贵）。

<table>
<tr>
<td width="50%"><img src="docs/images/featured-crown.png" alt="星冠"></td>
<td width="50%"><img src="docs/images/featured-wings.png" alt="光之翼"></td>
</tr>
<tr>
<td colspan="2">在星图里，代表作的<b>名字一直亮着</b>（金色），有一根<b>金线连到“我”</b>，神经信号也更常传到它们身上。每条代表作还有一种<b>专属特效</b>——上面是 👑 星冠和 🪽 光之翼。</td>
</tr>
</table>

一共 8 种特效，设为代表作时按类型推荐一种，之后在详情页随时换（也可以点“随机换一个”）：

| <img src="app/static/featured/crown.png" width="110"> | <img src="app/static/featured/spotlight.png" width="110"> | <img src="app/static/featured/wings.png" width="110"> | <img src="app/static/featured/comet.png" width="110"> |
|:---:|:---:|:---:|:---:|
| **👑 星冠**<br><sub>头顶一圈金色光点<br>默认：竞赛、奖项</sub> | **🔦 聚光灯**<br><sub>光从上方打下，脚下舞台光环<br>默认：项目、实习</sub> | **🪽 光之翼**<br><sub>两侧光翼缓慢扇动<br>默认：教育</sub> | **☄️ 彗尾**<br><sub>身后飘着一条发光尾迹<br>默认：其他</sub> |
| <img src="app/static/featured/infinity.png" width="110"> | <img src="app/static/featured/fireworks.png" width="110"> | <img src="app/static/featured/stardust.png" width="110"> | <img src="app/static/featured/heartbeat.png" width="110"> |
| **♾️ 无限轨迹**<br><sub>光点沿 ∞ 字不停描画<br>默认：科研</sub> | **🎆 礼花**<br><sub>每隔几秒升起一朵小烟花<br>默认：校园活动</sub> | **✨ 升腾星屑**<br><sub>金色星屑缓缓上升<br>默认：证书</sub> | **💓 心跳**<br><sub>两下一组的金色光圈<br>默认：志愿</sub> |

<img src="docs/images/featured-picker.png" width="350" alt="选特效"><br>
<sub>详情页里点「更换」展开，点一下就换特效</sub>

<img src="docs/images/featured-cards.png" width="560" alt="只看代表作"><br>
<sub>素材库里代表作的标题后面有一颗 ★，点「★ 代表作」就只看它们</sub>

### 点亮进度与庆祝

<img src="docs/images/graph-panel.png" width="200" align="right" alt="点亮进度">

- **点亮进度**：像收集图鉴，每一级有多少星星达到；点击就飞过去
- **离升级最近**：提示下一步补哪条经历最划算
- **进化路线图鉴**：已发现几条路线，没发现的是问号
- **升级庆祝**：下次打开星图时，升级的星星会放一次烟花；大类分叉时提示“踏上了恒星之路”，抽中黑洞还有“✦ 稀有进化！”

<br clear="right">

---

## 🌐 一键生成个人网站

不用写代码，也不用再填一遍：**挑出想公开的经历，点一下，就从素材库生成一个完整的个人网站**；再点一下，发布到 GitHub Pages，免费，有自己的网址。以后改了经历，重新发布一次，网站就跟着更新。

> **填资料** → **选公开内容** → **生成并预览** → **看清单** → **发布**

<table>
<tr>
<td width="50%"><img src="docs/images/site-hero.jpg" alt="首屏"></td>
<td width="50%"><img src="docs/images/site-atlas.jpg" alt="年轮星图"></td>
</tr>
<tr>
<td><b>首屏</b>：流星划进来，撞出你的大字名字，下面是状态（比如 OPEN TO WORK）和一句介绍</td>
<td><b>年轮星图</b>：往下滑，名字散成一张星图。一年一圈，每种经历一个扇区，每颗星是一段经历</td>
</tr>
<tr>
<td><img src="docs/images/site-entry.jpg" alt="经历列表"></td>
<td><img src="docs/images/site-starmap.jpg" alt="访客 3D 星图"></td>
</tr>
<tr>
<td><b>经历列表</b>：翻到哪一类，星图就转到哪一类；点星星或点列表，展开详情和证明文件</td>
<td><b>3D 星图</b>：访客点 ENTER 3D 就能进来转着看，只能看、不能改，也只有你公开的内容</td>
</tr>
</table>

后面还有关于我、技能和联系方式。生成时顺带做好的：

- **英文版**：网站界面是英文，类型、级别这些固定的词自动换成英文；标题、描述等可以在编辑页的「英文版」里填，没填的先显示中文
- **两种动画模式**：左上角 `MOTION` 切换。FULL 是完整的流星和转场；QUICK 翻页很快，没有开场，适合赶时间的人
- **分享卡片和图标**：把网址发到支持链接预览的地方，会带上这张自动画好的图：

<img src="docs/images/site-card.jpg" width="560" alt="分享卡片">

> 网站会跟随系统的“减少动画”设置，默认用 QUICK。如果看不到开场和流星，点左上角切到 FULL，或者检查一下 Windows「设置 → 辅助功能 → 视觉效果 → 动画效果」有没有打开。

**默认什么都不公开**，在经历详情页、星图的详情面板或「个人主页」的总览里逐条打开“公开”。证明文件要单独公开，而且它所属的经历要先公开。

### 🔒 私密文件夹

<img src="docs/images/site-private.jpg" width="560" alt="私密文件夹">

身份证、护照、合同这类资料放进私密文件夹，**永远不会出现在网站上**：

- 把文件或经历拖到顶部的「私密」上就放进去了
- 文件名像身份证、户口本、银行卡、合同的，上传时自动放进来；「扫描已有文件」能找出以前传的
- 私密的东西想公开、或者移出私密文件夹，都要再确认一次

### 发布清单：第二道保险

<img src="docs/images/site-publish.jpg" width="560" alt="发布清单">

发布前会列出这次**新公开**、**改过**和**撤下**的经历、文件和个人资料。内容里有身份证、合同这类词，或者像手机号的标红，必须逐条勾选才能发布。

- 照片里的 GPS 定位、拍摄时间等信息会自动去掉；PDF 里的作者姓名去不掉，清单上会提醒
- 网站上不显示原文件名，只写“Proof 1”“Proof 2”
- 撤下的内容在公开仓库的历史记录里仍能翻到，所以第一次公开前要看仔细

### 第一次发布

1. 在 GitHub 新建一个**公开**仓库，名字叫 `你的用户名.github.io`（网址就是 `https://你的用户名.github.io/`）。这个仓库只放生成的网站，不要用存代码的仓库
2. 打开「个人主页」，填好姓名、简介、头像，再把仓库地址填到“发布”里
3. 点「生成并预览网站 ↗」先在本地看一眼，然后「检查并发布 →」，看完清单确认
4. 第一次推送时 Windows 会弹窗让你登录 GitHub（Git Credential Manager）；程序不保存任何密码或令牌。一两分钟后网站就更新了

需要电脑上装了 [Git](https://git-scm.com/)。网站是纯静态文件，生成在 `data/site/`，不要手改，下次发布会被覆盖。

---

## 快速开始

需要 Python 3.10+（开发时使用 3.12）。

Windows 下双击 `start.bat`：首次运行会自动创建虚拟环境并安装依赖，然后打开浏览器 http://127.0.0.1:8765 。

Mac 下双击 `start.command`，作用一样。第一次打开如果提示“无法验证开发者”，到「系统设置 → 隐私与安全性」往下翻，点「仍要打开」；提示没有权限的话，在终端进入本文件夹运行 `bash start.command`。

手动启动（Windows；Mac 把 `python` 换成 `python3`，`.venv\Scripts\python.exe` 换成 `.venv/bin/python`）：

```bash
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe run.py
```

## 数据存放

全部在 `data/` 目录（已在 `.gitignore` 中，不会提交）：

| 路径 | 内容 |
|---|---|
| `data/map.db` | 数据库（SQLite） |
| `data/vault/` | 证明文件，按 `年份/类型/` 整理 |
| `data/trash/` | 移除的文件先放这里，确认不要了再手动清理 |
| `data/backups/` | 手动导出的完整备份 zip |
| `data/backups/auto/` | 启动时自动做的数据库快照（数据有变化才做），保留最近 10 份 |
| `data/vault/_私密/` | 还没归到经历里的私密文件 |
| `data/profile/` | 个人网站的头像 |
| `data/site/` | 生成的个人网站（同时是推送用的 git 仓库），可以随时删掉重新生成 |

恢复数据库快照：先关掉程序，把快照复制成 `data/map.db`，再启动，然后到「导出与备份」点一次「整理全部文件」，快照之后改过名的证明文件会按内容自动找回。

恢复完整备份：先关掉程序，把现在的 `data/` 文件夹改个名字留着，再新建一个 `data/`，把 zip 里的 `map.db`、`vault`、`profile` 解压进去，然后启动。

升级数据库结构前程序也会自动先做一份快照。

设置环境变量 `IMAP_DATA_DIR` 可以换一个数据目录，用测试数据试新功能而不碰真实数据。

## 测试

```bash
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.venv\Scripts\python.exe -m pytest -q
```

测试自动使用临时数据目录，不会碰 `data/` 里的真实数据。

## 项目结构

```
app/
  main.py          FastAPI 应用入口，挂载静态文件和各路由
  config.py        路径与端口配置（IMAP_DATA_DIR）
  models.py        数据模型：条目、技能、证明文件、条目关联、大类进化路线；条目类型 ENTRY_KINDS
  db.py            数据库引擎与会话，启动时建表并执行升级
  migrations.py    数据库升级（改表结构时在这里追加升级函数）
  backup.py        自动快照与完整备份
  vault.py         文件归档：去重、命名、移动、回收
  completeness.py  完整度检查规则
  levels.py        成长等级与进化路线（星图用）
  visibility.py    公开 / 私密的规则（私密的东西改动要确认）
  sitegen.py       生成个人网站：只挑公开的内容，星图数据去掉私人信息
  english.py       个人网站用的中英对照，有英文用英文，没有就用中文
  sharecard.py     画网站的分享卡片和图标
  publish.py       发布：和上次发布比较出清单，git 提交并推送
  web.py           模板与路由共用的工具（跳转提示、上传保存、静态文件版本号）
  routes/          entries 条目 / links 关联 / files 文件 / inbox 待归类 / private 私密 / skills 技能 / graph 星图 / site 个人主页和发布 / export 导出备份
  templates/       页面模板（Jinja2）；templates/site/ 是个人网站的模板
  static/          style.css + app.js（素材库页面），graph.css + graph.js（星图，网站里的访客星图也用它），site/（个人网站的样式、脚本和字体）
  static/vendor/   打包好的 3d-force-graph + three.js
tests/             pytest 自动化测试
tools/graph-lib/   重新打包 3D 库的脚本（仅升级库时需要 Node）
docs/交接文档.md   开发交接文档：架构、实现要点、测试方法、已知问题、路线图
docs/images/       本页截图（示例数据）
run.py             启动入口（自动打开浏览器）
start.bat          Windows 一键启动
start.command      Mac 一键启动
```

## 路线图

1. ✅ 素材库：录入、文件归档、按年份的列表、搜索筛选、完整度提示、导出备份、关联经历、技能管理、自动快照
2. ✅ 3D 星图：成长等级、进化分支、代表作专属特效、点亮进度、连线开关、沉浸模式、星云、银河和彩蛋
3. ✅ 个人网站：公开 / 私密、私密文件夹、生成静态网站、年轮星图和访客 3D 星图、英文版、两种动画模式、分享卡片、一键发布到 GitHub Pages 和发布清单
4. ⏳ 桌面程序：打包成 Windows 程序，双击就能用
5. ⏳ AI 辅助录入：导入旧简历、识别证书照片、整理杂乱文字、推荐技能标签、改写为 STAR 格式
6. ⏳ 按岗位挑素材：粘贴 JD，自动挑出相关经历并生成定制的简历条目，同时在星图上点亮相关节点

## 技术栈

Python · FastAPI · SQLModel (SQLite) · Jinja2 · 原生 JavaScript · [3d-force-graph](https://github.com/vasturiano/3d-force-graph) · three.js
