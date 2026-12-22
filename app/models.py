"""数据模型。

- Entry      条目：一段经历或一项荣誉（项目、实习、奖项、证书……）
- Skill      技能标签，和条目多对多
- Attachment 证明文件，属于某个条目；entry_id 为空表示还在“待归类”
- EntryLink  条目之间的关联（比如奖项来自某个项目）
- KindEvolution 大类在星图里的进化路线（恒星、行星……），选定后不变
- Profile    个人主页的资料（姓名、简介、头像、联系方式），只有一行
- PublishState 个人网站的发布设置（仓库地址）和上次发布的内容快照，只有一行

经历和证明文件都有 visibility（公开 / 私密），决定能不能出现在个人网站上，规则见 app/visibility.py。
"""
import re
from dataclasses import dataclass
from datetime import datetime
from typing import Optional

from pydantic import NaiveDatetime
from sqlmodel import Field, Relationship, SQLModel


@dataclass(frozen=True)
class Kind:
    label: str
    color: str
    needs_proof: bool = False    # 通常应该有证明文件（证书、奖状、录用通知……）
    needs_numbers: bool = False  # 通常应该写可量化的成果
    needs_skills: bool = False   # 通常应该关联技能标签


# 条目类型：key 存进数据库，Kind 决定显示和完整度检查规则
ENTRY_KINDS: dict[str, Kind] = {
    "education": Kind("教育经历", "#4f7cff", needs_proof=True),
    "internship": Kind("实习/工作", "#12a594", needs_numbers=True, needs_skills=True),
    "project": Kind("项目经历", "#8e4ec6", needs_numbers=True, needs_skills=True),
    "competition": Kind("竞赛", "#e5484d", needs_proof=True),
    "award": Kind("奖项荣誉", "#e28a00", needs_proof=True),
    "certificate": Kind("证书资格", "#0090ff", needs_proof=True),
    "research": Kind("科研/论文", "#d6409f", needs_proof=True, needs_skills=True),
    "campus": Kind("校园活动", "#30a46c", needs_numbers=True),
    "volunteer": Kind("志愿公益", "#a0682a"),
    "other": Kind("其他", "#8b8d98"),
}


def kind_of(key: str) -> Kind:
    return ENTRY_KINDS.get(key, ENTRY_KINDS["other"])


# 代表作：用户自己标出的“最有含金量”的经历，限量才珍贵。星图里每条代表作有一种专属特效
FEATURED_MAX = 5


@dataclass(frozen=True)
class FeaturedStyle:
    name: str
    icon: str
    desc: str   # 选特效面板里的一句话说明


# key 存进数据库；星图的 graph.js 里 FEATURED_FX 有同名的特效函数，预览图在 static/featured/<key>.png
FEATURED_STYLES: dict[str, FeaturedStyle] = {
    "crown": FeaturedStyle("星冠", "👑", "头顶一圈金色光点，像王冠"),
    "spotlight": FeaturedStyle("聚光灯", "🔦", "一束光从上方打下来，脚下是舞台光环"),
    "wings": FeaturedStyle("光之翼", "🪽", "两侧展开半透明的光翼，缓慢扇动"),
    "comet": FeaturedStyle("彗尾", "☄️", "身后拖着一条飘动的发光尾迹"),
    "infinity": FeaturedStyle("无限轨迹", "♾️", "一个光点沿 ∞ 字不停描画"),
    "fireworks": FeaturedStyle("礼花", "🎆", "每隔几秒升起一朵小烟花"),
    "stardust": FeaturedStyle("升腾星屑", "✨", "金色星屑缓缓上升、消散"),
    "heartbeat": FeaturedStyle("心跳", "💓", "两下一组的金色光圈脉冲"),
}
# 设为代表作时默认用的特效：按类型推荐，之后可以在详情页换
DEFAULT_FEATURED_STYLE = {
    "competition": "crown", "award": "crown",
    "project": "spotlight", "internship": "spotlight",
    "education": "wings", "research": "infinity", "certificate": "stardust",
    "campus": "fireworks", "volunteer": "heartbeat", "other": "comet",
}


def default_featured_style(kind: str) -> str:
    return DEFAULT_FEATURED_STYLE.get(kind, "crown")


# 公开 / 私密：存在 Entry.visibility 和 Attachment.visibility 里
VIS_DEFAULT = ""          # 默认：不公开，也不算私密
VIS_PUBLIC = "public"     # 公开：会出现在个人网站上
VIS_PRIVATE = "private"   # 私密：放在私密文件夹里，要公开或移出必须二次确认

# 文件名里有这些词，上传时自动放进私密文件夹（不分大小写）
SENSITIVE_WORDS = (
    "身份证", "护照", "户口", "银行卡", "银行流水", "学生证", "社保", "医保", "驾驶证", "驾照",
    "签证", "通行证", "结婚证", "体检", "病历", "合同", "工资", "薪资", "收入证明",
    "id card", "idcard", "passport",
)


def sensitive_word(name: str) -> str:
    """文件名像敏感资料就返回命中的词，否则返回空字符串。"""
    lower = name.lower()
    return next((w for w in SENSITIVE_WORDS if w in lower), "")


@dataclass(frozen=True)
class SkillCategory:
    label: str
    color: str  # 星图里技能节点的颜色


# 技能类别：空字符串表示未分类
SKILL_CATEGORIES: dict[str, SkillCategory] = {
    "tech": SkillCategory("技术", "#5ee7ff"),
    "tool": SkillCategory("工具", "#6fe3b0"),
    "language": SkillCategory("语言", "#b9a6ff"),
    "soft": SkillCategory("软技能", "#ff9ec4"),
    "": SkillCategory("未分类", "#9fd3e0"),
}


def skill_category(key: str) -> SkillCategory:
    return SKILL_CATEGORIES.get(key, SKILL_CATEGORIES[""])


# 条目关联的关系类型：(从“起点”条目看的说法, 从“终点”条目看的说法)
RELATIONS: dict[str, tuple[str, str]] = {
    "produced": ("产出", "来自"),      # 项目 产出 奖项；奖项 来自 项目
    "during": ("期间", "期间于"),      # 本科 期间 参加了社团；社团 期间于 本科
    "related": ("相关", "相关"),
}


def split_lines(text: str) -> list[str]:
    """成果要点：一行一条，去掉行首的项目符号和空行。"""
    return [line.strip(" -•\t") for line in text.splitlines() if line.strip(" -•\t")]


class EntrySkillLink(SQLModel, table=True):
    entry_id: int = Field(foreign_key="entry.id", primary_key=True)
    skill_id: int = Field(foreign_key="skill.id", primary_key=True)


class Skill(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True)
    category: str = ""
    name_en: str = ""      # 英文名，个人网站上用；不填就显示 name

    entries: list["Entry"] = Relationship(back_populates="skills", link_model=EntrySkillLink)


class Entry(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    kind: str = Field(default="other", index=True)
    title: str
    org: str = ""          # 机构：学校 / 公司 / 主办方 / 颁发单位
    role: str = ""         # 角色、职位或名次
    level: str = ""        # 级别：国家级 / 省级 / 校级……
    start: str = ""        # 开始时间（或获得时间），格式 YYYY-MM
    end: str = ""          # 结束时间，空表示单个时间点，"now" 表示至今
    description: str = ""  # 原始描述，随手写的话
    highlights: str = ""   # 成果要点，一行一条
    featured: bool = False      # 代表作（最多 FEATURED_MAX 条）
    featured_style: str = ""    # 代表作的星图特效，FEATURED_STYLES 的 key；取消代表作后保留，再设回来还是它
    visibility: str = ""        # VIS_DEFAULT / VIS_PUBLIC / VIS_PRIVATE
    # 英文版（选填）：个人网站优先显示，没填的显示上面的中文（见 app/english.py）
    title_en: str = ""
    org_en: str = ""
    role_en: str = ""
    description_en: str = ""
    highlights_en: str = ""
    created_at: NaiveDatetime = Field(default_factory=datetime.now)
    updated_at: NaiveDatetime = Field(default_factory=datetime.now)

    skills: list[Skill] = Relationship(back_populates="entries", link_model=EntrySkillLink)
    attachments: list["Attachment"] = Relationship(back_populates="entry")

    def period_text(self) -> str:
        def fmt(v: str) -> str:
            return "至今" if v == "now" else v.replace("-", ".")

        if not self.start:
            return "时间未填"
        if self.end and self.end != self.start:
            return f"{fmt(self.start)} – {fmt(self.end)}"
        return fmt(self.start)

    def highlight_lines(self) -> list[str]:
        return split_lines(self.highlights)


class EntryLink(SQLModel, table=True):
    """条目之间的关联，有方向：from_id --relation--> to_id。"""
    id: Optional[int] = Field(default=None, primary_key=True)
    from_id: int = Field(foreign_key="entry.id", index=True)
    to_id: int = Field(foreign_key="entry.id", index=True)
    relation: str = "related"  # RELATIONS 的 key
    created_at: NaiveDatetime = Field(default_factory=datetime.now)


class KindEvolution(SQLModel, table=True):
    """大类的进化路线：第一次升到 Lv3 时随机选定（见 levels.py 的 EVOLUTION_PATHS），之后不再改变。"""
    kind: str = Field(primary_key=True)  # ENTRY_KINDS 的 key
    path: str                            # EVOLUTION_PATHS 的 key
    chosen_at: NaiveDatetime = Field(default_factory=datetime.now)


class Attachment(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    entry_id: Optional[int] = Field(default=None, foreign_key="entry.id", index=True)
    original_name: str
    stored_path: str               # 相对 vault 目录的路径
    sha256: str = Field(index=True, unique=True)  # 用内容哈希去重：同一个文件只存一份
    mime: str = ""
    size: int = 0
    visibility: str = ""           # VIS_DEFAULT / VIS_PUBLIC / VIS_PRIVATE；公开还要求所属经历也公开
    created_at: NaiveDatetime = Field(default_factory=datetime.now)

    entry: Optional[Entry] = Relationship(back_populates="attachments")

    @property
    def is_private(self) -> bool:
        """自己是私密的，或者所属经历是私密的（私密经历的文件都按私密处理）。"""
        return self.visibility == VIS_PRIVATE or (self.entry is not None and self.entry.visibility == VIS_PRIVATE)

    @property
    def is_image(self) -> bool:
        return self.mime.startswith("image/")

    @property
    def is_pdf(self) -> bool:
        return self.mime == "application/pdf"

    @property
    def ext(self) -> str:
        return self.original_name.rsplit(".", 1)[-1].upper() if "." in self.original_name else "FILE"


# 个人网站首屏的状态标签：key → (设置页里的说明, 网站上显示的英文)。空字符串表示不显示
PROFILE_STATUSES: dict[str, tuple[str, str]] = {
    "open": ("正在找工作 / 实习", "OPEN TO WORK"),
    "employed": ("在职", "EMPLOYED"),
    "studying": ("在读", "STUDYING"),
}


class Profile(SQLModel, table=True):
    """个人主页的资料，全部会公开显示在个人网站上。只有一行（id=1）；新表由 create_all 自动建。"""
    id: Optional[int] = Field(default=1, primary_key=True)
    name: str = ""       # 姓名，网站标题
    headline: str = ""   # 一句话介绍，比如“软件工程大三 · 后端方向”
    bio: str = ""        # 简介，可以多行
    bio_en: str = ""     # 英文简介，网站优先显示；不填就显示 bio
    email: str = ""
    links: str = ""      # 一行一个：名称 | 网址
    avatar: str = ""     # 头像文件名（在 data/profile/ 里），空表示没有头像
    # 网站首屏用的英文（2026-12 新设计）
    name_en: str = ""      # 英文名，首屏的大字，比如 XIAOMING ZHANG；不填就用中文名
    headline_en: str = ""  # 英文副标题，写在名字上方，比如 SOFTWARE ENGINEERING · YEAR 3
    status: str = ""       # 状态标签，PROFILE_STATUSES 的 key；空表示不显示
    status_text: str = ""  # 英文状态句，跟在状态标签后面逐字打出来，比如 Seeking a 2027 summer backend internship
    updated_at: NaiveDatetime = Field(default_factory=datetime.now)

    def status_label(self) -> str:
        """网站上显示的状态标签（英文），没选就是空。"""
        return PROFILE_STATUSES[self.status][1] if self.status in PROFILE_STATUSES else ""

    def link_items(self) -> list[tuple[str, str]]:
        """把 links 解析成 [(名称, 网址)]。网址没写 http 的自动补上 https://；其他协议（比如 javascript:）直接丢掉。"""
        items = []
        for line in self.links.splitlines():
            name, _, url = line.partition("|") if "|" in line else ("", "", line)
            name, url = name.strip(), url.strip()
            if not url:
                continue
            if not re.match(r"[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)", url):  # 没写协议（“域名:端口”不算协议）
                url = "https://" + url
            if not url.lower().startswith(("http://", "https://")):
                continue
            items.append((name or url.split("://", 1)[1].rstrip("/"), url))
        return items


class PublishState(SQLModel, table=True):
    """个人网站的发布设置和上次发布的内容快照（见 app/publish.py）。只有一行（id=1）；新表由 create_all 自动建。"""
    id: Optional[int] = Field(default=1, primary_key=True)
    repo_url: str = ""                  # 推送到哪个仓库，比如 https://github.com/用户名/用户名.github.io.git
    branch: str = "main"
    last_snapshot: str = ""             # 上次发布的内容摘要（JSON），用来列出这次改了什么
    last_published_at: Optional[NaiveDatetime] = None
