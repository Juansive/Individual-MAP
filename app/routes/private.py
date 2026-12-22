"""私密文件夹，以及经历、证明文件的“公开 / 私密”设置（规则见 app/visibility.py）。"""
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from sqlmodel import Session, select

from app import vault, visibility
from app.db import get_session
from app.models import VIS_PRIVATE, Attachment, Entry, sensitive_word
from app.web import back_to, get_or_404, redirect, save_form_files, sort_entries, templates

router = APIRouter()


@router.get("/private")
def private_folder(request: Request, scan: bool = False, session: Session = Depends(get_session)):
    files = session.exec(
        select(Attachment).where(Attachment.visibility == VIS_PRIVATE).order_by(Attachment.created_at.desc())
    ).all()
    entries = sort_entries(list(session.exec(select(Entry).where(Entry.visibility == VIS_PRIVATE)).all()))
    # “扫描已有文件”：还不是私密、但文件名像敏感资料的
    suspects = []
    if scan:
        suspects = [(att, sensitive_word(att.original_name)) for att in session.exec(select(Attachment)).all()
                    if not att.is_private and sensitive_word(att.original_name)]
    return templates.TemplateResponse(request, "private.html", {
        "nav": "private",
        "loose_files": [f for f in files if f.entry_id is None],
        "entry_files": [f for f in files if f.entry_id is not None],
        "entries": entries,
        "scan": scan,
        "suspects": suspects,
    })


@router.post("/private/upload")
async def upload(request: Request, session: Session = Depends(get_session)):
    msg = await save_form_files(session, await request.form(), None, private=True)
    session.commit()
    return redirect("/private", msg or "没有选择文件")


@router.post("/private/lock-files")
async def lock_files(request: Request, session: Session = Depends(get_session)):
    """扫描结果里勾选的文件一起放进私密文件夹。"""
    form = await request.form()
    count = 0
    for att_id in form.getlist("att_id"):
        att = session.get(Attachment, int(att_id))
        if att is not None and visibility.set_file(att, VIS_PRIVATE).ok:
            count += 1
    session.commit()
    return redirect("/private", f"{count} 个文件已放进私密文件夹" if count else "没有勾选文件")


def _respond(request: Request, form, result: visibility.Result, default_url: str, value: str):
    """页面表单提交就跳回原页面并显示提示；星图用 fetch 提交（Accept: application/json）就返回 JSON。"""
    if "application/json" in request.headers.get("accept", ""):
        return JSONResponse({"ok": result.ok, "msg": result.msg, "needConfirm": result.need_confirm,
                             "visibility": value if result.ok else None})
    return redirect(back_to(form, default_url), result.msg)


@router.post("/entries/{entry_id}/visibility")
async def set_entry_visibility(request: Request, entry_id: int, session: Session = Depends(get_session)):
    form = await request.form()
    entry = get_or_404(session, Entry, entry_id)
    value = form.get("value", "")
    result = visibility.set_entry(entry, value, confirmed=form.get("confirm") == "1")
    session.commit()
    return _respond(request, form, result, f"/entries/{entry_id}", value)


@router.post("/files/{att_id}/visibility")
async def set_file_visibility(request: Request, att_id: int, session: Session = Depends(get_session)):
    form = await request.form()
    att = get_or_404(session, Attachment, att_id)
    value = form.get("value", "")
    result = visibility.set_file(att, value, confirmed=form.get("confirm") == "1")
    session.commit()
    if result.ok:
        vault.prune_empty_dirs()
    return _respond(request, form, result, "/private", value)
