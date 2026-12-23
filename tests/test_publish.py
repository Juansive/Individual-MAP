"""一键发布：仓库地址检查、发布清单（标红必须确认）、推送到本地的裸仓库、接在远端历史后面。"""
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlmodel import Session, select

from app import config, publish
from app.models import VIS_PUBLIC, Attachment
from tests.test_clean import SECRET, jpeg


@pytest.fixture
def remote(tmp_path, monkeypatch):
    """一个本地裸仓库当“GitHub”；git 的作者信息用环境变量给，不碰本机的 git 配置。"""
    for key in ("GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"):
        monkeypatch.setenv(key, "测试")
    for key in ("GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"):
        monkeypatch.setenv(key, "test@example.com")
    bare = tmp_path / "remote.git"
    subprocess.run(["git", "init", "--bare", "-b", "main", str(bare)], check=True, capture_output=True)
    return bare


def git_out(bare, *args) -> str:
    return subprocess.run(["git", "--git-dir", str(bare), *args], capture_output=True, text=True,
                          encoding="utf-8", check=True).stdout


def set_repo(client, url, branch="main"):
    return client.post("/site/publish-settings", data={"repo_url": str(url), "branch": branch})


def do_publish(client, acks=()):
    return client.post("/site/publish", data={"confirm_all": "1", "ack": list(acks)})


def test_repo_url_rules(client, tmp_path):
    assert publish.validate_repo_url("https://github.com/a/a.github.io.git") == ""
    assert publish.validate_repo_url("git@github.com:a/b.git") == ""
    assert publish.validate_repo_url(str(tmp_path)) == ""          # 本机文件夹（测试用）
    assert publish.validate_repo_url("--upload-pack=evil") != ""
    assert publish.validate_repo_url("ext::sh -c touch% /tmp/x") != ""
    assert publish.site_url("https://github.com/Demo/demo.github.io.git") == "https://demo.github.io/"
    assert publish.site_url("https://github.com/Demo/portfolio") == "https://demo.github.io/portfolio/"
    assert "仓库地址" in set_repo(client, "ftp://x").text


def test_publish_needs_repo_and_confirm(client, make_entry):
    resp = client.get("/site/publish")
    assert "还不能发布" in resp.text
    resp = client.post("/site/publish", data={})
    assert "我确认以上内容可以公开" in resp.text
    resp = do_publish(client)
    assert "发布失败" in resp.text and "还没填仓库地址" in resp.text


def test_publish_flow(client, make_entry, remote):
    a = make_entry(kind="project", title="项目A")
    flagged = make_entry(kind="other", title="租房合同")
    for eid in (a, flagged):
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)

    page = client.get("/site/publish").text
    assert "会公开的经历" in page and "需要逐条确认" in page and "标题里有「合同」" in page

    # 标红的没勾选：不能发布
    resp = do_publish(client)
    assert "还有标红的内容没确认：租房合同" in resp.text
    assert git_out(remote, "branch") == ""  # 什么都没推上去

    resp = do_publish(client, [f"e{flagged}"])
    assert "已发布" in resp.text
    tree = git_out(remote, "ls-tree", "-r", "--name-only", "main")
    assert "index.html" in tree and "starmap.html" in tree and "data/graph.json" in tree
    assert "租房合同" in git_out(remote, "show", "main:index.html")

    # 再发一次：没变化，不产生新提交
    resp = do_publish(client)
    assert "没有变化" in resp.text
    assert len(git_out(remote, "log", "--oneline", "main").splitlines()) == 1

    # 取消公开一条、公开一条新的：清单里分别列出来，发布后多一个提交
    b = make_entry(kind="project", title="项目B")
    client.post(f"/entries/{b}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/entries/{flagged}/visibility", data={"value": ""})
    page = client.get("/site/publish").text
    assert "新公开的经历" in page and "项目B" in page and "会从网站上撤下" in page
    do_publish(client)
    assert len(git_out(remote, "log", "--oneline", "main").splitlines()) == 2
    assert "租房合同" not in git_out(remote, "show", "main:index.html")


def test_publish_keeps_remote_history(client, make_entry, remote, tmp_path):
    """远端已经有提交（比如 GitHub 自动生成的 README）：接在后面提交，不强制推送。"""
    work = tmp_path / "work"
    subprocess.run(["git", "clone", str(remote), str(work)], check=True, capture_output=True)
    (work / "README.md").write_text("hello")
    for args in (["add", "-A"], ["commit", "-m", "init"], ["push", "origin", "HEAD:main"]):
        subprocess.run(["git", *args], cwd=work, check=True, capture_output=True)
    first = git_out(remote, "rev-parse", "main").strip()

    eid = make_entry(kind="project", title="项目A")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)
    assert "已发布" in do_publish(client).text
    log = git_out(remote, "log", "--format=%H", "main").split()
    assert len(log) == 2 and log[1] == first  # 原来的提交还在，是新提交的父提交


def test_publish_state_saved(client, make_entry, remote):
    eid = make_entry(kind="project", title="项目A")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)
    do_publish(client)
    from app.db import engine
    with Session(engine) as s:
        state = publish.get_state(s)
        assert state.last_published_at is not None and "项目A" in state.last_snapshot
    assert "上次发布" in client.get("/site").text


# ---------- 发布隐私 ----------

def public_file(client, make_entry, name: str, content: bytes, **fields) -> tuple[int, int]:
    """造一条公开经历，带一个公开文件，返回 (经历 id, 文件 id)。"""
    eid = make_entry(kind="project", files=[("files", (name, content, "application/octet-stream"))], **fields)
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    from app.db import engine
    with Session(engine) as s:
        fid = s.exec(select(Attachment).where(Attachment.original_name == name)).one().id
    client.post(f"/files/{fid}/visibility", data={"value": VIS_PUBLIC})
    return eid, fid


def test_published_photo_has_no_location_or_original_name(client, make_entry, remote):
    _, fid = public_file(client, make_entry, "2021001234_张小明.jpg", jpeg(6), title="项目A")
    client.post("/site/profile", data={"name": "张小明"}, files={"avatar": ("me.jpg", jpeg(), "image/jpeg")})
    set_repo(client, remote)
    page = client.get("/site/publish").text
    assert "2021001234_张小明" in page and "Proof 1" in page  # 清单上给自己看原文件名
    assert "已发布" in do_publish(client).text
    for path in (f"files/f{fid}.jpg", "assets/avatar.jpg"):
        blob = subprocess.run(["git", "--git-dir", str(remote), "show", f"main:{path}"], capture_output=True, check=True)
        assert blob.stdout.startswith(b"\xff\xd8") and SECRET not in blob.stdout
    for path in ("index.html", "data/graph.json"):
        assert "2021001234" not in git_out(remote, "show", f"main:{path}")
    assert (config.VAULT_DIR / "未注明年份").exists()
    assert any(SECRET in p.read_bytes() for p in config.VAULT_DIR.rglob("*.jpg"))  # 本地原文件不动


def edit(client, eid, **fields):
    client.post(f"/entries/{eid}/edit", data={"kind": "project", "title": "项目A", **fields})


def test_checklist_shows_content_changes(client, make_entry, remote):
    eid = make_entry(kind="project", title="项目A", description="旧描述")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)
    do_publish(client)
    assert "没有变化" in client.get("/site/publish").text

    edit(client, eid, description="新描述", skills="Python")
    page = client.get("/site/publish").text
    assert "内容有改动的经历" in page and "改了描述、技能" in page
    assert "旧描述" in page and "新描述" in page and "没有变化" not in page
    assert "已发布" in do_publish(client).text  # 普通改动不用逐条勾选

    # 改动里有敏感内容：必须勾选；没改的部分不会反复要求确认
    edit(client, eid, description="联系我 138 0013 8000", skills="Python")
    assert "描述里有「疑似手机号」" in client.get("/site/publish").text
    assert "还有标红的内容没确认" in do_publish(client).text
    assert "已发布" in do_publish(client, [f"e{eid}"]).text
    edit(client, eid, description="联系我 138 0013 8000", skills="Python、SQL")
    assert "已发布" in do_publish(client).text


def test_checklist_relation_and_profile(client, make_entry, remote):
    a, b = make_entry(kind="project", title="甲"), make_entry(kind="project", title="乙")
    for eid in (a, b):
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)
    do_publish(client)
    client.post(f"/entries/{a}/links", data={"relation": "related", "target_id": str(b)})
    client.post("/site/profile", data={"name": "张小明", "bio": "身份证 11010519491231002X"})
    page = client.get("/site/publish").text
    assert "改了关联" in page and "简介里有「身份证」" in page
    assert "没确认：个人资料" in do_publish(client).text
    assert "已发布" in do_publish(client, ["profile"]).text


def test_files_that_cannot_be_cleaned(client, make_entry, remote):
    public_file(client, make_entry, "证书.pdf", b"%PDF-1.7", title="项目A")
    _, heic = public_file(client, make_entry, "照片.heic", b"....ftypheic", title="项目B")
    set_repo(client, remote)
    page = client.get("/site/publish").text
    assert "PDF 里可能有作者姓名" in page and "这种文件可能带有定位" in page
    resp = do_publish(client)
    assert "没确认：照片.heic" in resp.text  # PDF 只提醒，不强制勾选
    assert "已发布" in do_publish(client, [f"files/f{heic}.heic"]).text


def test_private_hint():
    hint = publish.private_hint
    assert hint("电话13800138000") == "疑似手机号" and hint("11010519491231002X") == "疑似身份证号"
    assert hint("订单 20240501138001380001") == "" and hint("服务 2000+ 用户") == ""


def test_old_snapshot_and_reused_file_id():
    """旧版快照只存了标题：其余内容全部列出来；文件编号被新文件重复使用时算新公开。"""
    text = {k: "" for k in publish.ENTRY_FIELDS} | {"title": "甲", "description": "描述"}
    info = {"name": "b.png", "entry": "甲", "sha256": "2", "meta": "clean"}
    new = {"entries": {"1": text}, "files": {"files/f1.png": info}, "profile": {}, "avatar_meta": "clean"}
    d = publish.diff({"entries": {"1": "甲"}, "files": {"files/f1.png": {"name": "a.png", "entry": "甲"}}}, new)
    assert [f[0] for f in d.changed_entries[0].fields] == ["描述"] and len(d.added_files) == 1
    assert publish.diff(new, new).empty


def test_other_pages_work_while_publishing(client, make_entry, remote, monkeypatch):
    """等网络时其他页面和预览照常打开；这时再点一次发布会被挡住。"""
    eid = make_entry(kind="project", title="项目A")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    set_repo(client, remote)
    waiting, go = threading.Event(), threading.Event()
    real_git = publish.git

    def slow_git(*args, **kwargs):
        if args[0] == "push":
            waiting.set()
            assert go.wait(20)
        return real_git(*args, **kwargs)
    monkeypatch.setattr(publish, "git", slow_git)
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(do_publish, client)
        try:
            assert waiting.wait(20)
            page = pool.submit(lambda: (client.get("/").status_code, client.get("/site/preview/").status_code,
                                        do_publish(client).text)).result(timeout=10)
        finally:
            go.set()
        assert page[:2] == (200, 200) and "上一次发布还没结束" in page[2]
        assert "已发布" in first.result(timeout=20).text
    assert "没有变化" in do_publish(client).text  # 锁已放开，能再发布
