"""页面渲染和路由共用的小工具。"""
import mimetypes
import re
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from markupsafe import Markup, escape
from sqlmodel import Session, func, select
from starlette.datastructures import FormData, UploadFile

from app import vault
from app.completeness import check_entry
from app.config import STATIC_DIR, TEMPLATES_DIR
from app.db import engine
from app.models import (ENTRY_KINDS, FEATURED_MAX, FEATURED_STYLES, VIS_DEFAULT, VIS_PRIVATE, VIS_PUBLIC, Attachment,
                        Entry, default_featured_style, kind_of, sensitive_word)


def inbox_files_query():
    """待归类的文件：没归到条目、也不在私密文件夹里。"""
    return select(Attachment).where(Attachment.entry_id.is_(None), Attachment.visibility != VIS_PRIVATE)


def inbox_count() -> int:
    with Session(engine) as session:
        return session.exec(select(func.count()).select_from(inbox_files_query().subquery())).one()


def format_size(n: int) -> str:
    for unit in ("B", "KB", "MB"):
        if n < 1024:
            return f"{n:.0f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


def static_url(path: str) -> str:
    """静态文件地址带上修改时间作为版本号，文件一改浏览器就会重新下载，不用强制刷新。"""
    try:
        version = int((STATIC_DIR / path).stat().st_mtime)
    except OSError:
        version = 0
    return f"/static/{path}?v={version}"


# 成果里的数字：82%、1400、1,200、3.5。跟在字母后面的（Lv5、v1.0）和年月（2024 年）不算
_NUMBER = re.compile(r"((?<![A-Za-z\d.,])\d+(?:[.,]\d+)*%?(?![.,]?\d)(?!\s*[年月]))")


def big_numbers(text: str) -> Markup:
    """把一条成果里的数字包上 <em>，详情页用大字显示。文字先转义，不会混进网页代码。"""
    parts = _NUMBER.split(text)   # 有括号的 split：奇数位是数字，偶数位是其余文字
    return Markup("").join(Markup("<em>%s</em>") % p if i % 2 else escape(p) for i, p in enumerate(parts))


templates = Jinja2Templates(directory=TEMPLATES_DIR)
templates.env.globals.update(
    static_url=static_url,
    ENTRY_KINDS=ENTRY_KINDS,
    FEATURED_MAX=FEATURED_MAX,
    FEATURED_STYLES=FEATURED_STYLES,
    VIS_DEFAULT=VIS_DEFAULT, VIS_PUBLIC=VIS_PUBLIC, VIS_PRIVATE=VIS_PRIVATE,
    default_featured_style=default_featured_style,
    kind_of=kind_of,
    check_entry=check_entry,
    inbox_count=inbox_count,
    filesize=format_size,
    big_numbers=big_numbers,
)


def redirect(url: str, msg: str = "") -> RedirectResponse:
    """跳转到 url，并在页面顶部显示一条提示。url 里的 #锚点 要放在最后，提示才传得到服务器。"""
    if msg:
        url, hash_, anchor = url.partition("#")
        url += ("&" if "?" in url else "?") + "msg=" + quote(msg) + hash_ + anchor
    return RedirectResponse(url, status_code=303)


# 可以直接在浏览器里打开的文件类型。网页、SVG 这类能带脚本的不在里面：
# 在本站打开的话，里面的脚本能读到整个素材库
_INLINE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif",
                 "application/pdf", "text/plain"}


def file_response(path: Path, name: str = "", mime: str = "") -> FileResponse:
    """返回一个证明文件：图片、PDF、纯文本、音视频直接打开，其他一律下载。"""
    if mime in ("", "application/octet-stream"):
        mime = mimetypes.guess_type(name or path.name)[0] or "application/octet-stream"
    inline = mime in _INLINE_TYPES or mime.startswith(("audio/", "video/"))
    return FileResponse(path, media_type=mime, filename=name or path.name,
                        content_disposition_type="inline" if inline else "attachment",
                        headers={"X-Content-Type-Options": "nosniff"})  # 不让浏览器自己猜类型


def back_to(form, default: str = "/") -> str:
    """表单里带了 next 就跳回那个页面（只允许站内路径）。"""
    target = form.get("next", "")
    return target if target.startswith("/") and not target.startswith("//") else default


def get_or_404(session: Session, model, obj_id: int):
    obj = session.get(model, obj_id)
    if obj is None:
        raise HTTPException(404, "找不到这条记录")
    return obj


def sort_entries(entries: list[Entry]) -> list[Entry]:
    """按时间倒序；没填时间的排在最后。"""
    return sorted(entries, key=lambda e: (e.start or "", e.id), reverse=True)


async def save_form_files(session: Session, form: FormData, entry: Entry | None, private: bool = False) -> str:
    """保存表单里名为 files 的所有上传文件，返回给用户看的结果说明。

    private=True：上传到私密文件夹。否则文件名像身份证、护照这类的也自动放进私密文件夹。
    """
    saved, reused, skipped, locked, auto_private = 0, 0, [], 0, []
    for f in form.getlist("files"):
        if not isinstance(f, UploadFile) or not f.filename:
            continue
        make_private = private or bool(sensitive_word(f.filename))
        att, created = vault.save_upload(session, await f.read(), f.filename, entry, make_private)
        if created:
            saved += 1
            if make_private and not private:
                auto_private.append(f.filename)
        elif private and att.visibility != VIS_PRIVATE:
            # 之前存过的文件，这次拖进了私密文件夹：直接设为私密
            att.visibility = VIS_PRIVATE
            vault.organize(att)
            locked += 1
        elif entry is not None and att.entry_id is None:
            # 这个文件之前丢在“待归类”里，现在顺手归到这个条目
            vault.assign(att, entry)
            reused += 1
        else:
            skipped.append(f.filename)

    parts = []
    if saved:
        parts.append(f"保存了 {saved} 个文件")
    if reused:
        parts.append(f"{reused} 个文件已从待归类移入")
    if locked:
        parts.append(f"{locked} 个之前存过的文件已设为私密")
    if skipped:
        parts.append(f"{len(skipped)} 个文件之前已存过，已跳过（{'、'.join(skipped[:3])}）")
    if auto_private:
        parts.append(f"「{'、'.join(auto_private[:3])}」看起来是敏感资料，已自动放进 🔒 私密文件夹（可以在那里移出）")
    return "，".join(parts)
