"""公开 / 私密与私密文件夹：二次确认、文件跟着经历、敏感文件名自动私密、文件夹位置、升级。"""
import sqlite3

from sqlmodel import Session, select

from app import config
from app.models import VIS_DEFAULT, VIS_PRIVATE, VIS_PUBLIC, Attachment, Entry, sensitive_word
from tests.conftest import png


def get(model, obj_id):
    from app.db import engine
    with Session(engine) as s:
        obj = s.get(model, obj_id)
        if isinstance(obj, Attachment):
            obj.entry  # 先加载好，离开会话后还能用
        return obj


def file_named(name: str) -> Attachment:
    from app.db import engine
    with Session(engine) as s:
        return s.exec(select(Attachment).where(Attachment.original_name == name)).one()


def test_sensitive_word():
    assert sensitive_word("身份证正面.jpg") == "身份证"
    assert sensitive_word("My_Passport.PDF") == "passport"
    assert sensitive_word("数学建模奖状.png") == ""


def test_new_things_are_not_public(client, make_entry):
    eid = make_entry(kind="project", title="二手平台", files=[("files", ("截图.png", png(b"a"), "image/png"))])
    assert get(Entry, eid).visibility == VIS_DEFAULT
    assert get(Attachment, file_named("截图.png").id).visibility == VIS_DEFAULT


def test_private_needs_confirm_to_leave(client, make_entry):
    eid = make_entry(kind="other", title="体检报告")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PRIVATE})
    assert get(Entry, eid).visibility == VIS_PRIVATE

    # 没确认：公开和移出都被拒绝（第一道保险）
    for value in (VIS_PUBLIC, VIS_DEFAULT):
        resp = client.post(f"/entries/{eid}/visibility", data={"value": value})
        assert "在私密文件夹里，确定要" in resp.text
        assert get(Entry, eid).visibility == VIS_PRIVATE

    # 星图用 JSON：告诉前端需要确认
    resp = client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC}, headers={"Accept": "application/json"})
    assert resp.json()["needConfirm"] is True and resp.json()["ok"] is False

    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC, "confirm": "1"})
    assert get(Entry, eid).visibility == VIS_PUBLIC


def test_file_public_requires_public_entry(client, make_entry):
    eid = make_entry(kind="award", title="国奖", files=[("files", ("证书.png", png(b"c"), "image/png"))])
    att_id = file_named("证书.png").id

    resp = client.post(f"/files/{att_id}/visibility", data={"value": VIS_PUBLIC, "next": f"/entries/{eid}"})
    assert "先公开经历" in resp.text
    assert get(Attachment, att_id).visibility == VIS_DEFAULT

    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/files/{att_id}/visibility", data={"value": VIS_PUBLIC})
    assert get(Attachment, att_id).visibility == VIS_PUBLIC

    # 经历取消公开，文件也跟着变回默认
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_DEFAULT})
    assert get(Attachment, att_id).visibility == VIS_DEFAULT


def test_unassigned_file_cannot_be_public(client):
    client.post("/inbox/upload", files=[("files", ("扫描件.png", png(b"s"), "image/png"))])
    att_id = file_named("扫描件.png").id
    resp = client.post(f"/files/{att_id}/visibility", data={"value": VIS_PUBLIC, "next": "/inbox"})
    assert "没归到经历的文件不能公开" in resp.text


def test_sensitive_upload_goes_private(client, make_entry):
    resp = client.post("/inbox/upload", files=[
        ("files", ("身份证正面.png", png(b"id"), "image/png")),
        ("files", ("奖状.png", png(b"jz"), "image/png")),
    ])
    assert "已自动放进 🔒 私密文件夹" in resp.text
    idcard, award = file_named("身份证正面.png"), file_named("奖状.png")
    assert idcard.visibility == VIS_PRIVATE and idcard.stored_path.startswith("_私密/")
    assert award.visibility == VIS_DEFAULT and award.stored_path.startswith("_待归类/")
    assert (config.VAULT_DIR / idcard.stored_path).exists()

    # 待归类里看不到私密文件，私密文件夹里能看到
    inbox = client.get("/inbox").text
    assert "奖状.png" in inbox and "身份证正面.png" not in inbox
    assert "身份证正面.png" in client.get("/private").text

    # 挂在经历下的敏感文件也自动私密，但留在经历的文件夹里
    make_entry(kind="education", title="本科", start="2021-09", files=[("files", ("学生证.png", png(b"x"), "image/png"))])
    card = file_named("学生证.png")
    assert card.visibility == VIS_PRIVATE and card.stored_path.startswith("2021/")


def test_moving_in_and_out_of_private_folder(client):
    client.post("/inbox/upload", files=[("files", ("扫描001.png", png(b"1"), "image/png"))])
    att_id = file_named("扫描001.png").id

    client.post(f"/files/{att_id}/visibility", data={"value": VIS_PRIVATE})
    att = get(Attachment, att_id)
    assert att.stored_path.startswith("_私密/") and (config.VAULT_DIR / att.stored_path).exists()

    client.post(f"/files/{att_id}/visibility", data={"value": VIS_DEFAULT})          # 没确认，不动
    assert get(Attachment, att_id).visibility == VIS_PRIVATE
    client.post(f"/files/{att_id}/visibility", data={"value": VIS_DEFAULT, "confirm": "1"})
    att = get(Attachment, att_id)
    assert att.visibility == VIS_DEFAULT and att.stored_path.startswith("_待归类/")
    assert (config.VAULT_DIR / att.stored_path).exists()


def test_private_upload_and_scan(client, make_entry):
    client.post("/private/upload", files=[("files", ("照片.png", png(b"p"), "image/png"))])
    assert file_named("照片.png").visibility == VIS_PRIVATE

    # 关键词规则之前存的老文件：扫描能找出来，勾选后放进私密
    from app.db import engine
    make_entry(kind="internship", title="实习", files=[("files", ("实习材料.png", png(b"h"), "image/png"))])
    with Session(engine) as s:
        att = s.exec(select(Attachment).where(Attachment.original_name == "实习材料.png")).one()
        att.original_name = "劳动合同.png"  # 模拟改名，避开上传时的自动识别
        s.add(att)
        s.commit()
        att_id = att.id
    page = client.get("/private?scan=1").text
    assert "劳动合同.png" in page and "文件名含「合同」" in page
    client.post("/private/lock-files", data={"att_id": str(att_id)})
    assert get(Attachment, att_id).visibility == VIS_PRIVATE


def test_graph_has_visibility(client, make_entry):
    eid = make_entry(kind="project", title="公开项目")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    nodes = {n["id"]: n for n in client.get("/api/graph").json()["nodes"]}
    assert nodes[f"entry:{eid}"]["visibility"] == VIS_PUBLIC


def test_add_visibility_migration(client):
    """老数据库（没有 visibility 字段）升级后，全部是默认（不公开）。"""
    from app import migrations
    from app.db import engine
    engine.dispose()
    conn = sqlite3.connect(config.DB_PATH, isolation_level=None)
    for column in ("title_en", "org_en", "role_en", "description_en", "highlights_en"):   # 老数据库也没有英文栏
        conn.execute(f"ALTER TABLE entry DROP COLUMN {column}")
    conn.execute("INSERT INTO entry (kind, title, org, role, level, start, \"end\", description, highlights, featured,"
                 " featured_style, visibility, created_at, updated_at)"
                 " VALUES ('award', '老条目', '', '', '', '', '', '', '', 0, '', '', '2024-01-01', '2024-01-01')")
    conn.execute('ALTER TABLE entry DROP COLUMN visibility')
    conn.execute('ALTER TABLE attachment DROP COLUMN visibility')
    conn.execute("PRAGMA user_version = 1")
    conn.close()

    assert migrations.migrate()[0] == "add_visibility"     # 后面追加的升级也会接着跑
    conn = sqlite3.connect(config.DB_PATH)
    assert conn.execute("SELECT visibility FROM entry WHERE title = '老条目'").fetchone() == ("",)
    assert migrations.column_exists(conn, "attachment", "visibility")
    assert conn.execute("SELECT title_en, highlights_en FROM entry").fetchone() == ("", "")
    conn.close()


def private_entry_with_file(client, make_entry, name: str) -> tuple[int, int]:
    eid = make_entry(kind="other", title="私密经历", files=[("files", (name, png(name.encode()), "image/png"))])
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PRIVATE})
    return eid, file_named(name).id


def test_file_stays_private_after_leaving_private_entry(client, make_entry):
    """删掉私密经历、或把它的文件换到公开的经历，文件仍然私密，公开要先确认。"""
    pub = make_entry(kind="project", title="公开项目")
    client.post(f"/entries/{pub}/visibility", data={"value": VIS_PUBLIC})

    eid, fid = private_entry_with_file(client, make_entry, "甲.png")
    assert "已归到「公开项目」，仍是私密" in client.post(f"/files/{fid}/assign", data={"entry_id": str(pub)}).text
    client.post(f"/files/{fid}/visibility", data={"value": VIS_PUBLIC})
    assert get(Attachment, fid).visibility == VIS_PRIVATE

    eid, fid = private_entry_with_file(client, make_entry, "乙.png")
    assert "1 个私密文件已放进私密文件夹" in client.post(f"/entries/{eid}/delete").text
    att = get(Attachment, fid)
    assert att.visibility == VIS_PRIVATE and att.stored_path.startswith("_私密/")

    eid, fid = private_entry_with_file(client, make_entry, "丙.png")
    assert "已放回私密文件夹" in client.post(f"/files/{fid}/assign", data={"entry_id": ""}).text
    assert get(Attachment, fid).stored_path.startswith("_私密/")


def test_editing_private_entry_keeps_file_setting(client, make_entry):
    """只是改标题、文件跟着改名，不算离开私密经历。"""
    eid, fid = private_entry_with_file(client, make_entry, "丁.png")
    client.post(f"/entries/{eid}/edit", data={"kind": "other", "title": "改了标题"})
    att = get(Attachment, fid)
    assert att.visibility == VIS_DEFAULT and "改了标题" in att.stored_path
