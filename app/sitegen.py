"""个人网站生成：把公开的内容渲染成一个静态网站（纯 HTML + CSS，不依赖任何外部网址）。

流程：collect() 从数据库挑出能公开的内容 → render() 生成 {相对路径: 文件内容} → write() 写到 data/site/。
只会用到：个人资料、visibility 为公开的经历、公开经历下公开的证明文件，以及这些经历的技能。
私密的、不公开的东西一概不碰；证明文件在网站里改名成 files/f<编号>.<扩展名>，不带原来的存放路径。

生成出来的网站不要手改：每次生成都会整个覆盖（.git 文件夹保留，发布时要用）。
"""
import shutil
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlmodel import Session, select

from app import vault
from app.config import PROFILE_DIR, SITE_DIR, STATIC_DIR, TEMPLATES_DIR
from app.models import (ENTRY_KINDS, SKILL_CATEGORIES, VIS_PUBLIC, Attachment, Entry, Profile, kind_of,
                        skill_category)

SITE_TEMPLATES = TEMPLATES_DIR / "site"
SITE_STATIC = STATIC_DIR / "site"
KEEP = {".git"}  # 重新生成时保留的东西


@dataclass
class SiteFile:
    """网站里的一个证明文件。"""
    path: str        # 网站里的相对路径，比如 files/f12.png
    name: str        # 显示的名字（原文件名去掉扩展名）
    is_image: bool
    source: Path     # 本地真实文件


@dataclass
class SiteEntry:
    entry: Entry
    files: list[SiteFile] = field(default_factory=list)

    @property
    def kind(self):
        return kind_of(self.entry.kind)


@dataclass
class SiteData:
    profile: Profile
    entries: list[SiteEntry]                 # 全部公开经历，时间倒序
    featured: list[SiteEntry]                # 其中的代表作
    sections: list[tuple]                    # [(Kind, [SiteEntry])]，按 ENTRY_KINDS 的顺序
    skills: list[tuple]                      # [(类别, [(技能名, 用到几次)])]
    built_at: datetime


def public_entries(session: Session) -> list[Entry]:
    entries = session.exec(select(Entry).where(Entry.visibility == VIS_PUBLIC)).all()
    return sorted(entries, key=lambda e: (e.start or "", e.id), reverse=True)


def collect(session: Session) -> SiteData:
    profile = session.get(Profile, 1) or Profile(id=1)
    items = []
    for e in public_entries(session):
        files = []
        for att in sorted(e.attachments, key=lambda a: a.id):
            src = vault.file_path(att)
            if att.visibility != VIS_PUBLIC or not src.exists():
                continue
            files.append(SiteFile(f"files/f{att.id}{src.suffix.lower()}", Path(att.original_name).stem,
                                  att.is_image, src))
        items.append(SiteEntry(e, files))

    order = list(ENTRY_KINDS)
    sections = []
    for key in order:
        group = [it for it in items if it.entry.kind == key]
        if group:
            sections.append((kind_of(key), group))
    # 不在已知类型里的（理论上没有）归到“其他”
    stray = [it for it in items if it.entry.kind not in order]
    if stray:
        sections.append((kind_of("other"), stray))

    # 技能：只算公开经历用到的，按类别分组、用得多的在前
    counts: dict[tuple[str, str], int] = {}
    for it in items:
        for s in it.entry.skills:
            counts[(s.category, s.name)] = counts.get((s.category, s.name), 0) + 1
    skills = []
    for cat in SKILL_CATEGORIES:
        names = sorted(((n, c) for (k, n), c in counts.items() if k == cat), key=lambda x: (-x[1], x[0]))
        if names:
            skills.append((skill_category(cat), names))

    return SiteData(profile=profile, entries=items, featured=[it for it in items if it.entry.featured],
                    sections=sections, skills=skills, built_at=datetime.now())


def _env() -> Environment:
    env = Environment(loader=FileSystemLoader(SITE_TEMPLATES), autoescape=select_autoescape(["html"]),
                      trim_blocks=True, lstrip_blocks=True)
    return env


def render(data: SiteData) -> dict[str, bytes]:
    """生成整个网站：{相对路径: 内容}。不写磁盘，方便测试和以后比较“这次发布改了什么”。"""
    profile = data.profile
    avatar = ""
    out: dict[str, bytes] = {}
    if profile.avatar and (PROFILE_DIR / profile.avatar).exists():
        avatar = "assets/avatar" + Path(profile.avatar).suffix.lower()
        out[avatar] = (PROFILE_DIR / profile.avatar).read_bytes()

    html = _env().get_template("index.html").render(
        site=data, profile=profile, avatar=avatar, links=profile.link_items(),
    )
    out["index.html"] = html.encode("utf-8")
    for path in sorted(SITE_STATIC.rglob("*")):
        if path.is_file():
            out["assets/" + path.relative_to(SITE_STATIC).as_posix()] = path.read_bytes()
    for it in data.entries:
        for f in it.files:
            out[f.path] = f.source.read_bytes()
    out[".nojekyll"] = b""  # 告诉 GitHub Pages 原样发布，不要用 Jekyll 处理
    return out


def write(files: dict[str, bytes], out_dir: Path = SITE_DIR) -> None:
    """把网站写到 out_dir：先清空（保留 .git），再写入全部文件。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    for child in out_dir.iterdir():
        if child.name in KEEP:
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()
    for rel, content in files.items():
        path = out_dir / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


def build(session: Session, out_dir: Path = SITE_DIR) -> SiteData:
    data = collect(session)
    write(render(data), out_dir)
    return data
