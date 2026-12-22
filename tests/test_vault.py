"""证明文件：归档命名、去重、待归类、删除。"""
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app import backup, config
from app.db import engine
from app.models import Attachment
from tests.conftest import png


def attachments():
    with Session(engine) as s:
        return s.exec(select(Attachment)).all()


def test_quick_add_archives_file_by_year_and_kind(client):
    resp = client.post("/entries/quick",
                       data={"kind": "award", "title": "国家奖学金", "start": "2024-10"},
                       files=[("files", ("证书.png", png(b"a"), "image/png"))])
    assert "已记录「国家奖学金」" in resp.text

    [att] = attachments()
    assert att.stored_path == "2024/奖项荣誉/2024-10_国家奖学金_证书.png"
    assert (config.VAULT_DIR / att.stored_path).read_bytes() == png(b"a")


def test_same_file_is_stored_once(client, make_entry):
    entry_id = make_entry(kind="project", title="项目A", start="2023-01")
    client.post(f"/entries/{entry_id}/files", files=[("files", ("a.png", png(b"x"), "image/png"))])
    resp = client.post(f"/entries/{entry_id}/files", files=[("files", ("a-副本.png", png(b"x"), "image/png"))])

    assert "之前已存过" in resp.text
    assert len(attachments()) == 1


def test_inbox_file_moves_to_entry_when_uploaded_again(client, make_entry):
    client.post("/inbox/upload", files=[("files", ("扫描件.png", png(b"s"), "image/png"))])
    [att] = attachments()
    assert att.entry_id is None and att.stored_path.startswith("_待归类/")

    entry_id = make_entry(kind="competition", title="数学建模", start="2024-09")
    resp = client.post(f"/entries/{entry_id}/files", files=[("files", ("扫描件.png", png(b"s"), "image/png"))])

    assert "从待归类移入" in resp.text
    [att] = attachments()
    assert att.entry_id == entry_id
    assert att.stored_path.startswith("2024/竞赛/")
    assert not any((config.VAULT_DIR / "_待归类").iterdir())


def test_deleting_entry_returns_files_to_inbox(client, make_entry):
    entry_id = make_entry(kind="award", title="三好学生", start="2022-12",
                          files=[("files", ("奖状.png", png(b"d"), "image/png"))])
    client.post(f"/entries/{entry_id}/delete")

    [att] = attachments()
    assert att.entry_id is None
    assert (config.VAULT_DIR / att.stored_path).exists()


def test_editing_entry_moves_its_files(client, make_entry):
    entry_id = make_entry(kind="project", title="旧标题", start="2023-01",
                          files=[("files", ("截图.png", png(b"e"), "image/png"))])
    resp = client.post(f"/entries/{entry_id}/edit",
                       data={"kind": "award", "title": "新标题", "start": "2024-05"})

    assert "1 个文件已按新信息重新整理" in resp.text
    [att] = attachments()
    assert att.stored_path == "2024/奖项荣誉/2024-05_新标题_截图.png"
    assert (config.VAULT_DIR / att.stored_path).exists()
    assert not (config.VAULT_DIR / "2023").exists()       # 留下的空文件夹被清理


def test_organize_all_fixes_old_paths_and_is_idempotent(client, make_entry):
    make_entry(kind="award", title="奖学金", start="2023-11", files=[("files", ("证书.png", png(b"o"), "image/png"))])
    # 模拟以前用别的规则存的文件
    [att] = attachments()
    old = config.VAULT_DIR / "旧文件夹" / "随便.png"
    old.parent.mkdir()
    (config.VAULT_DIR / att.stored_path).rename(old)
    with Session(engine) as s:
        a = s.get(Attachment, att.id)
        a.stored_path = "旧文件夹/随便.png"
        s.add(a)
        s.commit()

    assert "移动了 1 个文件" in client.post("/vault/organize").text
    assert "所有文件都已经整理好了" in client.post("/vault/organize").text
    [att] = attachments()
    assert att.stored_path == "2023/奖项荣誉/2023-11_奖学金_证书.png"
    assert not (config.VAULT_DIR / "旧文件夹").exists()


def test_removing_file_moves_it_to_trash(client, make_entry):
    entry_id = make_entry(kind="award", title="三好学生", files=[("files", ("奖状.png", png(b"t"), "image/png"))])
    [att] = attachments()
    client.post(f"/files/{att.id}/delete", data={"next": f"/entries/{entry_id}"})

    assert attachments() == []
    trashed = list(config.TRASH_DIR.iterdir())
    assert len(trashed) == 1 and trashed[0].read_bytes() == png(b"t")


# ---------- 文件和数据库保持一致 ----------

@pytest.fixture
def failing_client(client):
    """服务器出错时返回 500，而不是在测试里直接抛出来（和真实运行一样）。"""
    return TestClient(client.app, base_url="http://127.0.0.1:8765", raise_server_exceptions=False)


def files_on_disk() -> dict[str, bytes]:
    return {p.relative_to(config.VAULT_DIR).as_posix(): p.read_bytes() for p in config.VAULT_DIR.rglob("*") if p.is_file()}


def break_commit(monkeypatch):
    def fail(self):
        raise RuntimeError("模拟数据库写入失败")
    monkeypatch.setattr(Session, "commit", fail)


def test_failed_save_puts_files_back(client, failing_client, make_entry, monkeypatch):
    eid = make_entry(kind="project", title="旧标题", start="2023-01", files=[("files", ("a.png", png(b"a"), "image/png"))])
    before = files_on_disk()
    [att] = attachments()
    with monkeypatch.context() as m:
        break_commit(m)
        resp = failing_client.post(f"/entries/{eid}/edit", data={"kind": "award", "title": "新标题", "start": "2024-05"},
                                   files=[("files", ("b.png", png(b"b"), "image/png"))])
        assert resp.status_code == 500
        assert files_on_disk() == before  # 移走的放回来了，新传的也没留下
        assert failing_client.post(f"/entries/{eid}/delete").status_code == 500
        assert failing_client.post(f"/files/{att.id}/delete").status_code == 500
        assert files_on_disk() == before and not any(config.TRASH_DIR.iterdir())
    assert client.get(f"/files/{att.id}").content == png(b"a")
    # 数据库恢复正常后照常能改
    assert "重新整理" in client.post(f"/entries/{eid}/edit", data={"kind": "award", "title": "新标题"}).text


def test_locked_file_stays_where_it_is(client, make_entry, monkeypatch):
    """文件正被别的程序打开：标题照样改，文件留在原处还能打开，之后整理时再移。"""
    eid = make_entry(kind="project", title="旧标题", files=[("files", ("a.png", png(b"a"), "image/png"))])
    [att] = attachments()

    def locked(self, target):
        raise PermissionError("被占用")
    with monkeypatch.context() as m:
        m.setattr(type(config.VAULT_DIR), "rename", locked)
        resp = client.post(f"/entries/{eid}/edit", data={"kind": "project", "title": "新标题"})
    assert "已保存「新标题」" in resp.text and "重新整理" not in resp.text
    assert client.get(f"/files/{att.id}").content == png(b"a")
    assert "移动了 1 个文件" in client.post("/vault/organize").text


@pytest.mark.parametrize("name", ["坏文件." + "x" * 300, "某某.13800000000", "a.b c"])
def test_strange_extension(client, name):
    client.post("/entries/quick", data={"title": "怪名字"}, files=[("files", (name, b"data", "application/octet-stream"))])
    [att] = attachments()
    assert client.get(f"/files/{att.id}").content == b"data"
    assert "." not in att.stored_path.rsplit("/", 1)[-1]
    assert "所有文件都已经整理好了" in client.post("/vault/organize").text


def test_organize_finds_files_after_restoring_old_snapshot(client, make_entry):
    """恢复旧快照后，改过名的、之后删掉的文件都按内容找回来。"""
    a = make_entry(kind="project", title="甲", files=[("files", ("a.png", png(b"a"), "image/png"))])
    b = make_entry(kind="project", title="乙", files=[("files", ("a.png", png(b"b"), "image/png"))])
    make_entry(kind="project", title="丙", files=[("files", ("c.png", png(b"c"), "image/png"))])
    before = files_on_disk()
    att_a, att_b, att_c = attachments()
    snapshot = config.DB_PATH.with_name("old.db")
    backup.snapshot_db(snapshot)

    # 快照之后：甲乙的标题对调（同一个位置上换成了另一个文件），丙的文件删掉
    client.post(f"/entries/{a}/edit", data={"kind": "project", "title": "临时"})
    client.post(f"/entries/{b}/edit", data={"kind": "project", "title": "甲"})
    client.post(f"/entries/{a}/edit", data={"kind": "project", "title": "乙"})
    client.post(f"/files/{att_c.id}/delete")
    engine.dispose()
    snapshot.replace(config.DB_PATH)

    assert client.get(f"/files/{att_c.id}").status_code == 404
    resp = client.post("/vault/organize")
    assert "找回了 3 个文件" in resp.text
    for att, content in ((att_a, b"a"), (att_b, b"b"), (att_c, b"c")):
        assert client.get(f"/files/{att.id}").content == png(content)
    assert sorted(files_on_disk().values()) == sorted(before.values())


def test_organize_keeps_files_edited_by_user(client, make_entry):
    """用户直接改过内容的文件还在原位，不算丢；真的没了的如实说。"""
    make_entry(kind="project", title="甲", files=[("files", ("a.png", png(b"a"), "image/png")),
                                                 ("files", ("b.png", png(b"b"), "image/png"))])
    first, second = attachments()
    (config.VAULT_DIR / first.stored_path).write_bytes(b"edited")
    (config.VAULT_DIR / second.stored_path).unlink()
    assert "有 1 个文件在归档和回收文件夹里都找不到" in client.post("/vault/organize").text
    assert client.get(f"/files/{first.id}").content == b"edited"


@pytest.mark.parametrize("name, mime, inline", [
    ("a.png", "image/png", True), ("a.webp", "image/webp", True), ("a.pdf", "application/pdf", True),
    ("a.txt", "text/plain; charset=utf-8", True), ("a.html", "text/html; charset=utf-8", False),
    ("a.svg", "image/svg+xml", False), ("a.xhtml", "application/xhtml+xml", False), ("a.docx", None, False),
])
def test_only_safe_files_open_in_browser(client, make_entry, name, mime, inline):
    """网页、SVG 能带脚本，只能下载，不在本站打开；网站预览和发布清单里也一样。"""
    eid = make_entry(kind="project", title="项目", files=[("files", (name, b"<script>1</script>", "text/html"))])
    [att] = attachments()
    client.post(f"/entries/{eid}/visibility", data={"value": "public"})
    client.post(f"/files/{att.id}/visibility", data={"value": "public"})
    client.get("/site/preview/")
    published = f"files/f{att.id}.{name.split('.')[1]}"
    for url in (f"/files/{att.id}", f"/site/preview/{published}", f"/site/preview/{published.replace('files', 'Files')}",
                f"/site/preview/assets/%2e%2e/{published}", f"/site/publish/file/{published}"):
        resp = client.get(url)
        assert resp.status_code == 200 and resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["content-disposition"].startswith("inline" if inline else "attachment"), url
        assert mime is None or resp.headers["content-type"] == mime
