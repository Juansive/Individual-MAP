"""时间格式：能看懂的统一成 YYYY-MM，看不懂的提示；以前存进去的错误时间不影响星图和网站。"""
import pytest
from sqlmodel import Session

from app import config, vault
from app.dates import parse_month, year_of
from app.models import VIS_PUBLIC, Entry


def get_entry(eid: int) -> Entry:
    from app.db import engine
    with Session(engine) as s:
        return s.get(Entry, eid)


@pytest.mark.parametrize("text", ["2024-05", "2024/5", " 2024.05 ", "2024年5月", "2024 年 05 月", "2024-05-12", "2024年5月12日", "202405"])
def test_readable_formats(text):
    assert parse_month(text) == "2024-05"


@pytest.mark.parametrize("text", ["去年", "2024", "2024-13", "2024-00", "05/2024", "../z", "2024-05/../..", "0024-05", "now"])
def test_unreadable_formats(text):
    assert parse_month(text) is None and year_of(text) is None


def test_empty_is_allowed():
    assert parse_month("  ") == "" and year_of("") is None


def test_bad_time_is_reported_and_rest_is_saved(client, make_entry):
    resp = client.post("/entries/quick", data={"title": "快速记的", "start": "去年"})
    assert "时间「去年」看不懂，没有保存" in resp.text and "已记录「快速记的」" in resp.text
    resp = client.post("/entries/new", data={"title": "斜杠", "start": "2024/05", "end": "2024年8月"},
                       files=[("files", ("a.txt", b"a", "text/plain"))])
    assert "看不懂" not in resp.text and "2024.05 – 2024.08" in resp.text
    assert (config.VAULT_DIR / "2024" / "其他" / "2024-05_斜杠_a.txt").exists()

    # 编辑时填错：保留原来的时间，其他改动照样保存
    eid = make_entry(title="旧标题", start="2024-01", end="2024-02")
    resp = client.post(f"/entries/{eid}/edit", data={"title": "新标题", "start": "../z", "end": "明年"})
    assert "时间「../z」看不懂" in resp.text and "时间「明年」看不懂" in resp.text
    e = get_entry(eid)
    assert (e.title, e.start, e.end) == ("新标题", "2024-01", "2024-02")
    assert client.post(f"/entries/{eid}/edit", data={"title": "新标题", "start": "", "ongoing": "1"}).status_code == 200
    assert (get_entry(eid).start, get_entry(eid).end) == ("", "now")


@pytest.mark.parametrize("bad", ["去年", "../z", "20²4-01"])
def test_old_bad_time_does_not_break_pages(client, make_entry, bad):
    """检查格式之前存进去的错误时间：各个页面照常打开，文件不会放到归档文件夹外面。"""
    from app.db import engine
    eid = make_entry(title="老数据")
    with Session(engine) as s:
        e = s.get(Entry, eid)
        e.start, e.visibility = bad, VIS_PUBLIC
        s.commit()
        assert vault.folder_for(e).as_posix() == "未注明年份/其他"
        assert vault.name_for(e, "a.txt") == "老数据_a.txt"
    for url in ("/", "/?view=list", f"/entries/{eid}", f"/entries/{eid}/edit", "/graph", "/export/markdown", "/site/preview/"):
        assert client.get(url).status_code == 200, url
    node = next(n for n in client.get("/api/graph").json()["nodes"] if n["id"] == f"entry:{eid}")
    assert node["year"] is None
