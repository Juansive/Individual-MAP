"""个人网站生成：把公开的内容渲染成一个静态网站（纯 HTML + CSS，不依赖任何外部网址）。

流程：collect() 从数据库挑出能公开的内容 → render() 生成 {相对路径: 文件内容} → write() 写到 data/site/。
只会用到：个人资料、visibility 为公开的经历、公开经历下公开的证明文件，以及这些经历的技能。
私密的、不公开的东西一概不碰；证明文件在网站里改名成 files/f<编号>.<扩展名>，显示成“Proof 1”“Proof 2”，
不带原文件名和存放路径；图片（包括头像）里的定位、拍摄时间等附带信息会先去掉（app/clean.py）。

星图访客模式：starmap.html（只读星图，首页用 iframe 嵌进去）+ data/graph.json（只含公开经历）。
graph.json 由星图接口的 build_graph() 生成后再“消毒”：去掉本地链接、待完善、升级提示，
卫星里的文件名换成只算公开文件（原来的卫星会带上所有证明文件的原始文件名）。

生成出来的网站不要手改：每次生成都会按素材库的内容覆盖（.git 文件夹保留，发布时要用）。
"""
import json
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlmodel import Session, select

from app import clean, sharecard, vault
from app.english import (ENTRY_LEVEL_EN, FEATURED_EN, KIND_EN, KIND_LEVEL_EN, LEVEL_EN, PATH_EN, RELATION_EN, SKILL_EN,
                         has_chinese, kind_level_name, kind_title, pick)
from app.config import PROFILE_DIR, SITE_DIR, STATIC_DIR, TEMPLATES_DIR
from app.dates import year_of
from app.levels import MAX_SATELLITES, STAR_SKILL_MIN, entry_growth
from app.models import (ENTRY_KINDS, RELATIONS, SKILL_CATEGORIES, VIS_PUBLIC, Entry, EntryLink, KindEvolution,
                        Profile, default_featured_style, kind_of, skill_category, split_lines)
from app.orgs import org_names

SITE_TEMPLATES = TEMPLATES_DIR / "site"
SITE_STATIC = STATIC_DIR / "site"
# 星图访客模式要用到的应用静态文件：网站里的路径 → 应用里的文件
GRAPH_ASSETS = {
    "assets/graph-lib.js": STATIC_DIR / "vendor" / "graph-lib.js",
    "assets/ships.js": STATIC_DIR / "vendor" / "ships.js",
    "assets/graph.js": STATIC_DIR / "graph.js",
    "assets/graph.css": STATIC_DIR / "graph.css",
}
KEEP = {".git"}  # 重新生成时保留的东西
SITE_LOCK = threading.RLock()  # 改 data/site/ 里的文件时要拿着它，预览和发布不会互相打断
MAX_RELATED = 6  # 网站星图上，选中一条经历时最多连几条弧线（再多就看不清了）


@dataclass
class SiteFile:
    """网站里的一个证明文件。"""
    path: str        # 网站里的相对路径，比如 files/f12.png
    name: str        # 网站上显示的名字：Proof 1、Proof 2……（原文件名里可能有学号、手机号，不公开）
    is_image: bool
    source: Path     # 本地真实文件
    original: str    # 原文件名，只在本地的发布清单上用
    sha256: str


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
    graph: dict                              # 访客模式星图的数据（已消毒）
    built_at: datetime
    base_url: str = ""                       # 网站的完整网址（从发布地址推算），分享卡片要用；还没填发布地址时为空


def public_entries(session: Session) -> list[Entry]:
    entries = session.exec(select(Entry).where(Entry.visibility == VIS_PUBLIC)).all()
    return sorted(entries, key=lambda e: (e.start or "", e.id), reverse=True)


def collect(session: Session) -> SiteData:
    from app import publish  # publish 会导入本模块，放在这里避免循环导入

    profile = session.get(Profile, 1) or Profile(id=1)
    items = []
    for e in public_entries(session):
        files = []
        for att in sorted(e.attachments, key=lambda a: a.id):
            src = vault.file_path(att)
            if att.visibility != VIS_PUBLIC or not src.exists():
                continue
            ext = src.suffix.lower()
            if not re.fullmatch(r"\.[a-z0-9]{1,5}", ext):
                ext = ""  # 不像扩展名（比如“某某.13800000000”），也不带出去
            files.append(SiteFile(f"files/f{att.id}{ext}", f"Proof {len(files) + 1}", att.is_image, src,
                                  att.original_name, att.sha256))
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
            name = pick(s, "name")
            counts[(s.category, name)] = counts.get((s.category, name), 0) + 1
    skills = []
    for cat in SKILL_CATEGORIES:
        names = sorted(((n, c) for (k, n), c in counts.items() if k == cat), key=lambda x: (-x[1], x[0]))
        if names:
            skills.append((skill_category(cat), names))

    return SiteData(profile=profile, entries=items, featured=[it for it in items if it.entry.featured],
                    sections=sections, skills=skills, graph=graph_data(session, profile, items),
                    built_at=datetime.now(), base_url=publish.site_url(publish.get_state(session).repo_url))


def page_data(data: SiteData) -> dict:
    """新页面（site.js）要用的全部数据，生成时以 JSON 写进 index.html。只含公开的内容。

    经历按类型分组排好（顺序和 data.sections 一致），编号全站连续，和列表里的编号一致。
    成长等级 lv 是用完整的经历算的（和星图一致），只是一个 1~5 的数，不会带出不公开的内容。
    """
    p = data.profile
    kinds, entries = [], []
    orgs = org_names(it.entry for it in data.entries)
    numbers = {}  # 星图节点 id（entry:数据库id）→ 网站上的编号
    for kind_key, (kind, group) in zip(_section_keys(data), data.sections):
        kinds.append({"key": kind_key, "cn": kind.label, "en": KIND_EN.get(kind_key, "OTHERS"),
                      "color": kind.color, "count": len(group)})
        for it in group:
            e = it.entry
            style = (e.featured_style or default_featured_style(e.kind)) if e.featured else ""
            no = len(entries) + 1
            numbers[f"entry:{e.id}"] = no
            entries.append({
                "id": no, "no": f"{no:02d}", "kind": kind_key,
                "title": pick(e, "title"), "org": orgs.get(e.org, e.org), "role": pick(e, "role"),
                "level": LEVEL_EN.get(e.level, e.level),
                "start": e.start, "end": e.end, "date": _date_en(e.start, e.end),
                "lv": entry_growth(e).level,
                "fx": style, "fxName": FEATURED_EN.get(style, ""),
                "desc": pick(e, "description"), "points": split_lines(pick(e, "highlights")),
                "skills": [pick(s, "name") for s in e.skills],
                "files": [{"path": f.path, "name": f.name, "image": f.is_image} for f in it.files],
            })
    links = [(numbers[l["source"]], numbers[l["target"]], l["outLabel"], l["inLabel"])
             for l in data.graph["links"] if l["type"] == "relation"]
    for e in entries:
        e["rel"] = _related(e, entries, links)
    starts = {y for e in entries if (y := year_of(e["start"]))}
    # 邮箱拆成两半，页面上用脚本拼起来，不让爬虫直接从源码里抓到完整地址
    local, _, domain = p.email.partition("@")
    return {
        "profile": {
            "name": p.name, "nameEn": pick(p, "name"), "headlineEn": p.headline_en,
            "status": p.status_label(), "statusText": p.status_text,
            "email": [local, domain] if domain else [],
            "links": [{"name": n, "url": u} for n, u in p.link_items()],
        },
        "kinds": kinds,
        "entries": entries,
        "about": _split_bio(pick(p, "bio")),
        "skills": [{"cn": cat.label, "en": SKILL_EN[key], "items": [{"name": n, "count": c} for n, c in names]}
                   for key, cat in SKILL_CATEGORIES.items() for c2, names in data.skills if c2 is cat],
        # 开篇页和结尾跑马灯上的数字：有几年的经历、从哪年开始、用到多少技能、几条代表作
        "stats": {"years": len(starts), "since": min(starts, default=data.built_at.year),
                  "skills": len({n for e in entries for n in e["skills"]}),
                  "featured": sum(1 for e in entries if e["fx"])},
        "year": data.built_at.year,
        "updated": data.built_at.strftime("%Y-%m-%d"),
    }


def _clip(text: str) -> str:
    """星图信息卡里的描述：中文 120 字、英文 260 个字符以内，超出的截断（英文不截断在单词中间）。"""
    limit = 120 if has_chinese(text) else 260
    if len(text) <= limit:
        return text
    cut = text[:limit]
    return (cut if has_chinese(text) else cut.rsplit(" ", 1)[0]) + "…"


def _split_bio(bio: str) -> dict:
    """简介拆成两部分：第一句用大字当引言，其余用正文字号。"""
    bio = bio.strip()
    m = re.match(r"(.+?(?:[。！？!?]+[”’』」]?|\.(?=\s)|(?=\n)|$))", bio)
    lead = m.group(1).strip() if m else ""
    width = sum(2 if has_chinese(c) else 1 for c in lead)   # 一个汉字约等于两个字母宽
    return {"lead": lead, "long": width > 96, "rest": bio[m.end():].strip() if m else ""}


def _related(entry: dict, entries: list[dict], links: list[tuple]) -> list[dict]:
    """和这条经历相关的其他公开经历：[{id: 编号, why: 弧线上写的字}]，最多 MAX_RELATED 条。

    手动连的关联排最前，其次是同一个机构，最后是有共同技能的（共同技能多的在前）。
    """
    found: dict[int, str] = {}
    for source, target, out_label, in_label in links:
        if source == entry["id"]:
            found.setdefault(target, out_label)
        elif target == entry["id"]:
            found.setdefault(source, in_label)
    others = [o for o in entries if o["id"] != entry["id"]]
    for o in others:
        if entry["org"] and o["org"] == entry["org"]:
            found.setdefault(o["id"], entry["org"])
    shared = [(o["id"], [s for s in entry["skills"] if s in o["skills"]]) for o in others]
    for other_id, names in sorted(shared, key=lambda x: -len(x[1])):
        if names:
            found.setdefault(other_id, names[0])
    return [{"id": i, "why": why} for i, why in list(found.items())[:MAX_RELATED]]


def _date_en(start: str, end: str) -> str:
    """列表里的时间：2024.09 — NOW；单个时间点只写一个；没填时间就空着。"""
    if not start:
        return ""
    if not end or end == start:
        return start.replace("-", ".")
    return f"{start.replace('-', '.')} — {'NOW' if end == 'now' else end.replace('-', '.')}"


def _section_keys(data: SiteData) -> list[str]:
    """data.sections 每一组对应的类型 key（Kind 本身不带 key）。"""
    return [it_list[0].entry.kind if it_list[0].entry.kind in ENTRY_KINDS else "other"
            for _, it_list in data.sections]


def graph_data(session: Session, profile: Profile, items: list[SiteEntry]) -> dict:
    """访客模式星图的数据：只有公开经历，去掉一切只该自己看的东西。"""
    from app.routes.graph import build_graph  # 放在这里导入，避免和路由模块循环导入

    entries = [it.entry for it in items]
    ids = {e.id for e in entries}
    links = [l for l in session.exec(select(EntryLink)).all() if l.from_id in ids and l.to_id in ids]
    # 进化路线只读已有的记录，生成网站不掷骰子、不改数据库
    paths = {row.kind: row.path for row in session.exec(select(KindEvolution)).all()}
    data = build_graph(entries, links, paths)

    by_id = {f"entry:{it.entry.id}": it for it in items}
    orgs = org_names(entries)
    skill_names = {s.name: pick(s, "name") for e in entries for s in e.skills}
    for node in data["nodes"]:
        node.pop("url", None)
        node.pop("visibility", None)
        if "nextSteps" in node:
            node["nextSteps"] = []
        if node["type"] == "me":
            node["label"] = pick(profile, "name") or "Me"
        if node["type"] == "kind":
            node["label"] = kind_title(node["kind"])
            node["growthName"] = kind_level_name(node["growth"], node["path"])
            node["pathName"] = PATH_EN[node["path"]][0] if node["path"] in PATH_EN else ""
        if node["type"] == "org":
            node["label"] = orgs.get(node["label"], node["label"])
        if node["type"] == "skill":
            node["label"] = skill_names.get(node["label"], node["label"])
            node["categoryLabel"] = SKILL_EN.get(node["category"], "OTHERS").capitalize()
        it = by_id.get(node["id"])
        if it is not None:
            node["issues"] = []
            node["files"] = len(it.files)
            e = it.entry
            points = split_lines(pick(e, "highlights"))
            node.update({
                "label": pick(e, "title"), "org": orgs.get(e.org, e.org), "role": pick(e, "role"),
                "level": LEVEL_EN.get(e.level, e.level), "kindLabel": kind_title(node["kind"]),
                "period": _date_en(e.start, e.end), "skills": [pick(s, "name") for s in e.skills],
                "highlights": points[:2], "description": _clip(pick(e, "description")),
                "growthName": ENTRY_LEVEL_EN[node["growth"]],
                "featuredName": FEATURED_EN.get(node["featuredStyle"], ""),
            })
            # 卫星（Lv3 起才有）：换成公开的文件 + 成果要点，不带其他文件的原始文件名
            if node["satellites"]:
                sats = [{"type": "file", "label": f.name} for f in it.files]
                sats += [{"type": "highlight", "label": h} for h in points]
                node["satellites"] = sats[:MAX_SATELLITES]
    # 关联的说法、等级和进化路线的名字也换成英文
    relation_en = {zh: RELATION_EN[key] for key, zh in RELATIONS.items()}
    for link in data["links"]:
        if link["type"] == "relation":
            link["outLabel"], link["inLabel"] = relation_en[(link["outLabel"], link["inLabel"])]
    for table, names in (("entry", ENTRY_LEVEL_EN), ("kind", KIND_LEVEL_EN)):
        for row in data["levels"][table]:
            row["name"] = names[row["level"]]
    for path in data["levels"]["paths"]:
        path["name"] = PATH_EN[path["key"]][0]
    return data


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
        out[avatar] = clean.clean((PROFILE_DIR / profile.avatar).read_bytes())[0]

    env = _env()
    page = page_data(data)
    html = env.get_template("index.html").render(
        site=data, profile=profile, avatar=avatar, links=profile.link_items(), page=page,
        base_url=data.base_url,
        has_map=any(n["type"] == "entry" for n in data.graph["nodes"]),
    )
    out["index.html"] = html.encode("utf-8")
    out["assets/card.png"] = sharecard.draw_card(page)
    from app.routes.graph import ORG_COLOR
    out["starmap.html"] = env.get_template("starmap.html").render(
        name=pick(profile, "name"), kinds=[(key, kind_title(key), k.color) for key, k in ENTRY_KINDS.items()],
        skill_categories=[(key, SKILL_EN[key].capitalize(), c.color) for key, c in SKILL_CATEGORIES.items()],
        org_color=ORG_COLOR, star_min=STAR_SKILL_MIN,
    ).encode("utf-8")
    out["data/graph.json"] = json.dumps(data.graph, ensure_ascii=False).encode("utf-8")
    for rel, src in GRAPH_ASSETS.items():
        out[rel] = src.read_bytes()
    for path in sorted(SITE_STATIC.rglob("*")):
        if path.is_file():
            out["assets/" + path.relative_to(SITE_STATIC).as_posix()] = path.read_bytes()
    for it in data.entries:
        for f in it.files:
            out[f.path] = clean.clean(f.source.read_bytes(), f.source.suffix)[0]
    out[".nojekyll"] = b""  # 告诉 GitHub Pages 原样发布，不要用 Jekyll 处理
    return out


def _delete(path: Path) -> None:
    """删除不再需要的文件。浏览器正在读它时 Windows 不让删，稍等再试；还是删不掉就报错，免得撤下的文件又被发布出去。"""
    for _ in range(20):
        try:
            return path.unlink(missing_ok=True)
        except PermissionError:
            time.sleep(0.1)
    path.unlink(missing_ok=True)


def write(files: dict[str, bytes], out_dir: Path = SITE_DIR) -> None:
    """把网站写到 out_dir，写完后里面正好是这些文件（保留 .git）。

    只动有变化的文件，不先清空：几个预览同时打开时，正在读的文件不会突然消失。
    """
    with SITE_LOCK:
        for rel, content in files.items():
            path = out_dir / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.is_file() or path.read_bytes() != content:
                path.write_bytes(content)
        old = [p for p in out_dir.rglob("*") if p.relative_to(out_dir).parts[0] not in KEEP]
        for path in sorted(old, key=lambda p: len(p.parts), reverse=True):  # 先文件后文件夹
            if path.is_dir():
                if not any(path.iterdir()):
                    path.rmdir()
            elif path.relative_to(out_dir).as_posix() not in files:
                _delete(path)


def build(session: Session, out_dir: Path = SITE_DIR) -> SiteData:
    data = collect(session)
    write(render(data), out_dir)
    return data
