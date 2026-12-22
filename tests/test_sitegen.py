"""个人网站生成：只出现公开的内容、文件改名、转义、覆盖时保留 .git、本地预览。"""

import re

from sqlmodel import Session, select

from app import config, sitegen
from app.models import VIS_PRIVATE, VIS_PUBLIC, Attachment
from tests.conftest import png


def build_files() -> dict[str, bytes]:
    from app.db import engine
    with Session(engine) as s:
        return sitegen.render(sitegen.collect(s))


def att_id(name: str) -> int:
    from app.db import engine
    with Session(engine) as s:
        return s.exec(select(Attachment).where(Attachment.original_name == name)).one().id


def test_only_public_content(client, make_entry):
    pub = make_entry(kind="project", title="公开项目", description="公开的描述", skills="Python",
                     files=[("files", ("项目截图.png", png(b"pub"), "image/png")),
                            ("files", ("内部文档.png", png(b"hid"), "image/png"))])
    make_entry(kind="project", title="没公开的项目", skills="秘密技能")
    secret = make_entry(kind="other", title="体检报告", files=[("files", ("体检单.png", png(b"sec"), "image/png"))])
    client.post(f"/entries/{pub}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/files/{att_id('项目截图.png')}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/entries/{secret}/visibility", data={"value": VIS_PRIVATE})

    files = build_files()
    html = files["index.html"].decode()
    assert "公开项目" in html and "公开的描述" in html and "Python" in html
    for leaked in ("没公开的项目", "秘密技能", "体检报告", "体检单", "内部文档", "项目截图"):
        assert leaked not in html
    # 只复制公开的那个文件，并且改名，不带原来的存放路径
    copied = [p for p in files if p.startswith("files/")]
    assert copied == [f"files/f{att_id('项目截图.png')}.png"]
    assert files[copied[0]] == png(b"pub")
    assert "vault" not in html and "_私密" not in html


def test_profile_avatar_links_and_escaping(client, make_entry):
    client.post("/site/profile", data={
        "name": "<b>小明</b>", "headline": "后端方向",
        "links": "GitHub | https://github.com/demo\n坏 | javascript:alert(1)",
    }, files={"avatar": ("me.png", png(b"av"), "image/png")})
    eid = make_entry(kind="award", title="<script>alert(1)</script>")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})

    files = build_files()
    html = files["index.html"].decode()
    assert "<script>alert(1)</script>" not in html and "&lt;script&gt;" in html
    assert "<b>小明</b>" not in html and "&lt;b&gt;小明" in html
    assert 'href="https://github.com/demo"' in html and "javascript:" not in html
    assert files["assets/avatar.png"] == png(b"av")
    assert "assets/site.css" in files and ".nojekyll" in files


def test_featured_section(client, make_entry):
    star = make_entry(kind="competition", title="建模国一")
    hidden_star = make_entry(kind="competition", title="没公开的代表作")
    for eid in (star, hidden_star):
        client.post(f"/entries/{eid}/feature")
    client.post(f"/entries/{star}/visibility", data={"value": VIS_PUBLIC})
    html = build_files()["index.html"].decode()
    # 代表作不单独成块，在列表里用金色标出（行带 featured，标题后有代表作徽记）
    assert 'class="row featured"' in html and "Featured · Crown" in html
    assert "建模国一" in html and "没公开的代表作" not in html


def test_write_keeps_git_and_removes_stale(client, tmp_path):
    out = tmp_path / "site"
    (out / ".git").mkdir(parents=True)
    (out / ".git" / "HEAD").write_text("ref: refs/heads/main")
    (out / "files").mkdir()
    (out / "files" / "old.png").write_bytes(b"old")  # 上次公开、这次取消公开的文件
    sitegen.write({"index.html": b"<html></html>"}, out)
    assert (out / ".git" / "HEAD").exists()
    assert not (out / "files").exists()
    assert (out / "index.html").read_bytes() == b"<html></html>"


def test_preview_route(client, make_entry):
    eid = make_entry(kind="project", title="预览项目")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    resp = client.get("/site/preview/")
    assert resp.status_code == 200 and "预览项目" in resp.text
    assert (config.SITE_DIR / "index.html").exists()
    assert client.get("/site/preview/assets/site.css").status_code == 200
    assert client.get("/site/preview/../map.db").status_code == 404
    assert client.get("/site/preview/%2e%2e/map.db").status_code == 404


def test_visitor_graph_is_sanitized(client, make_entry):
    """访客星图的数据：只有公开经历；没有本地链接、待完善、升级提示；卫星不带没公开文件的名字。"""
    import json
    client.post("/site/profile", data={"name": "张小明"})
    pub = make_entry(kind="project", title="公开项目", start="2024-01", description="描述",
                     highlights="服务 2000+ 用户\n日活 300", skills="Python、FastAPI、SQL",
                     files=[("files", ("公开截图.png", png(b"1"), "image/png")),
                            ("files", ("内部设计稿.png", png(b"2"), "image/png"))])
    hidden = make_entry(kind="project", title="没公开的项目")
    client.post(f"/entries/{pub}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/files/{att_id('公开截图.png')}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/entries/{pub}/links", data={"relation": "related", "target_id": str(hidden)})

    files = build_files()
    graph = json.loads(files["data/graph.json"])
    raw = files["data/graph.json"].decode()
    nodes = {n["id"]: n for n in graph["nodes"]}
    assert nodes["me"]["label"] == "张小明"
    assert f"entry:{hidden}" not in nodes and "没公开的项目" not in raw
    assert not any(l["type"] == "relation" for l in graph["links"])  # 关联的另一头没公开
    node = nodes[f"entry:{pub}"]
    assert "url" not in node and "visibility" not in node
    assert node["issues"] == [] and node["nextSteps"] == [] and node["files"] == 1
    assert "内部设计稿" not in raw and "公开截图" not in raw and "Proof 1" in raw  # 公开文件也不带原文件名
    assert all("url" not in n for n in graph["nodes"]) and "/entries/" not in raw
    assert all(n.get("nextSteps", []) == [] for n in graph["nodes"])
    # 星图页面和它要用的文件都在
    for path in ("starmap.html", "assets/graph.js", "assets/graph-lib.js", "assets/ships.js", "assets/graph.css"):
        assert path in files
    assert 'href="starmap.html"' in files["index.html"].decode()   # 星图下方的“进入 3D”


def page() -> dict:
    from app.db import engine
    with Session(engine) as s:
        return sitegen.page_data(sitegen.collect(s))


def test_page_data_for_new_design(client, make_entry):
    """新页面用的数据：按类型分组、编号连续、英文组名、只含公开内容，邮箱拆开。"""
    client.post("/site/profile", data={"name": "张小明", "email": "xm@example.com", "status": "open",
                                       "status_text": "Seeking an internship", "headline_en": "SE · Year 3"})
    edu = make_entry(kind="education", title="某大学", start="2024-09", end="now", description="本科在读")
    p1 = make_entry(kind="project", title="新项目", start="2026-01", skills="Python, FastAPI",
                    highlights="做了 3 个接口", files=[("files", ("截图.png", png(b"s"), "image/png")),
                                                       ("files", ("草稿.png", png(b"d"), "image/png"))])
    p2 = make_entry(kind="project", title="老项目", start="2025-03")
    make_entry(kind="award", title="没公开的奖")
    for eid in (edu, p1, p2):
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/files/{att_id('截图.png')}/visibility", data={"value": VIS_PUBLIC})
    client.post(f"/entries/{p1}/feature")

    d = page()
    assert d["profile"]["nameEn"] == "张小明"                      # 没填英文名就用中文名
    assert (d["profile"]["status"], d["profile"]["statusText"]) == ("OPEN TO WORK", "Seeking an internship")
    assert d["profile"]["email"] == ["xm", "example.com"]
    assert [(k["key"], k["en"], k["count"]) for k in d["kinds"]] == [("education", "EDUCATION", 1),
                                                                     ("project", "PROJECTS", 2)]
    # 类型顺序 → 组内时间倒序，编号连续
    assert [(e["no"], e["title"]) for e in d["entries"]] == [("01", "某大学"), ("02", "新项目"), ("03", "老项目")]
    new = d["entries"][1]
    assert new["skills"] == ["Python", "FastAPI"] and new["points"] == ["做了 3 个接口"]
    assert new["fx"] == "spotlight" and new["fxName"] == "Spotlight"
    assert new["files"] == [{"path": f"files/f{att_id('截图.png')}.png", "name": "Proof 1", "image": True}]
    assert 1 <= new["lv"] <= 5 and d["entries"][0]["end"] == "now"
    assert [e["date"] for e in d["entries"]] == ["2024.09 — NOW", "2026.01", "2025.03"]
    assert d["stats"] == {"years": 3, "since": 2024, "skills": 2, "featured": 1}
    text = str(d)
    assert "没公开的奖" not in text and "草稿" not in text and "xm@example.com" not in text


def test_display_font_is_bundled(client):
    """英文大字的字体和它的开源许可随网站一起发布，不从外部加载。"""
    files = build_files()
    font = files["assets/fonts/BarlowCondensed-Bold.ttf"]
    assert font[:4] == b"\x00\x01\x00\x00" and len(font) > 50_000       # 真的 TrueType 字体
    assert b"SIL Open Font License" in files["assets/fonts/OFL.txt"]
    css = files["assets/site.css"].decode()
    assert 'url("fonts/BarlowCondensed-Bold.ttf")' in css and "googleapis" not in css


def test_new_page_layout(client, make_entry):
    """新页面：首屏用英文名和状态，经历按组排、编号连续，数据以 JSON 给脚本用；邮箱不以完整地址出现。"""
    client.post("/site/profile", data={"name": "张小明", "name_en": "Xiaoming Zhang", "email": "xm@example.com",
                                       "status": "open", "status_text": "Seeking an internship"})
    for kind, title in (("education", "某大学"), ("project", "项目甲")):
        eid = make_entry(kind=kind, title=title, start="2025-09")
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    files = build_files()
    html = files["index.html"].decode()
    assert '<h1 class="name" id="name">Xiaoming Zhang</h1>' in html
    assert "OPEN TO WORK" in html and "— Seeking an internship" in html
    assert 'id="group-education"' in html and 'id="group-project"' in html
    assert 'id="exp-01"' in html and 'id="exp-02"' in html
    assert '<script type="application/json" id="page-data">' in html and "assets/site.js" in files
    assert "xm@example.com" not in html and "data-mail" in html


def test_page_data_related(client, make_entry):
    """相关经历：手动关联 > 同一机构 > 共同技能；机构都没填不算相关；没公开的不出现。"""
    def add(title, **fields):
        eid = make_entry(kind="project", title=title, **fields)
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
        return eid

    a = add("甲", start="2026-05", org="某大学", skills="Python, SQL")
    add("乙", start="2026-04", org="某大学")
    add("丙", start="2026-03", skills="SQL")
    d = add("丁", start="2026-02")
    add("戊", start="2026-01")
    hidden = make_entry(kind="project", title="没公开的", org="某大学", skills="Python")
    client.post(f"/entries/{a}/links", data={"relation": "produced", "target_id": str(d)})
    client.post(f"/entries/{a}/links", data={"relation": "produced", "target_id": str(hidden)})

    rel = {e["title"]: e["rel"] for e in page()["entries"]}
    assert rel["甲"] == [{"id": 4, "why": "Led to"}, {"id": 2, "why": "某大学"}, {"id": 3, "why": "SQL"}]
    assert rel["丁"] == [{"id": 1, "why": "Came from"}]
    assert rel["戊"] == []


def test_split_bio():
    """简介第一句当引言大字，其余是正文；没有标点就整段当引言。"""
    split = lambda bio: {k: v for k, v in sitegen._split_bio(bio).items() if k != "long"}
    assert split("我喜欢写后端。做过订单系统。\n也写前端") == {"lead": "我喜欢写后端。", "rest": "做过订单系统。\n也写前端"}
    assert split("I use Python 3.12 daily. Also Go.") == {"lead": "I use Python 3.12 daily.", "rest": "Also Go."}
    assert split("第一行\n第二行") == {"lead": "第一行", "rest": "第二行"}
    assert split("没有标点") == {"lead": "没有标点", "rest": ""}
    assert split("  ") == {"lead": "", "rest": ""}


def test_about_skills_and_outro(client, make_entry):
    """经历后面的几屏：关于我、技能、结尾；没填的内容不出现空板块。"""
    html = build_files()["index.html"].decode()
    for block in ('id="about"', 'id="skills"', 'id="contact"', 'class="marquee"'):
        assert block not in html

    client.post("/site/profile", data={"name": "张小明", "bio": "喜欢后端。<i>也写前端</i>", "email": "xm@example.com",
                                       "links": "GitHub | https://github.com/demo"},
                files={"avatar": ("me.png", png(b"av"), "image/png")})
    eid = make_entry(kind="project", title="项目甲", start="2026-01", skills="Python")
    make_entry(kind="project", title="没公开的", start="2020-01", skills="秘密技能")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    html = build_files()["index.html"].decode()
    assert "喜欢后端。" in html and "&lt;i&gt;也写前端" in html and "<i>也写前端" not in html
    assert 'id="skills"' in html and "秘密技能" not in html
    assert "1 EXPERIENCE<" in html and "1 YEAR<" in html and "0 FEATURED" not in html
    assert '<img class="avatar" src="assets/avatar.png"' in html and "SAY HELLO" in html
    assert "xm@example.com" not in html


def test_site_is_self_contained(client, make_entry):
    """网站不引用外部文件；页面里用到的资源都生成了；site.js 要找的元素页面里都有。"""
    eid = make_entry(kind="project", title="项目甲", start="2026-01", skills="Python")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    client.post("/site/profile", data={"name": "张小明", "status": "open", "bio": "你好。"})
    out = build_files()
    html, js, css = (out[p].decode() for p in ("index.html", "assets/site.js", "assets/site.css"))

    for text in (html, js, css):
        assert "http://" not in text and "https://" not in text
    for ref in re.findall(r'(?:src|href)="([^"#:]+)', html):
        assert ref in out, ref
    for ref in re.findall(r"url\(([^)]+)\)", css):
        assert "assets/" + ref.strip("\"'") in out, ref

    ids = set(re.findall(r'\sid="([^"]+)"', html))
    needed = set(re.findall(r'\$\("#([\w-]+)["\s]', js))
    assert {"hero", "atlas", "outro", "again"} <= needed
    assert needed <= ids


def test_starmap_links_both_ways(client, make_entry):
    """首页能进 3D 星图，星图里“返回主页”回到星图那一屏。"""
    eid = make_entry(kind="project", title="项目甲", start="2026-01")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    out = build_files()
    assert 'href="starmap.html"' in out["index.html"].decode() and 'id="atlas"' in out["index.html"].decode()
    assert 'class="back" href="index.html#atlas"' in out["starmap.html"].decode()


def test_write_only_touches_changed_files(tmp_path):
    out = tmp_path / "site"
    sitegen.write({"a.html": b"1", "files/f1.png": b"x", "files/f2.png": b"y"}, out)
    before = (out / "a.html").stat().st_mtime_ns
    sitegen.write({"a.html": b"1", "files/f1.png": b"z"}, out)
    assert (out / "a.html").stat().st_mtime_ns == before
    assert sorted(p.name for p in out.rglob("*") if p.is_file()) == ["a.html", "f1.png"]
    assert (out / "files/f1.png").read_bytes() == b"z"


def test_preview_opened_many_times_at_once(client, make_entry):
    from concurrent.futures import ThreadPoolExecutor
    eid = make_entry(kind="project", title="预览项目")
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    urls = ["/site/preview/", "/site/preview/assets/site.css", "/site/preview/data/graph.json"] * 8
    client.get(urls[0])
    with ThreadPoolExecutor(8) as pool:
        assert {r.status_code for r in pool.map(client.get, urls)} == {200}


def test_english_content_and_fallback(client, make_entry):
    """填了英文的显示英文，没填的显示中文；同一机构填一次英文就够；级别、类型、关联自动翻译。"""
    import json
    client.post("/site/profile", data={"name": "张小明", "name_en": "Xiaoming Zhang", "bio": "中文简介。",
                                       "bio_en": "I build backends. Also some frontend."})
    a = make_entry(kind="project", title="校园二手平台", title_en="Campus Marketplace", org="星河大学", org_en="Galaxy University",
                   role="负责人", role_en="Team Lead", level="国家级", start="2026-01", end="now", description="中文描述",
                   description_en="A marketplace for students.", highlights="服务 2000 人", highlights_en="- Served 2,000 users",
                   skills="数据分析")
    b = make_entry(kind="award", title="只有中文的奖", org="星河大学", start="2025-01")
    client.post("/skills/1/update", data={"name": "数据分析", "name_en": "Data Analysis"})
    client.post(f"/entries/{a}/links", data={"relation": "produced", "target_id": str(b)})
    for eid in (a, b):
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})

    d = page()
    first, second = d["entries"]
    assert (first["title"], first["org"], first["role"], first["level"]) == (
        "Campus Marketplace", "Galaxy University", "Team Lead", "National")
    assert first["desc"] == "A marketplace for students." and first["points"] == ["Served 2,000 users"]
    assert first["skills"] == ["Data Analysis"] and first["rel"][0]["why"] == "Led to"
    assert second["title"] == "只有中文的奖" and second["org"] == "Galaxy University"
    assert d["about"]["lead"] == "I build backends."

    files = build_files()
    html = files["index.html"].decode()
    assert '<html lang="en"' in html and "<title>Xiaoming Zhang" in html and "校园二手平台" not in html
    graph = json.loads(files["data/graph.json"])
    nodes = {n["id"]: n for n in graph["nodes"]}
    node = nodes[f"entry:{a}"]
    assert (node["label"], node["period"], node["kindLabel"]) == ("Campus Marketplace", "2026.01 — NOW", "Projects")
    assert nodes["me"]["label"] == "Xiaoming Zhang" and nodes["kind:award"]["label"] == "Honors"
    assert {n["label"] for n in graph["nodes"] if n["type"] in ("org", "skill")} == {"Galaxy University", "Data Analysis"}
    link = next(l for l in graph["links"] if l["type"] == "relation")
    assert (link["outLabel"], link["inLabel"]) == ("Led to", "Came from")


def test_private_org_english_not_leaked(client, make_entry):
    """没公开的经历里填的英文机构名，不会借着“同一机构自动用上”跑到网站上。"""
    pub = make_entry(kind="project", title="甲", org="某公司")
    make_entry(kind="project", title="乙", org="某公司", org_en="Secret Codename Inc")
    client.post(f"/entries/{pub}/visibility", data={"value": VIS_PUBLIC})
    assert all(b"Secret Codename" not in content for content in build_files().values())


def test_visitor_pages_have_no_chinese_ui(client):
    """访客星图页面的界面文字全是英文（注释除外）；中英对照没有漏项。"""
    from app import english
    from app.levels import ENTRY_LEVEL_NAMES, EVOLUTION_PATHS, KIND_LEVEL_NAMES
    from app.models import ENTRY_KINDS, FEATURED_STYLES, RELATIONS, SKILL_CATEGORIES
    html = build_files()["starmap.html"].decode()
    visible = re.sub(r"<style>.*?</style>|<!--.*?-->|//[^\n]*", "", html, flags=re.S)
    assert not english.has_chinese(visible)
    for en, zh in ((english.KIND_EN, ENTRY_KINDS), (english.SKILL_EN, SKILL_CATEGORIES), (english.FEATURED_EN, FEATURED_STYLES),
                   (english.RELATION_EN, RELATIONS), (english.ENTRY_LEVEL_EN, ENTRY_LEVEL_NAMES),
                   (english.KIND_LEVEL_EN, KIND_LEVEL_NAMES), (english.PATH_EN, EVOLUTION_PATHS)):
        assert set(en) == set(zh)
    assert all(len(english.PATH_EN[k][1]) == len(p.stage_names) for k, p in EVOLUTION_PATHS.items())


def test_english_fields_survive_other_forms(client, make_entry):
    """英文栏：编辑页能看到和修改；不带英文栏的提交不会清掉；会出现在发布清单里检查敏感内容。"""
    from app import publish
    from app.db import engine
    eid = make_entry(kind="project", title="甲", title_en="Alpha", description_en="Call 13800000000")
    assert 'value="Alpha"' in client.get(f"/entries/{eid}/edit").text
    client.post(f"/entries/{eid}/edit", data={"kind": "project", "title": "甲改"})
    client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    with Session(engine) as s:
        d = publish.diff(None, publish.snapshot(sitegen.collect(s)))
    assert ("英文标题", "", "Alpha") in d.added_entries[0].fields and "英文描述" in d.added_entries[0].flagged
    client.post(f"/entries/{eid}/edit", data={"kind": "project", "title": "甲改", "title_en": ""})
    assert page()["entries"][0]["title"] == "甲改"


def test_icon_and_share_card(client, make_entry):
    """图标和分享卡片都会生成；卡片同样内容画出来一样；填了发布地址才写 og:image 的完整网址。"""
    import io
    from PIL import Image
    client.post("/site/profile", data={"name": "张小明", "name_en": "Xiaoming Zhang", "status": "open"})
    empty = build_files()["assets/card.png"]                 # 一条经历都没有也能画
    for kind, start, end in (("project", "2024-03", "now"), ("award", "", ""), ("award", "2025", "")):
        eid = make_entry(kind=kind, title="甲", start=start, end=end)
        client.post(f"/entries/{eid}/visibility", data={"value": VIS_PUBLIC})
    first, second = build_files(), build_files()
    card = Image.open(io.BytesIO(first["assets/card.png"]))
    assert card.size == (1200, 630) and first["assets/card.png"] == second["assets/card.png"] != empty
    assert Image.open(io.BytesIO(first["assets/icon-180.png"])).size == (180, 180) and b"<svg" in first["assets/favicon.svg"]
    html = first["index.html"].decode()
    assert 'href="assets/favicon.svg"' in html and 'property="og:title" content="Xiaoming Zhang"' in html
    assert "og:image" not in html

    client.post("/site/publish-settings", data={"repo_url": "https://github.com/demo/demo.github.io.git", "branch": "main"})
    html = build_files()["index.html"].decode()
    assert 'property="og:image" content="https://demo.github.io/assets/card.png"' in html


def test_share_card_chinese_name_without_font(monkeypatch):
    """没填英文名就画中文名；电脑上没有中文字体时也不出错。"""
    from app import sharecard
    data = {"profile": {"nameEn": "张小明", "headlineEn": "后端", "status": ""}, "entries": [], "kinds": [], "year": 2026,
            "stats": {"years": 0, "skills": 0}}
    assert sharecard.draw_card(data)
    monkeypatch.setattr(sharecard, "CN_FONTS", ())
    assert sharecard.draw_card(data)
