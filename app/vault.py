"""证明文件归档。

文件统一存到 data/vault/ 下：
    vault/2024/奖项荣誉/2024-05_数学建模省一等奖_证书.jpg
    vault/_待归类/扫描件001.pdf
    vault/_私密/身份证正面.jpg      （私密、且没归到条目的文件）
同一个文件（内容相同）只存一份；删除时移到 data/trash/，不直接删掉。

文件和数据库要一起成功或一起失败：移动、新存的文件先记在会话里（_log_move），
数据库提交成功就清掉记录；没提交成功，db.get_session 会调用 undo_moves() 把文件放回原处。
"""
import hashlib
import mimetypes
import re
from datetime import datetime
from pathlib import Path
from typing import Optional

from sqlalchemy import event
from sqlalchemy.orm import object_session
from sqlmodel import Session, select

from app.config import TRASH_DIR, VAULT_DIR
from app.dates import parse_month, year_of
from app.models import VIS_DEFAULT, VIS_PRIVATE, VIS_PUBLIC, Attachment, Entry, kind_of

mimetypes.add_type("image/webp", ".webp")  # Python 3.12 还不认识 WebP

INBOX_FOLDER = "_待归类"
PRIVATE_FOLDER = "_私密"
_INVALID = re.compile(r'[\\/:*?"<>|\s\x00-\x1f]+')
_EXT = re.compile(r"\.[a-z0-9]{1,10}")


# ---------- 文件和数据库保持一致 ----------

def _log_move(session: Optional[Session], src: Optional[Path], dest: Path) -> None:
    """记下一次文件改动：从 src 移到 dest；src 为 None 表示 dest 是新存的文件。"""
    if session is not None:
        session.info.setdefault("file_moves", []).append((src, dest))


@event.listens_for(Session, "after_commit")
def _forget_moves(session: Session) -> None:
    session.info.pop("file_moves", None)


def undo_moves(session: Session) -> None:
    """数据库没提交成功：倒着把文件放回原处，新存的删掉。已经提交的不受影响。"""
    for src, dest in reversed(session.info.pop("file_moves", [])):
        try:
            if src is None:
                dest.unlink(missing_ok=True)
            elif dest.exists():
                src.parent.mkdir(parents=True, exist_ok=True)
                dest.rename(src)
        except OSError:
            pass  # 放不回去的，之后“整理全部文件”能按内容找回


# ---------- 命名 ----------


def safe_name(text: str, max_len: int = 40) -> str:
    """把任意文字变成安全的文件名片段。"""
    text = _INVALID.sub("_", text).strip("._")
    return text[:max_len] or "未命名"


def folder_for(entry: Optional[Entry], private: bool = False) -> Path:
    """文件应该放的文件夹。挂在条目下的私密文件留在条目的文件夹里，只有没归类的才放进 _私密。"""
    if entry is None:
        return Path(PRIVATE_FOLDER if private else INBOX_FOLDER)
    return Path(str(year_of(entry.start) or "未注明年份")) / safe_name(kind_of(entry.kind).label)


def name_for(entry: Optional[Entry], original_name: str) -> str:
    original = Path(original_name)
    stem, ext = original.stem, original.suffix.lower()
    if not _EXT.fullmatch(ext):  # 不像扩展名（太长、有特殊字符）：当成名字的一部分，免得存不进去
        stem, ext = original.name.replace(".", "_"), ""
    if entry is None:
        return safe_name(stem, 60) + ext
    month = parse_month(entry.start)
    prefix = f"{month}_" if month else ""
    return f"{prefix}{safe_name(entry.title)}_{safe_name(stem, 20)}{ext}"


def unique_path(folder: Path, name: str) -> Path:
    """目标文件已存在时自动加 _2、_3 …"""
    path = folder / name
    n = 2
    while path.exists():
        path = folder / f"{Path(name).stem}_{n}{Path(name).suffix}"
        n += 1
    return path


def file_path(att: Attachment) -> Path:
    return VAULT_DIR / att.stored_path


def find_by_hash(session: Session, digest: str) -> Optional[Attachment]:
    return session.exec(select(Attachment).where(Attachment.sha256 == digest)).first()


def save_upload(session: Session, data: bytes, original_name: str,
                entry: Optional[Entry], private: bool = False) -> tuple[Attachment, bool]:
    """保存上传的文件。返回 (附件, 是否新建)；内容重复时返回已有的附件。private=True 时存为私密文件。"""
    digest = hashlib.sha256(data).hexdigest()
    existing = find_by_hash(session, digest)
    if existing:
        return existing, False

    folder = VAULT_DIR / folder_for(entry, private)
    folder.mkdir(parents=True, exist_ok=True)
    path = unique_path(folder, name_for(entry, original_name))
    att = Attachment(
        entry_id=entry.id if entry else None,
        original_name=original_name,
        stored_path=path.relative_to(VAULT_DIR).as_posix(),
        sha256=digest,
        mime=mimetypes.guess_type(original_name)[0] or "application/octet-stream",
        size=len(data),
        visibility=VIS_PRIVATE if private else VIS_DEFAULT,
    )
    session.add(att)
    session.flush()  # 先确认数据库能写入，再落盘，避免留下没有记录的孤儿文件
    _log_move(session, None, path)
    path.write_bytes(data)
    return att, True


def assign(att: Attachment, entry: Optional[Entry]) -> None:
    """把文件归到某个条目（entry 为 None 则放回待归类，私密文件放回私密文件夹），同时移动到对应文件夹。

    文件正被别的程序打开、移不动时就留在原处，位置照实记着，之后“整理全部文件”会再移。"""
    # 私密经历下的文件本来就按私密处理：离开那条经历后仍然私密，要公开还得再确认
    if att.entry is not None and att.entry.visibility == VIS_PRIVATE and (entry is None or entry.id != att.entry_id):
        att.visibility = VIS_PRIVATE
    # 公开的文件要求所属经历也公开：换到没公开的经历（或放回待归类）就取消公开
    if att.visibility == VIS_PUBLIC and (entry is None or entry.visibility != VIS_PUBLIC):
        att.visibility = VIS_DEFAULT
    src = file_path(att)
    folder = VAULT_DIR / folder_for(entry, att.visibility == VIS_PRIVATE)
    folder.mkdir(parents=True, exist_ok=True)
    dest = unique_path(folder, name_for(entry, att.original_name))
    moved = True
    if src.exists():
        try:
            src.rename(dest)
            _log_move(object_session(att), src, dest)
        except PermissionError:
            moved = False
    if moved:
        att.stored_path = dest.relative_to(VAULT_DIR).as_posix()
    att.entry_id = entry.id if entry else None


def expected_path(att: Attachment) -> Path:
    """按当前条目信息，这个文件“应该”放在哪（相对 vault）。"""
    return folder_for(att.entry, att.visibility == VIS_PRIVATE) / name_for(att.entry, att.original_name)


def is_organized(att: Attachment) -> bool:
    current, expected = Path(att.stored_path), expected_path(att)
    if current.parent != expected.parent:
        return False
    # 重名时自动加的 _2、_3 也算整理好了
    pattern = re.escape(expected.stem) + r"(_\d+)?" + re.escape(expected.suffix)
    return re.fullmatch(pattern, current.name) is not None


def organize(att: Attachment) -> bool:
    """文件位置和条目信息对不上（比如改了标题或时间）就移过去；返回是否移动了。"""
    if is_organized(att):
        return False
    before = att.stored_path
    assign(att, att.entry)
    return att.stored_path != before


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def find_lost(session: Session) -> tuple[int, set[int]]:
    """数据库记的位置和实际文件对不上时（比如恢复了旧快照、手动改过名），按内容找回。

    返回 (找回几个, 找不到的附件 id)。归档文件夹里没有的，再到回收文件夹里找。
    内容被用户改过、但还在原位置的文件不算丢。
    """
    atts = session.exec(select(Attachment)).all()
    on_disk: dict[str, list[Path]] = {}
    for path in VAULT_DIR.rglob("*"):
        if path.is_file():
            on_disk.setdefault(_digest(path), []).append(path)
    owned = {p for att in atts for p in on_disk.get(att.sha256, [])}  # 内容已经认出主人的文件

    found, missing, trashed = 0, set(), None
    for att in atts:
        path, same = file_path(att), on_disk.get(att.sha256, [])
        if path in same or (not same and path.is_file() and path not in owned):
            continue
        if same:
            att.stored_path = same[0].relative_to(VAULT_DIR).as_posix()
            found += 1
            continue
        if trashed is None:
            trashed = {_digest(p): p for p in TRASH_DIR.rglob("*") if p.is_file()}
        src = trashed.get(att.sha256)
        if src is None:
            missing.add(att.id)
            continue
        folder = VAULT_DIR / folder_for(att.entry, att.visibility == VIS_PRIVATE)
        folder.mkdir(parents=True, exist_ok=True)
        dest = unique_path(folder, name_for(att.entry, att.original_name))
        src.rename(dest)
        _log_move(session, src, dest)
        att.stored_path = dest.relative_to(VAULT_DIR).as_posix()
        found += 1
    return found, missing


def organize_all(session: Session) -> tuple[int, int, int]:
    """整理全部文件，返回 (移动了几个, 按内容找回几个, 有几个找不到)。"""
    found, missing = find_lost(session)
    moved = sum(organize(att) for att in session.exec(select(Attachment)).all() if att.id not in missing)
    return moved, found, len(missing)


def prune_empty_dirs() -> None:
    """文件移走后留下的空文件夹顺手删掉（待归类、私密文件夹保留）。"""
    dirs = sorted((p for p in VAULT_DIR.rglob("*") if p.is_dir()), key=lambda p: len(p.parts), reverse=True)
    for d in dirs:
        if d.name not in (INBOX_FOLDER, PRIVATE_FOLDER) and not any(d.iterdir()):
            d.rmdir()


def trash(session: Session, att: Attachment) -> None:
    src = file_path(att)
    if src.exists():
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        dest = unique_path(TRASH_DIR, f"{stamp}_{src.name}")
        src.rename(dest)
        _log_move(session, src, dest)
    session.delete(att)
