"""证明文件：查看、上传到条目、归类、删除、在资源管理器（Mac 是访达）中显示。"""
import os
import subprocess
import sys
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session

from app import vault
from app.db import get_session
from app.models import VIS_PRIVATE, Attachment, Entry
from app.web import back_to, file_response, get_or_404, redirect, save_form_files

router = APIRouter()


@router.get("/files/{att_id}")
def view_file(att_id: int, session: Session = Depends(get_session)):
    att = get_or_404(session, Attachment, att_id)
    path = vault.file_path(att)
    if not path.exists():
        raise HTTPException(404, "文件不在原来的位置了。到「导出与备份」点「整理全部文件」，可以按内容找回")
    return file_response(path, att.original_name, att.mime)


@router.post("/entries/{entry_id}/files")
async def upload_to_entry(request: Request, entry_id: int, session: Session = Depends(get_session)):
    entry = get_or_404(session, Entry, entry_id)
    msg = await save_form_files(session, await request.form(), entry)
    session.commit()
    return redirect(f"/entries/{entry_id}", msg or "没有选择文件")


@router.post("/files/{att_id}/assign")
async def assign(request: Request, att_id: int, session: Session = Depends(get_session)):
    """把文件归到某个条目；entry_id 为空则放回待归类。"""
    form = await request.form()
    att = get_or_404(session, Attachment, att_id)
    entry = get_or_404(session, Entry, int(form["entry_id"])) if form.get("entry_id") else None
    vault.assign(att, entry)
    session.commit()
    private = att.visibility == VIS_PRIVATE
    if entry:
        msg = f"「{att.original_name}」已归到「{entry.title}」" + ("，仍是私密" if private else "")
    else:
        msg = f"「{att.original_name}」已放回{'私密文件夹' if private else '待归类'}"
    return redirect(back_to(form), msg)


@router.post("/files/{att_id}/new-entry")
def new_entry_from_file(att_id: int, session: Session = Depends(get_session)):
    """用一个待归类的文件直接新建条目，然后去编辑页补全信息。"""
    att = get_or_404(session, Attachment, att_id)
    entry = Entry(kind="award", title=Path(att.original_name).stem)
    session.add(entry)
    session.flush()
    vault.assign(att, entry)
    session.commit()
    return redirect(f"/entries/{entry.id}/edit", "已用这个文件新建条目，请补全信息")


@router.post("/files/{att_id}/delete")
async def delete_file(request: Request, att_id: int, session: Session = Depends(get_session)):
    form = await request.form()
    att = get_or_404(session, Attachment, att_id)
    name = att.original_name
    vault.trash(session, att)
    session.commit()
    return redirect(back_to(form), f"「{name}」已移到 data/trash")


@router.post("/files/{att_id}/reveal")
async def reveal(request: Request, att_id: int, session: Session = Depends(get_session)):
    """在资源管理器（Mac 是访达）里定位到这个文件。"""
    form = await request.form()
    att = get_or_404(session, Attachment, att_id)
    path = vault.file_path(att)
    if os.name == "nt" and path.exists():
        subprocess.Popen(["explorer", "/select,", str(path)])
    elif sys.platform == "darwin" and path.exists():
        subprocess.Popen(["open", "-R", str(path)])
    return redirect(back_to(form))
