"""条目：首页列表、快速记录、新建、编辑、删除。"""
import random
import re
from collections import Counter
from datetime import datetime
from itertools import groupby
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Request
from sqlmodel import Session, func, select

from app import vault
from app.completeness import check_entry
from app.dates import read_month
from app.db import get_session
from app.models import (ENTRY_KINDS, FEATURED_MAX, FEATURED_STYLES, VIS_PRIVATE, Attachment, Entry, Skill,
                        default_featured_style)
from app.orgs import group_orgs
from app.routes.links import LINK_CHOICES, delete_links_of, links_of
from app.web import back_to, get_or_404, inbox_files_query, redirect, save_form_files, sort_entries, templates

router = APIRouter()

_SKILL_SPLIT = re.compile(r"[,，、;；\n]+")


def parse_skill_names(text: str) -> list[str]:
    names, seen = [], set()
    for part in _SKILL_SPLIT.split(text):
        name = part.strip()
        if name and name.lower() not in seen:
            seen.add(name.lower())
            names.append(name)
    return names


def set_skills(session: Session, entry: Entry, names: list[str]) -> None:
    skills = []
    for name in names:
        skill = session.exec(select(Skill).where(func.lower(Skill.name) == name.lower())).first()
        skills.append(skill or Skill(name=name))
    entry.skills = skills


def matches(entry: Entry, query: str) -> bool:
    """关键词搜索：空格分隔的每个词都要出现在条目的某个字段里。"""
    haystack = " ".join([
        entry.title, entry.org, entry.role, entry.level, entry.description, entry.highlights,
        *(getattr(entry, field) for field in ENGLISH_FIELDS),
        *(f"{s.name} {s.name_en}" for s in entry.skills),
        *(a.original_name for a in entry.attachments),
    ]).lower()
    return all(word in haystack for word in query.lower().split())


ENGLISH_FIELDS = ("title_en", "org_en", "role_en", "description_en", "highlights_en")


def apply_form(entry: Entry, form) -> list[str]:
    """把编辑表单的字段写进条目，返回要提示用户的问题（比如看不懂的时间）。"""
    problems: list[str] = []
    entry.kind = form.get("kind") if form.get("kind") in ENTRY_KINDS else "other"
    entry.title = form.get("title", "").strip() or "未命名条目"
    entry.org = form.get("org", "").strip()
    entry.role = form.get("role", "").strip()
    entry.level = form.get("level", "").strip()
    entry.start = read_month(form.get("start", ""), entry.start, problems)
    entry.end = "now" if form.get("ongoing") or form.get("end") == "now" else read_month(form.get("end", ""), entry.end, problems)
    entry.description = form.get("description", "").strip()
    entry.highlights = form.get("highlights", "").strip()
    for field in ENGLISH_FIELDS:
        if field in form:   # 没带英文栏的提交（比如别处的小表单）不清掉已经填好的英文
            setattr(entry, field, form[field].strip())
    entry.updated_at = datetime.now()
    return problems


@router.get("/")
def index(request: Request, q: str = "", kind: str = "", year: str = "", skill: str = "",
          todo: bool = False, featured: bool = False,
          session: Session = Depends(get_session)):
    all_entries = list(session.exec(select(Entry)).all())

    # 数据量是几百条级别，直接在 Python 里筛选，简单直观
    shown = all_entries
    if kind:
        shown = [e for e in shown if e.kind == kind]
    if year:
        shown = [e for e in shown if e.start.startswith(year)]
    if skill:
        shown = [e for e in shown if any(s.name == skill for s in e.skills)]
    if q.strip():
        shown = [e for e in shown if matches(e, q)]
    if todo:
        shown = [e for e in shown if check_entry(e)]
    if featured:
        shown = [e for e in shown if e.featured]
    shown = sort_entries(shown)

    groups = [(y, list(items)) for y, items in groupby(shown, key=lambda e: e.start[:4] or "未注明时间")]
    skills = [s for s in session.exec(select(Skill).order_by(Skill.name)).all() if s.entries]

    # 类型那一行：全部、代表作、有经历的类型。点了换类型，保留搜索、年份等其他筛选
    kept = {"q": q, "year": year, "skill": skill, "todo": "1" if todo else ""}

    def tab(label: str, count: int, active: bool, **own) -> dict:
        query = urlencode({k: v for k, v in {**own, **kept}.items() if v})
        return {"label": label, "count": count, "active": active, "url": f"/?{query}" if query else "/"}

    per_kind = Counter(e.kind for e in all_entries)
    featured_count = sum(1 for e in all_entries if e.featured)
    tabs = [tab("全部", len(all_entries), not kind and not featured)]
    if featured_count or featured:
        tabs.append(tab("★ 代表作", featured_count, featured, featured="1"))
    tabs += [tab(k.label, per_kind[key], kind == key, kind=key)
             for key, k in ENTRY_KINDS.items() if per_kind[key] or kind == key]

    return templates.TemplateResponse(request, "index.html", {
        "nav": "entries",
        "entries": shown,
        "groups": groups,
        "total": len(all_entries),
        "todo_count": sum(1 for e in all_entries if check_entry(e)),
        "tabs": tabs,
        "years": sorted({e.start[:4] for e in all_entries if e.start}, reverse=True),
        "skills": skills,
        "q": q, "kind": kind, "year": year, "skill": skill, "todo": todo, "featured": featured,
        "filtering": bool(q or kind or year or skill or todo or featured),
    })


@router.post("/entries/quick")
async def quick_add(request: Request, session: Session = Depends(get_session)):
    """快速记录：只要标题，其余都可以以后再补。"""
    form = await request.form()
    kind = form.get("kind")
    problems: list[str] = []
    entry = Entry(
        kind=kind if kind in ENTRY_KINDS else "other",
        title=form.get("title", "").strip() or "未命名条目",
        start=read_month(form.get("start", ""), "", problems),
        description=form.get("note", "").strip(),
    )
    session.add(entry)
    session.flush()  # 先拿到 entry.id，文件归档要用
    file_msg = await save_form_files(session, form, entry)
    session.commit()
    return redirect("/", "，".join([f"已记录「{entry.title}」", *problems] + ([file_msg] if file_msg else [])))


@router.get("/entries/new")
def new_form(request: Request, session: Session = Depends(get_session)):
    return templates.TemplateResponse(request, "entry_form.html", {
        "nav": "entries",
        "entry": Entry(title="", kind=request.query_params.get("kind", "project")),
        "skill_text": "",
        "all_skills": session.exec(select(Skill).order_by(Skill.name)).all(),
        "all_orgs": sorted(group_orgs(session.exec(select(Entry)).all())),
    })


@router.post("/entries/new")
async def create(request: Request, session: Session = Depends(get_session)):
    form = await request.form()
    entry = Entry(title="")
    problems = apply_form(entry, form)
    set_skills(session, entry, parse_skill_names(form.get("skills", "")))
    session.add(entry)
    session.flush()
    file_msg = await save_form_files(session, form, entry)
    session.commit()
    return redirect("/", "，".join([f"已保存「{entry.title}」", *problems] + ([file_msg] if file_msg else [])))


@router.get("/entries/{entry_id}")
def detail(request: Request, entry_id: int, session: Session = Depends(get_session)):
    entry = get_or_404(session, Entry, entry_id)
    inbox_files = session.exec(inbox_files_query().order_by(Attachment.created_at.desc())).all()
    others = [e for e in sort_entries(list(session.exec(select(Entry)).all())) if e.id != entry_id]
    return templates.TemplateResponse(request, "entry_detail.html", {
        "nav": "entries", "entry": entry, "issues": check_entry(entry), "inbox_files": inbox_files,
        "links": links_of(session, entry_id), "link_choices": LINK_CHOICES, "other_entries": others,
    })


@router.get("/entries/{entry_id}/edit")
def edit_form(request: Request, entry_id: int, session: Session = Depends(get_session)):
    entry = get_or_404(session, Entry, entry_id)
    return templates.TemplateResponse(request, "entry_form.html", {
        "nav": "entries",
        "entry": entry,
        "skill_text": "、".join(s.name for s in entry.skills),
        "all_skills": session.exec(select(Skill).order_by(Skill.name)).all(),
        "all_orgs": sorted(group_orgs(session.exec(select(Entry)).all())),
    })


@router.post("/entries/{entry_id}/edit")
async def update(request: Request, entry_id: int, session: Session = Depends(get_session)):
    entry = get_or_404(session, Entry, entry_id)
    form = await request.form()
    problems = apply_form(entry, form)
    set_skills(session, entry, parse_skill_names(form.get("skills", "")))
    # 标题、时间、类型改了，已有的证明文件跟着移动、改名
    moved = sum(vault.organize(att) for att in entry.attachments)
    file_msg = await save_form_files(session, form, entry)
    session.commit()
    vault.prune_empty_dirs()
    parts = [f"已保存「{entry.title}」", *problems] + ([f"{moved} 个文件已按新信息重新整理"] if moved else []) + ([file_msg] if file_msg else [])
    return redirect("/", "，".join(parts))


@router.post("/entries/{entry_id}/feature")
async def toggle_featured(request: Request, entry_id: int, session: Session = Depends(get_session)):
    """设为 / 取消代表作。代表作限量 FEATURED_MAX 条，满了要先取消一条。"""
    form = await request.form()
    entry = get_or_404(session, Entry, entry_id)
    here = back_to(form, f"/entries/{entry_id}")
    if entry.featured:
        entry.featured = False
        msg = f"「{entry.title}」不再是代表作"
    else:
        count = session.exec(select(func.count()).select_from(Entry).where(Entry.featured == True)).one()  # noqa: E712
        if count >= FEATURED_MAX:
            return redirect(here, f"代表作最多 {FEATURED_MAX} 条，先取消一条再设")
        entry.featured = True
        # 以前设过就沿用原来的特效，否则按类型推荐一个
        entry.featured_style = entry.featured_style or default_featured_style(entry.kind)
        msg = f"「{entry.title}」设为代表作 🏅"
    session.commit()
    return redirect(here, msg)


@router.post("/entries/{entry_id}/feature-style")
async def set_featured_style(request: Request, entry_id: int, session: Session = Depends(get_session)):
    """换代表作的星图特效。style 是 FEATURED_STYLES 的 key，或者 random（随机换一个不一样的）。"""
    form = await request.form()
    entry = get_or_404(session, Entry, entry_id)
    here = back_to(form, f"/entries/{entry_id}")
    style = form.get("style", "")
    if style == "random":
        current = entry.featured_style or default_featured_style(entry.kind)
        style = random.choice([k for k in FEATURED_STYLES if k != current])
    if style not in FEATURED_STYLES:
        return redirect(here, "没有这个特效")
    entry.featured_style = style
    session.commit()
    s = FEATURED_STYLES[style]
    return redirect(here, f"星图特效换成了 {s.icon} {s.name}")


@router.post("/entries/{entry_id}/delete")
def delete(entry_id: int, session: Session = Depends(get_session)):
    """删除条目。它的证明文件不会删，而是放回“待归类”；私密的放进私密文件夹。"""
    entry = get_or_404(session, Entry, entry_id)
    title = entry.title
    files = list(entry.attachments)
    for att in files:
        vault.assign(att, None)
    locked = sum(att.visibility == VIS_PRIVATE for att in files)
    moved = len(files) - locked
    entry.skills = []
    delete_links_of(session, entry_id)
    session.delete(entry)
    session.commit()
    vault.prune_empty_dirs()
    msg = f"已删除「{title}」" + (f"，{moved} 个文件已放回待归类" if moved else "")
    msg += f"，{locked} 个私密文件已放进私密文件夹" if locked else ""
    return redirect("/", msg)
