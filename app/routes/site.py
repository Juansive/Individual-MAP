"""个人主页设置：个人资料（会公开显示）+ 公开内容总览（批量设置公开 / 私密）。

网站生成在 app/sitegen.py；/site/preview/ 每次打开都会重新生成，看到的就是要发布的样子。
发布在 app/publish.py：/site/publish 是发布清单（第二道保险），确认后推送到 git 仓库。
"""
from datetime import datetime
from itertools import groupby
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from app import english, publish, sitegen, visibility
from app.config import PROFILE_DIR, SITE_DIR
from app.db import get_session
from app.models import ENTRY_KINDS, PROFILE_STATUSES, VIS_PRIVATE, VIS_PUBLIC, Entry, Profile, kind_of
from app.web import file_response, redirect, sort_entries, templates

router = APIRouter()

AVATAR_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}
AVATAR_MAX = 5 * 1024 * 1024
SHOW_FILTERS = {"all": "全部", "public": "已公开", "default": "不公开", "private": "私密"}


def get_profile(session: Session) -> Profile:
    """读个人资料；还没保存过就返回一份空的（不写进数据库）。"""
    return session.get(Profile, 1) or Profile(id=1)


def public_files(entry: Entry) -> int:
    """这条经历在网站上会显示几个证明文件（经历本身要公开）。"""
    if entry.visibility != VIS_PUBLIC:
        return 0
    return sum(1 for att in entry.attachments if att.visibility == VIS_PUBLIC)


def summarize(profile: Profile, entries: list[Entry]) -> dict:
    """顶部汇总：网站上会出现什么，还缺什么。"""
    public = [e for e in entries if e.visibility == VIS_PUBLIC]
    warnings = []
    if not profile.name.strip():
        warnings.append("还没填姓名，网站标题会是空的")
    if not public:
        warnings.append("还没有公开任何经历，网站上只有个人资料")
    hidden_featured = [e.title for e in entries if e.featured and e.visibility != VIS_PUBLIC]
    if hidden_featured:
        warnings.append(f"代表作「{'」「'.join(hidden_featured)}」还没公开，网站的代表作板块不会显示")
    # 网站给英文读者看：提醒哪些还会显示中文
    no_english = sum(1 for e in public if english.has_chinese(english.pick(e, "title")))
    if no_english:
        warnings.append(f"{no_english} 条公开经历还没有英文标题，网站上先显示中文（编辑经历时可以填“英文版”）")
    if english.has_chinese(english.pick(profile, "bio")):
        warnings.append("还没填英文简介，网站上先显示中文简介")
    return {
        "entries": len(public),
        "files": sum(public_files(e) for e in public),
        "featured": sum(1 for e in public if e.featured),
        "private": sum(1 for e in entries if e.visibility == VIS_PRIVATE),
        "warnings": warnings,
    }


@router.get("/site")
def site_page(request: Request, show: str = "all", session: Session = Depends(get_session)):
    profile = get_profile(session)
    entries = list(session.exec(select(Entry)).all())
    show = show if show in SHOW_FILTERS else "all"
    shown = entries if show == "all" else [e for e in entries if (e.visibility or "default") == show]
    # 按类型分组（顺序和 ENTRY_KINDS 一致），组内按时间倒序
    order = list(ENTRY_KINDS)
    shown = sorted(sort_entries(shown), key=lambda e: order.index(e.kind) if e.kind in order else len(order))
    groups = [(kind_of(k), list(items)) for k, items in groupby(shown, key=lambda e: e.kind)]
    state = publish.get_state(session)
    return templates.TemplateResponse(request, "site.html", {
        "nav": "site",
        "profile": profile,
        "summary": summarize(profile, entries),
        "groups": groups,
        "show": show,
        "show_filters": SHOW_FILTERS,
        "statuses": PROFILE_STATUSES,
        "public_files": public_files,
        "state": state,
        "site_url": publish.site_url(state.repo_url),
    })


@router.post("/site/profile")
async def save_profile(request: Request, session: Session = Depends(get_session)):
    form = await request.form()
    profile = get_profile(session)
    for field in ("name", "headline", "bio", "bio_en", "email", "links", "name_en", "headline_en", "status_text"):
        setattr(profile, field, str(form.get(field, "")).strip())
    status = str(form.get("status", ""))
    profile.status = status if status in PROFILE_STATUSES else ""

    msg = "个人资料已保存"
    old_avatar = profile.avatar
    upload = form.get("avatar")
    if form.get("remove_avatar"):
        profile.avatar = ""
        msg += "，头像已删除"
    elif isinstance(upload, UploadFile) and upload.filename:
        data = await upload.read()
        ext = AVATAR_TYPES.get(upload.content_type or "")
        # 头像不能用时只跳过头像，其他资料照样保存
        if ext is None:
            msg += "，但头像没有换：只支持 PNG、JPG、WebP、GIF 图片"
        elif len(data) > AVATAR_MAX:
            msg += "，但头像没有换：图片太大了，请换一张 5 MB 以内的"
        else:
            # 文件名带时间：换了头像浏览器不会还显示旧的
            profile.avatar = f"avatar_{datetime.now():%Y%m%d%H%M%S%f}{ext}"
            PROFILE_DIR.mkdir(parents=True, exist_ok=True)
            (PROFILE_DIR / profile.avatar).write_bytes(data)
            msg += "，头像已更新"

    profile.updated_at = datetime.now()
    session.add(profile)
    session.commit()
    if old_avatar and old_avatar != profile.avatar:  # 保存成功了再删旧头像
        (PROFILE_DIR / old_avatar).unlink(missing_ok=True)
    return redirect("/site", msg)


@router.get("/site/avatar")
def avatar(session: Session = Depends(get_session)):
    profile = get_profile(session)
    path = PROFILE_DIR / Path(profile.avatar).name if profile.avatar else None
    if path is None or not path.exists():
        raise HTTPException(404, "还没有头像")
    return FileResponse(path)


@router.post("/site/batch")
async def batch_visibility(request: Request, session: Session = Depends(get_session)):
    """总览里勾选的经历一起设置。私密的没确认就跳过（第一道保险在批量里同样有效）。"""
    form = await request.form()
    value = form.get("value", "")
    confirmed = form.get("confirm") == "1"
    back = "/site" + (f"?show={form['show']}" if form.get("show") in SHOW_FILTERS else "")
    changed = skipped = 0
    for entry_id in form.getlist("entry_id"):
        entry = session.get(Entry, int(entry_id))
        if entry is None or entry.visibility == value:
            continue
        result = visibility.set_entry(entry, value, confirmed)
        if result.ok:
            changed += 1
        elif result.need_confirm:
            skipped += 1
    session.commit()
    if not changed and not skipped:
        return redirect(back, "没有需要改动的经历")
    label = {VIS_PUBLIC: "公开", VIS_PRIVATE: "放进私密文件夹"}.get(value, "设为不公开")
    msg = f"{changed} 条经历已{label}"
    if skipped:
        msg += f"，{skipped} 条私密经历没有改动"
    return redirect(back, msg)


@router.get("/site/preview")
def preview_root():
    return RedirectResponse("/site/preview/")


@router.get("/site/preview/{path:path}")
def preview(path: str, session: Session = Depends(get_session)):
    """本地预览生成的网站。打开首页时先重新生成一遍，保证看到的是最新的。"""
    if path in ("", "index.html"):
        sitegen.build(session)
    target = (SITE_DIR / (path or "index.html")).resolve()
    if not target.is_relative_to(SITE_DIR.resolve()) or not target.is_file():
        raise HTTPException(404, "网站里没有这个文件")
    # 证明文件：和素材库里打开时一样，网页类的不直接运行。按真实位置判断，地址写成 Files/ 也一样（Windows 不分大小写）
    if target.relative_to(SITE_DIR.resolve()).parts[0].lower() == "files":
        response = file_response(target)
    else:
        response = FileResponse(target)
    response.headers["Cache-Control"] = "no-store"
    return response


@router.post("/site/publish-settings")
async def save_publish_settings(request: Request, session: Session = Depends(get_session)):
    form = await request.form()
    url = str(form.get("repo_url", "")).strip()
    branch = str(form.get("branch", "")).strip() or "main"
    error = publish.validate_repo_url(url)
    if error:
        return redirect("/site", error)
    if not all(c.isalnum() or c in "-_./" for c in branch) or branch.startswith("-"):
        return redirect("/site", "分支名只能用字母、数字和 - _ . /")
    state = publish.get_state(session)
    state.repo_url, state.branch = url, branch
    session.add(state)
    session.commit()
    return redirect("/site", "发布设置已保存")


@router.get("/site/publish")
def publish_page(request: Request, session: Session = Depends(get_session)):
    """发布清单：这次会新公开 / 撤下什么。标红的必须逐条勾选。"""
    data, _, changes = publish.current_diff(session)
    state = publish.get_state(session)
    return templates.TemplateResponse(request, "publish.html", {
        "nav": "site",
        "changes": changes,
        "state": state,
        "repo_error": publish.validate_repo_url(state.repo_url),
        "site_url": publish.site_url(state.repo_url),
        "summary": summarize(data.profile, list(session.exec(select(Entry)).all())),
        "preview_files": {f.path: f for it in data.entries for f in it.files},
    })


@router.get("/site/publish/file/{path:path}")
def publish_file(path: str, session: Session = Depends(get_session)):
    """发布清单里的缩略图：只给这次要发布的文件。"""
    data = sitegen.collect(session)
    for it in data.entries:
        for f in it.files:
            if f.path == path:
                return file_response(f.source)
    raise HTTPException(404, "没有这个文件")


@router.post("/site/publish")
async def do_publish(request: Request, session: Session = Depends(get_session)):
    form = await request.form()
    if form.get("confirm_all") != "1":
        return redirect("/site/publish", "请先勾选“我确认以上内容可以公开”")
    try:
        # git 要等网络，放到后台线程里跑，不然发布时整个程序都没有响应
        changed, _ = await run_in_threadpool(publish.publish, session, set(form.getlist("ack")))
    except publish.PublishError as e:
        return redirect("/site/publish", f"发布失败：{e}")
    state = publish.get_state(session)
    url = publish.site_url(state.repo_url)
    msg = "已发布" if changed else "网站内容没有变化，已同步到仓库"
    if url:
        msg += f"：{url}（GitHub Pages 一般一两分钟后更新）"
    return redirect("/site", msg)
