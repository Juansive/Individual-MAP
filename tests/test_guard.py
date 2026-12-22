"""请求来源检查：别的网页不能冒充用户操作素材库。"""
import pytest

from app import config

HOME = "http://127.0.0.1:8765"


@pytest.mark.parametrize("origin", [
    "http://evil.example", "http://127.0.0.1:8799", "http://localhost:8765", "https://127.0.0.1:8765", "null", ""])
def test_post_from_other_origin_is_blocked(client, origin):
    resp = client.post("/entries/new", data={"title": "冒充的"}, headers={"Origin": origin})
    assert resp.status_code == 403
    assert "冒充的" not in client.get("/").text


def test_cross_site_cannot_publish_private_entry(client, make_entry):
    eid = make_entry(title="私密的", visibility="private")
    resp = client.post(f"/entries/{eid}/visibility", data={"visibility": "public", "confirm": "1"},
                       headers={"Origin": "http://evil.example"})
    assert resp.status_code == 403


@pytest.mark.parametrize("base", [HOME, "http://localhost:8765", "http://[::1]:8765"])
def test_own_pages_still_work(client, base):
    resp = client.post(f"{base}/entries/new", data={"title": "自己写的"},
                       headers={"Origin": base, "Sec-Fetch-Site": "same-origin"})
    assert resp.status_code == 200
    assert "自己写的" in client.get("/").text


@pytest.mark.parametrize("host", ["evil.example", "127.0.0.1.evil.example", "localhost.evil.example:8765", "[bad", ""])
def test_unknown_host_is_blocked(client, host):
    assert client.get("/", headers={"Host": host}).status_code == 403


def test_cross_site_can_only_open_pages(client):
    def get(path, dest, site="cross-site"):
        return client.get(path, headers={"Sec-Fetch-Site": site, "Sec-Fetch-Dest": dest}).status_code

    assert get("/", "document") == 200  # 从别处点链接进来
    assert get("/", "iframe") == 403  # 套在别的网页里骗点击
    assert get("/api/graph", "script") == 403
    before = len(list(config.BACKUP_DIR.iterdir()))
    assert get("/export/backup", "image") == 403
    assert get("/export/backup", "document", "same-site") == 403
    assert len(list(config.BACKUP_DIR.iterdir())) == before
    assert get("/export/backup", "document", "same-origin") == 200
