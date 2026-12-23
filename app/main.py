from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app import backup, guard
from app.config import STATIC_DIR, ensure_dirs
from app.db import init_db
from app.routes import entries, export, files, graph, inbox, links, orgs, private, site, skills


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_dirs()
    backup.auto_backup("startup")  # 先备份再动数据库
    init_db()
    yield


app = FastAPI(title="Individual Map", lifespan=lifespan)
app.middleware("http")(guard.check_source)  # 拦住别的网页发来的请求
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

for module in (entries, links, files, inbox, private, skills, orgs, graph, site, export):
    app.include_router(module.router)
