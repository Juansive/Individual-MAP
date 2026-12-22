"""个人主页设置：个人资料、头像、批量设置公开 / 私密、汇总与提醒、备份里带上头像。"""
import zipfile

import pytest
from sqlmodel import Session

from app import config
from app.models import VIS_DEFAULT, VIS_PRIVATE, VIS_PUBLIC, Entry, Profile
from tests.conftest import png


def profile() -> Profile | None:
    from app.db import engine
    with Session(engine) as s:
        return s.get(Profile, 1)


def entry(entry_id: int) -> Entry:
    from app.db import engine
    with Session(engine) as s:
        return s.get(Entry, entry_id)


def test_save_profile_and_links(client):
    assert "还没填姓名" in client.get("/site").text
    client.post("/site/profile", data={
        "name": "张小明", "headline": "软件工程大三", "bio": "喜欢写代码",
        "email": "demo@example.com",
        "links": "GitHub | https://github.com/demo\nblog.example.com\n坏链接 | javascript:alert(1)",
    })
    p = profile()
    assert (p.name, p.headline, p.email) == ("张小明", "软件工程大三", "demo@example.com")
    # 没写协议的补上 https://，javascript: 这种直接丢掉
    assert p.link_items() == [("GitHub", "https://github.com/demo"), ("blog.example.com", "https://blog.example.com")]
    page = client.get("/site").text
    assert "张小明" in page and "还没填姓名" not in page


def test_save_english_fields(client):
    client.post("/site/profile", data={
        "name": "张小明", "name_en": " Xiaoming Zhang ", "headline_en": "Software Engineering · Year 3",
        "status": "open", "status_text": "Seeking a 2027 summer backend internship",
    })
    p = profile()
    assert (p.name_en, p.headline_en, p.status, p.status_text) == (
        "Xiaoming Zhang", "Software Engineering · Year 3", "open", "Seeking a 2027 summer backend internship")
    assert p.status_label() == "OPEN TO WORK"
    page = client.get("/site").text
    assert 'value="Xiaoming Zhang"' in page and '<option value="open" selected>' in page
    # 不认识的状态存成空（不显示）
    client.post("/site/profile", data={"name": "张小明", "status": "<script>"})
    assert profile().status == "" and profile().status_label() == ""


def test_avatar_upload_replace_remove(client):
    client.post("/site/profile", data={"name": "A"}, files={"avatar": ("me.png", png(b"1"), "image/png")})
    first = profile().avatar
    assert first and (config.PROFILE_DIR / first).exists()
    assert client.get("/site/avatar").content == png(b"1")

    client.post("/site/profile", data={"name": "A"}, files={"avatar": ("me2.png", png(b"2"), "image/png")})
    second = profile().avatar
    assert second != first and not (config.PROFILE_DIR / first).exists()  # 旧头像删掉了

    resp = client.post("/site/profile", data={"name": "A"}, files={"avatar": ("x.txt", b"hello", "text/plain")})
    assert "头像没有换" in resp.text and profile().avatar == second

    client.post("/site/profile", data={"name": "A", "remove_avatar": "1"})
    assert profile().avatar == "" and not (config.PROFILE_DIR / second).exists()
    assert client.get("/site/avatar").status_code == 404


def test_full_backup_includes_avatar(client):
    client.post("/site/profile", data={"name": "A"}, files={"avatar": ("me.png", png(b"a"), "image/png")})
    resp = client.get("/export/backup")
    from io import BytesIO
    names = zipfile.ZipFile(BytesIO(resp.content)).namelist()
    assert f"profile/{profile().avatar}" in names


def test_batch_visibility_respects_private(client, make_entry):
    a = make_entry(kind="project", title="项目A")
    b = make_entry(kind="project", title="项目B")
    secret = make_entry(kind="other", title="体检报告")
    client.post(f"/entries/{secret}/visibility", data={"value": VIS_PRIVATE})

    # 没确认：私密的跳过，其余公开
    resp = client.post("/site/batch", data={"entry_id": [str(a), str(b), str(secret)], "value": VIS_PUBLIC, "confirm": "0"})
    assert "2 条经历已公开，1 条私密经历没有改动" in resp.text
    assert (entry(a).visibility, entry(b).visibility, entry(secret).visibility) == (VIS_PUBLIC, VIS_PUBLIC, VIS_PRIVATE)

    # 确认后连私密的也改
    client.post("/site/batch", data={"entry_id": [str(secret)], "value": VIS_DEFAULT, "confirm": "1"})
    assert entry(secret).visibility == VIS_DEFAULT

    resp = client.post("/site/batch", data={"entry_id": [str(a)], "value": VIS_PUBLIC})
    assert "没有需要改动的经历" in resp.text


def test_summary_counts_and_featured_warning(client, make_entry):
    star = make_entry(kind="award", title="国奖", files=[("files", ("证书.png", png(b"c"), "image/png"))])
    other = make_entry(kind="award", title="校奖")
    client.post(f"/entries/{star}/feature")
    page = client.get("/site").text
    assert "代表作「国奖」还没公开" in page

    client.post(f"/entries/{star}/visibility", data={"value": VIS_PUBLIC})
    from app.db import engine
    from app.models import Attachment
    from sqlmodel import select
    with Session(engine) as s:
        att_id = s.exec(select(Attachment)).one().id
    client.post(f"/files/{att_id}/visibility", data={"value": VIS_PUBLIC})

    from app.routes.site import summarize
    with Session(engine) as s:
        summary = summarize(Profile(name="A"), list(s.exec(select(Entry)).all()))
    assert (summary["entries"], summary["files"], summary["featured"]) == (1, 1, 1)
    assert len(summary["warnings"]) == 1 and "没有英文标题" in summary["warnings"][0]
    client.post(f"/entries/{star}/edit", data={"kind": "award", "title": "国奖", "title_en": "National Award"})
    with Session(engine) as s:
        assert summarize(Profile(name="A"), list(s.exec(select(Entry)).all()))["warnings"] == []

    # 筛选
    page = client.get("/site?show=default").text
    assert "校奖" in page and "国奖" not in page
    assert entry(other).visibility == VIS_DEFAULT


@pytest.mark.parametrize("upload, reason", [
    (("x.txt", b"hello", "text/plain"), "只支持 PNG"),
    (("big.png", png(b"0" * (5 * 1024 * 1024)), "image/png"), "太大了"),
])
def test_bad_avatar_keeps_other_changes(client, upload, reason):
    """头像不能用时，同一页填的资料照样保存，原来的头像不动。"""
    client.post("/site/profile", data={"name": "旧名字"}, files={"avatar": ("me.png", png(b"1"), "image/png")})
    old = profile().avatar
    resp = client.post("/site/profile", data={"name": "新名字", "bio": "写了很久的简介"}, files={"avatar": upload})
    assert "个人资料已保存" in resp.text and "头像没有换" in resp.text and reason in resp.text
    p = profile()
    assert (p.name, p.bio, p.avatar) == ("新名字", "写了很久的简介", old)
    assert client.get("/site/avatar").content == png(b"1")
