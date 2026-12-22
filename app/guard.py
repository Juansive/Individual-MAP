"""请求来源检查：只接受素材库自己页面发来的操作。

程序虽然只监听本机，但浏览器里打开的任何网页都能往 127.0.0.1 发请求。
不检查的话，别的网页可以冒充用户改数据、公开私密文件，甚至触发发布。
"""
from urllib.parse import urlsplit

from fastapi import Request
from fastapi.responses import PlainTextResponse

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def _is_local(host: str) -> bool:
    """Host 必须是本机地址，防止外面的域名解析到 127.0.0.1 后读取数据（DNS 重绑定）。"""
    try:
        return urlsplit(f"//{host}").hostname in LOCAL_HOSTS
    except ValueError:
        return False


def is_allowed(request: Request) -> bool:
    headers = request.headers
    host = headers.get("host", "").lower()
    if not _is_local(host):
        return False

    safe = request.method in SAFE_METHODS
    # 改数据的请求：来源必须和当前地址完全一致，端口不同也不行。
    # 没有 Origin 的是命令行等非浏览器程序，放行；浏览器跨站提交时一定会带。
    origin = headers.get("origin")
    if not safe and origin is not None and origin.lower() != f"{request.url.scheme}://{host}":
        return False

    # Sec-Fetch-* 由浏览器填写，网页改不了。来自别的网站时，只允许点链接打开普通页面；
    # 图片、脚本、内嵌框架都不行，导出会生成备份文件，也不行。
    if headers.get("sec-fetch-site", "none") not in ("same-origin", "none"):
        return (safe and headers.get("sec-fetch-dest") == "document"
                and not request.url.path.startswith("/export/"))
    return True


async def check_source(request: Request, call_next):
    if not is_allowed(request):
        return PlainTextResponse("已拦截：这个请求不是从素材库自己的页面发来的。", status_code=403)
    return await call_next(request)
