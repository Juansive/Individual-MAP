"""一键发布个人网站到 GitHub Pages（或任何 git 仓库）。

流程：
1. diff()：和上次发布时的内容比较，列出这次新公开 / 撤下的经历和文件、改过的个人资料。
   文件名或标题像身份证、合同这类的标红（第二道保险），发布页上必须逐条勾选确认。
2. publish()：生成网站到 data/site/ → 在那里用 git 提交 → 推送到用户填的仓库。
   推送前先拉取远端分支并 `git reset --soft` 到它上面，在远端历史后面接着提交，不需要强制推送，
   远端原有的提交（比如 GitHub 建仓库时自动生成的 README）也不会丢。
   登录交给本机的 git（Windows 上是 Git Credential Manager，第一次会弹窗登录 GitHub），程序里不存任何密码或令牌。
3. 发布成功后把这次的内容快照存进 PublishState，下次比较用。
"""
import json
import os
import re
import subprocess
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from sqlmodel import Session

from app import sitegen
from app.config import SITE_DIR
from app.models import PublishState, sensitive_word

PROFILE_FIELDS = {"name": "姓名", "headline": "一句话介绍", "bio": "简介", "email": "邮箱", "links": "链接", "avatar": "头像",
                  "name_en": "英文名", "headline_en": "英文副标题", "status": "状态", "status_text": "英文状态句"}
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
    """这次要发布的内容摘要：经历、文件、个人资料。存进 PublishState，下次比较用。"""
    p = data.profile
    return {
        "entries": {str(it.entry.id): it.entry.title for it in data.entries},
        "files": {f.path: {"name": f.name, "entry": it.entry.title}
                  for it in data.entries for f in it.files},
        "profile": {k: getattr(p, k) for k in PROFILE_FIELDS},
    }


@dataclass
class Change:
    key: str            # 表单里勾选用的标识：e<经历编号> / 文件在网站里的路径
    label: str
    detail: str = ""
    flagged: str = ""   # 标红的原因（命中的敏感词），空表示不标红
    path: str = ""      # 文件在网站里的路径（用来显示缩略图）


@dataclass
class Diff:
    first_time: bool
    added_entries: list[Change] = field(default_factory=list)
    removed_entries: list[str] = field(default_factory=list)
    added_files: list[Change] = field(default_factory=list)
    removed_files: list[str] = field(default_factory=list)
    profile_changes: list[str] = field(default_factory=list)

    @property
    def flagged(self) -> list[Change]:
        return [c for c in self.added_entries + self.added_files if c.flagged]

    @property
    def empty(self) -> bool:
        return not (self.added_entries or self.removed_entries or self.added_files
                    or self.removed_files or self.profile_changes)


def diff(old: dict | None, new: dict) -> Diff:
    old = old or {}
    d = Diff(first_time=not old)
    old_entries, old_files = old.get("entries", {}), old.get("files", {})
    for eid, title in new["entries"].items():
        if eid not in old_entries:
            d.added_entries.append(Change(f"e{eid}", title, flagged=sensitive_word(title)))
    d.removed_entries = [t for eid, t in old_entries.items() if eid not in new["entries"]]
    for path, info in new["files"].items():
        if path not in old_files:
            d.added_files.append(Change(path, info["name"], detail=f"属于「{info['entry']}」",
                                        flagged=sensitive_word(info["name"]), path=path))
    d.removed_files = [info["name"] for path, info in old_files.items() if path not in new["files"]]
    old_profile = old.get("profile", {})
    for key, label in PROFILE_FIELDS.items():
        if new["profile"].get(key, "") != old_profile.get(key, ""):
            if new["profile"].get(key) or old_profile.get(key):
                d.profile_changes.append(label)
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


def push_site(repo_url: str, branch: str, message: str) -> bool:
    """把 data/site/ 提交并推送到仓库。返回这次有没有新提交（内容没变就不提交）。"""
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
    git("push", "origin", f"HEAD:refs/heads/{branch}")
    return changed


def publish(session: Session, acked: set[str]) -> tuple[bool, Diff]:
    """发布。acked：发布页上勾选确认过的标红项。返回 (有没有新提交, 这次的变化)。"""
    state = get_state(session)
    error = validate_repo_url(state.repo_url)
    if error:
        raise PublishError(error)
    data, snap, changes = current_diff(session)
    missing = [c.label for c in changes.flagged if c.key not in acked]
    if missing:
        raise PublishError(f"还有标红的内容没确认：{'、'.join(missing)}")

    sitegen.write(sitegen.render(data))
    changed = push_site(state.repo_url, state.branch or "main", f"更新个人网站 {datetime.now():%Y-%m-%d %H:%M}")

    state.last_snapshot = json.dumps(snap, ensure_ascii=False)
    state.last_published_at = datetime.now()
    session.add(state)
    session.commit()
    return changed, changes
