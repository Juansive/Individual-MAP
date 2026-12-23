"""机构管理：统一写法、填英文名、合并。机构只是经历上的文字，所以这里改的是相关经历的“机构”一栏。"""
from fastapi import APIRouter, Depends, Request
from sqlmodel import Session, select

from app.db import get_session
from app.english import has_chinese
from app.models import Entry
from app.orgs import english_name, group_orgs, org_key
from app.web import redirect, templates

router = APIRouter()


def load_groups(session: Session) -> dict[str, list[Entry]]:
    return group_orgs(session.exec(select(Entry).order_by(Entry.id)).all())


@router.get("/orgs")
def orgs_page(request: Request, session: Session = Depends(get_session)):
    orgs = [{"name": name, "name_en": english_name(group), "entries": group,
             "others": sorted({e.org for e in group} - {name})}
            for name, group in load_groups(session).items()]
    orgs.sort(key=lambda o: (-len(o["entries"]), o["name"].lower()))
    return templates.TemplateResponse(request, "orgs.html", {"nav": "skills", "orgs": orgs})


@router.post("/orgs/update")
async def update_org(request: Request, session: Session = Depends(get_session)):
    """改名、填英文名，这家机构的所有经历一起改。"""
    form = await request.form()
    groups = load_groups(session)
    group = groups.pop(form.get("org", ""), None)
    name, name_en = form.get("name", "").strip(), form.get("name_en", "").strip()
    if not group:
        return redirect("/orgs", "没找到这家机构，可能刚刚改过名")
    if not name:
        return redirect("/orgs", "机构名不能为空")
    # 和别家重名时不直接合并，免得手滑把两家并在一起
    for other, others in groups.items():
        if org_key(name) in {org_key(e.org) for e in others}:
            return redirect("/orgs", f"已经有「{other}」了；要合成一家，请用右边的“合并到”")
    for entry in group:
        entry.org, entry.org_en = name, name_en
    session.commit()
    return redirect("/orgs", f"已保存「{name}」（{len(group)} 条经历）")


@router.post("/orgs/merge")
async def merge_org(request: Request, session: Session = Depends(get_session)):
    """把一家的经历都改成另一家的名字。"""
    form = await request.form()
    groups = load_groups(session)
    old, target = form.get("org", ""), form.get("target", "")
    if old not in groups or target not in groups or old == target:
        return redirect("/orgs", "请选择要合并到的机构")
    # 英文名别跟着丢了；英文写法并到中文名下时，它自己就是英文名
    name_en = english_name(groups[target]) or english_name(groups[old])
    if not name_en and has_chinese(target) and not has_chinese(old):
        name_en = old
    for entry in groups[old] + groups[target]:
        entry.org, entry.org_en = target, name_en
    session.commit()
    return redirect("/orgs", f"已把「{old}」合并到「{target}」（改了 {len(groups[old])} 条经历）")
