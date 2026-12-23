"""机构：同一家的不同写法归到一起；机构页的改名、合并。"""
from sqlmodel import Session, select

from app.db import engine
from app.models import Entry
from app.orgs import canonical_names, group_orgs, org_names


def entry(org, org_en=""):
    return Entry(title="x", org=org, org_en=org_en)


def org_nodes(client):
    return {n["label"]: n["count"] for n in client.get("/api/graph").json()["nodes"] if n["type"] == "org"}


def saved():
    with Session(engine) as s:
        return {e.title: (e.org, e.org_en) for e in s.exec(select(Entry)).all()}


def test_spacing_case_and_width_are_same_org():
    names = canonical_names([entry("星河大学"), entry("星河 大学"), entry("星河大学"), entry("ＡＣＭ"), entry("acm")])
    assert names["星河 大学"] == "星河大学"
    assert len(set(names.values())) == 2


def test_english_name_joins_chinese_org():
    entries = [entry("Galaxy University"), entry("galaxy  university"), entry("星河大学", "Galaxy University")]
    assert list(group_orgs(entries)) == ["星河大学"]
    assert set(org_names(entries).values()) == {"Galaxy University"}


def test_similar_or_ambiguous_names_stay_apart():
    # 学校和学院不是一家；两家中文机构填了同一个英文名，也不自动并
    entries = [entry("星河大学", "Galaxy"), entry("星河大学计算机学院", "Galaxy"), entry("Galaxy"), entry("")]
    assert set(group_orgs(entries)) == {"星河大学", "星河大学计算机学院", "Galaxy"}


def test_graph_has_one_node_per_org(client, make_entry):
    make_entry(kind="project", title="A", org="星河大学", org_en="Galaxy University")
    make_entry(kind="project", title="B", org="Galaxy University")
    make_entry(kind="project", title="C", org="星河 大学")
    assert org_nodes(client) == {"星河大学": 3}
    ids = {n["id"] for n in client.get("/api/graph").json()["nodes"]}
    assert all(l["target"] in ids for l in client.get("/api/graph").json()["links"])
    assert saved()["B"] == ("Galaxy University", "")   # 只是显示时归到一起，不改数据


def test_merge_changes_entries_and_keeps_english(client, make_entry):
    make_entry(kind="project", title="A", org="星河大学")
    make_entry(kind="project", title="B", org="Galaxy University")
    make_entry(kind="project", title="C", org="别的公司")
    resp = client.post("/orgs/merge", data={"org": "Galaxy University", "target": "星河大学"})
    assert "改了 1 条经历" in resp.text
    assert saved() == {"A": ("星河大学", "Galaxy University"), "B": ("星河大学", "Galaxy University"),
                       "C": ("别的公司", "")}


def test_merge_needs_two_known_orgs(client, make_entry):
    make_entry(kind="project", title="A", org="星河大学")
    for target in ("", "星河大学", "没有这家"):
        assert "请选择" in client.post("/orgs/merge", data={"org": "星河大学", "target": target}).text
    assert saved() == {"A": ("星河大学", "")}


def test_rename_unifies_spellings_but_never_merges(client, make_entry):
    make_entry(kind="project", title="A", org="星河大学")
    make_entry(kind="project", title="B", org="星河 大学")
    make_entry(kind="project", title="C", org="青禾科技")
    assert "也写作" in client.get("/orgs").text
    assert "合并到" in client.post("/orgs/update", data={"org": "青禾科技", "name": "星河大学"}).text
    assert saved()["C"][0] == "青禾科技"
    client.post("/orgs/update", data={"org": "星河大学", "name": "星河理工", "name_en": "GIT"})
    assert saved()["A"] == saved()["B"] == ("星河理工", "GIT")
    assert "不能为空" in client.post("/orgs/update", data={"org": "青禾科技", "name": " "}).text


def test_form_suggests_known_orgs(client, make_entry):
    make_entry(kind="project", title="A", org="星河大学")
    assert "<option>星河大学</option>" in client.get("/entries/new").text
