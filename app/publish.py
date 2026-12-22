"""一键发布个人网站到 GitHub Pages（或任何 git 仓库）。

流程：
1. diff()：和上次发布时的内容比较，列出这次新公开 / 改过 / 撤下的经历和文件、改过的个人资料。
   会公开的文字和原文件名里有身份证、合同这类词，或者像手机号、身份证号的标红；
   去不掉附带信息的文件也标红（第二道保险），发布页上必须逐条勾选确认。
2. publish()：在 data/site/ 里先接上远端历史 → 生成网站、用 git 提交 → 推送到用户填的仓库。
   等网络可能要很久，所以路由把它放到后台线程里跑，发布时其他页面照常能用；同一时间只允许发布一次。
   推送前先拉取远端分支并 `git reset --soft` 到它上面，在远端历史后面接着提交，不需要强制推送，
   远端原有的提交（比如 GitHub 建仓库时自动生成的 README）也不会丢。
   登录交给本机的 git（Windows 上是 Git Credential Manager，第一次会弹窗登录 GitHub），程序里不存任何密码或令牌。
3. 发布成功后把这次的内容快照存进 PublishState，下次比较用。
"""
import json
import os
import re
import subprocess
import threading
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from sqlmodel import Session

from app import clean, sitegen
from app.config import PROFILE_DIR, SITE_DIR
from app.models import (FEATURED_STYLES, Entry, PublishState, default_featured_style, kind_of,
                        sensitive_word, split_lines)

PROFILE_FIELDS = {"name": "姓名", "headline": "一句话介绍", "bio": "简介", "bio_en": "英文简介", "email": "邮箱", "links": "链接", "avatar": "头像",
                  "name_en": "英文名", "headline_en": "英文副标题", "status": "状态", "status_text": "英文状态句"}
ENTRY_FIELDS = {"title": "标题", "kind": "类型", "org": "机构", "role": "角色", "level": "级别", "time": "时间",
                "description": "描述", "highlights": "成果要点", "skills": "技能", "featured": "代表作", "links": "关联",
                "title_en": "英文标题", "org_en": "英文机构", "role_en": "英文角色", "description_en": "英文描述",
                "highlights_en": "英文成果要点"}
_NUMBERS = {"疑似手机号": re.compile(r"(?<!\d)1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)"),
            "疑似身份证号": re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")}
_publishing = threading.Lock()  # 同一时间只能有一次发布
GIT_TIMEOUT = 180  # 秒；第一次推送可能要等用户在弹窗里登录


def get_state(session: Session) -> PublishState:
    return session.get(PublishState, 1) or PublishState(id=1)


# ---------- 仓库地址 ----------

_SCP_STYLE = re.compile(r"^[\w.-]+@[\w.-]+:[\w./~-]+$")  # git@github.com:用户/仓库.git


def validate_repo_url(url: str) -> str:
    """检查仓库地址，返回错误说明（没问题返回空字符串）。只接受 https、ssh 和本机已有的文件夹（测试用）。"""
    url = url.strip()
    if not url:
        return "还没填仓库地址"
    if url.startswith("-"):
        return "仓库地址格式不对"
    if url.startswith(("https://", "ssh://")) or _SCP_STYLE.match(url):
        return ""
    if Path(url).is_dir():
        return ""
    return "仓库地址要以 https:// 开头，比如 https://github.com/你的用户名/你的用户名.github.io.git"


def site_url(repo_url: str) -> str:
    """从 GitHub 仓库地址推算网站地址；推算不出来返回空字符串。"""
    m = re.search(r"github\.com[/:]([\w-]+)/([\w.-]+?)(?:\.git)?/?$", repo_url.strip())
    if not m:
        return ""
    user, repo = m.group(1), m.group(2)
    if repo.lower() == f"{user.lower()}.github.io":
        return f"https://{user.lower()}.github.io/"
    return f"https://{user.lower()}.github.io/{repo}/"


# ---------- 发布清单（第二道保险） ----------

def snapshot(data: sitegen.SiteData) -> dict:
    """这次要发布的全部内容：经历、文件、个人资料。存进 PublishState，下次比较用。"""
    p = data.profile
    links: dict[str, list[str]] = {}
    titles = {f"entry:{it.entry.id}": it.entry.title for it in data.entries}
    for link in data.graph["links"]:
        if link["type"] == "relation":
            links.setdefault(link["source"], []).append(f"{link['outLabel']}「{titles[link['target']]}」")
    avatar = PROFILE_DIR / p.avatar if p.avatar else None
    return {
        "entries": {str(it.entry.id): _entry_text(it.entry, links.get(f"entry:{it.entry.id}", []))
                    for it in data.entries},
        "files": {f.path: {"name": f.original, "entry": it.entry.title, "sha256": f.sha256,
                           "meta": clean.clean(f.source.read_bytes(), f.source.suffix)[1]}
                  for it in data.entries for f in it.files},
        "profile": {k: getattr(p, k) for k in PROFILE_FIELDS} | {"status": p.status_label()},
        "avatar_meta": clean.clean(avatar.read_bytes())[1] if avatar and avatar.exists() else clean.CLEAN,
    }


def _entry_text(e: Entry, links: list[str]) -> dict[str, str]:
    """一条经历会公开的全部文字，按 ENTRY_FIELDS 分项。"""
    end = "至今" if e.end == "now" else e.end
    return {
        "title": e.title, "kind": kind_of(e.kind).label, "org": e.org, "role": e.role, "level": e.level,
        "time": f"{e.start} ~ {end}" if end else e.start,
        "description": e.description, "highlights": "\n".join(e.highlight_lines()),
        "skills": "、".join(sorted(f"{s.name}（{s.name_en}）" if s.name_en else s.name for s in e.skills)),
        "featured": FEATURED_STYLES[e.featured_style or default_featured_style(e.kind)].name if e.featured else "",
        "links": "、".join(sorted(links)),
        "title_en": e.title_en, "org_en": e.org_en, "role_en": e.role_en, "description_en": e.description_en,
        "highlights_en": "\n".join(split_lines(e.highlights_en)),
    }


def private_hint(text: str) -> str:
    """文字里像私人资料的地方：命中的敏感词，或者“疑似手机号”；没有就返回空字符串。"""
    return sensitive_word(text) or next((name for name, rule in _NUMBERS.items() if rule.search(text)), "")


@dataclass
class Change:
    key: str            # 表单里勾选用的标识：e<经历编号> / 文件在网站里的路径 / profile / avatar
    label: str
    detail: str = ""
    flagged: str = ""   # 标红的原因，空表示不标红
    path: str = ""      # 文件在网站里的路径（用来显示缩略图）
    fields: list[tuple[str, str, str]] = field(default_factory=list)  # 改了哪几项：(名称, 原来, 现在)


@dataclass
class Diff:
    first_time: bool
    added_entries: list[Change] = field(default_factory=list)
    changed_entries: list[Change] = field(default_factory=list)
    removed_entries: list[str] = field(default_factory=list)
    added_files: list[Change] = field(default_factory=list)
    removed_files: list[str] = field(default_factory=list)
    profile_changes: list[Change] = field(default_factory=list)  # 最多两条：资料文字、头像

    @property
    def flagged(self) -> list[Change]:
        return [c for c in self.added_entries + self.changed_entries + self.added_files + self.profile_changes
                if c.flagged]

    @property
    def empty(self) -> bool:
        return not (self.added_entries or self.changed_entries or self.removed_entries or self.added_files
                    or self.removed_files or self.profile_changes)


def _changed_fields(names: dict[str, str], old: dict, new: dict) -> list[tuple[str, str, str]]:
    return [(label, old.get(key, ""), new.get(key, "")) for key, label in names.items()
            if new.get(key, "") != old.get(key, "")]


def _text_flag(fields: list[tuple[str, str, str]]) -> str:
    """改过的几项里有没有像私人资料的内容，返回标红的原因。"""
    for label, _, text in fields:
        hint = private_hint(text)
        if hint:
            return f"{label}里有「{hint}」"
    return ""


def _file_flag(info: dict) -> str:
    hint = private_hint(info["name"])
    if hint:
        return f"文件名里有「{hint}」"
    if info["meta"] == clean.UNKNOWN:
        return "这种文件可能带有定位、作者等信息，程序去不掉"
    return ""


def diff(old: dict | None, new: dict) -> Diff:
    old = old or {}
    d = Diff(first_time=not old)
    # 旧版快照里经历只存了标题，当作其他几项都是空的，这样会全部列出来
    old_entries = {eid: {"title": e} if isinstance(e, str) else e for eid, e in old.get("entries", {}).items()}
    old_files = old.get("files", {})
    for eid, text in new["entries"].items():
        fields = _changed_fields(ENTRY_FIELDS, old_entries.get(eid, {}), text)
        if fields:
            group = d.changed_entries if eid in old_entries else d.added_entries
            group.append(Change(f"e{eid}", text["title"], flagged=_text_flag(fields), fields=fields))
    d.removed_entries = [e["title"] for eid, e in old_entries.items() if eid not in new["entries"]]
    for path, info in new["files"].items():
        # 编号可能被新文件重复使用，所以还要比内容
        if old_files.get(path, {}).get("sha256") != info["sha256"]:
            detail = f"属于「{info['entry']}」"
            if info["meta"] == clean.PDF:
                detail += " · PDF 里可能有作者姓名，程序去不掉，介意的话先处理一下"
            d.added_files.append(Change(path, info["name"], detail=detail, flagged=_file_flag(info), path=path))
    d.removed_files = [info["name"] for path, info in old_files.items() if path not in new["files"]]

    fields = _changed_fields(PROFILE_FIELDS, old.get("profile", {}), new["profile"])
    texts = [f for f in fields if f[0] != "头像"]
    if texts:
        d.profile_changes.append(Change("profile", "个人资料", flagged=_text_flag(texts), fields=texts))
    if len(texts) != len(fields):
        flagged = "这张图片可能带有定位等信息，程序去不掉" if new["avatar_meta"] == clean.UNKNOWN else ""
        d.profile_changes.append(Change("avatar", "头像" if new["profile"]["avatar"] else "头像（已删除）", flagged=flagged))
    return d


def current_diff(session: Session) -> tuple[sitegen.SiteData, dict, Diff]:
    data = sitegen.collect(session)
    snap = snapshot(data)
    state = get_state(session)
    old = json.loads(state.last_snapshot) if state.last_snapshot else None
    return data, snap, diff(old, snap)


# ---------- git ----------

class PublishError(Exception):
    pass


def git(*args: str, cwd: Path = SITE_DIR, check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}  # 不在命令行里等输入（弹窗登录不受影响）
    try:
        result = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                                errors="replace", timeout=GIT_TIMEOUT, env=env)
    except FileNotFoundError:
        raise PublishError("没找到 git，请先安装 Git for Windows") from None
    except subprocess.TimeoutExpired:
        raise PublishError(f"git {args[0]} 超时了（{GIT_TIMEOUT} 秒），检查一下网络或登录弹窗") from None
    if check and result.returncode != 0:
        raise PublishError(f"git {args[0]} 失败：{(result.stderr or result.stdout).strip()[-400:]}")
    return result


def push_site(files: dict[str, bytes], repo_url: str, branch: str, message: str) -> bool:
    """把网站写到 data/site/，提交并推送到仓库。返回这次有没有新提交（内容没变就不提交）。"""
    SITE_DIR.mkdir(parents=True, exist_ok=True)
    if not (SITE_DIR / ".git").exists():
        git("init")
    git("checkout", "-B", branch)  # 本地分支名和要推送的分支一致
    remotes = git("remote").stdout.split()
    git("remote", "set-url" if "origin" in remotes else "add", "origin", repo_url)

    # 接在远端已有的历史后面：先拉取，再把本地分支指到远端的提交上（工作区的文件不动）
    fetched = git("fetch", "origin", branch, check=False)
    if fetched.returncode == 0:
        git("reset", "--soft", "FETCH_HEAD")
    elif "couldn't find remote ref" not in fetched.stderr.lower():
        raise PublishError(f"连不上仓库：{fetched.stderr.strip()[-400:]}")

    # 写文件到提交这一段不能被预览打断；等网络的步骤（拉取、推送）放在外面，不耽误预览
    with sitegen.SITE_LOCK:
        sitegen.write(files)
        changed = _commit(message)
    git("push", "origin", f"HEAD:refs/heads/{branch}")
    return changed


def _commit(message: str) -> bool:
    git("add", "-A")
    has_head = git("rev-parse", "--verify", "HEAD", check=False).returncode == 0
    changed = not has_head or git("diff", "--cached", "--quiet", check=False).returncode != 0
    if changed:
        commit = git("commit", "-m", message, check=False)
        if commit.returncode != 0:
            err = (commit.stderr or commit.stdout).strip()
            if "user.email" in err or "user.name" in err or "identity" in err.lower():
                raise PublishError("git 还没设置用户名和邮箱，先在命令行运行 git config --global user.name 和 user.email")
            raise PublishError(f"git commit 失败：{err[-400:]}")
    return changed


def publish(session: Session, acked: set[str]) -> tuple[bool, Diff]:
    """发布。acked：发布页上勾选确认过的标红项。返回 (有没有新提交, 这次的变化)。"""
    if not _publishing.acquire(blocking=False):
        raise PublishError("上一次发布还没结束，等它完成再试")
    try:
        return _publish(session, acked)
    finally:
        _publishing.release()


def _publish(session: Session, acked: set[str]) -> tuple[bool, Diff]:
    state = get_state(session)
    error = validate_repo_url(state.repo_url)
    if error:
        raise PublishError(error)
    data, snap, changes = current_diff(session)
    missing = [c.label for c in changes.flagged if c.key not in acked]
    if missing:
        raise PublishError(f"还有标红的内容没确认：{'、'.join(missing)}")

    changed = push_site(sitegen.render(data), state.repo_url, state.branch or "main", f"更新个人网站 {datetime.now():%Y-%m-%d %H:%M}")

    state.last_snapshot = json.dumps(snap, ensure_ascii=False)
    state.last_published_at = datetime.now()
    session.add(state)
    session.commit()
    return changed, changes
