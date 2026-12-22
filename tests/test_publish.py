"""一键发布：仓库地址检查、发布清单（标红必须确认）、推送到本地的裸仓库、接在远端历史后面。"""
import subprocess

import pytest
from sqlmodel import Session

from app import publish
from app.models import VIS_PUBLIC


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
    assert "会公开的经历" in page and "需要逐条确认" in page and "含「合同」" in page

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
