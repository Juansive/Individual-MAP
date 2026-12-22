"""公开 / 私密：决定哪些经历和证明文件可以出现在个人网站上。

三种状态，存在 Entry.visibility 和 Attachment.visibility 里：
    ""         默认：不公开，也不算私密（老数据和新建的都是这个）
    "public"   公开：会出现在个人网站上
    "private"  私密：放在“私密文件夹”里

规则：
- 第一道保险：私密的东西要公开、或者移出私密文件夹，都必须带上 confirmed=True（页面上弹窗确认）。
  “移出”也要确认，是为了堵住“先移出、再公开”这条绕过确认的路。
- 证明文件要公开，它所属的经历必须已经公开；私密经历下的文件都按私密处理。
- 经历取消公开时，它下面公开的文件一起变回默认。
- 私密经历被删除、或文件换到别的经历时，文件自己变成私密，不会跟着失去保护（vault.assign）。
- 没归到条目的私密文件放在 vault/_私密/ 里，移出私密后回到 _待归类/。
"""
from dataclasses import dataclass

from app import vault
from app.models import VIS_DEFAULT, VIS_PRIVATE, VIS_PUBLIC, Attachment, Entry

VALID = (VIS_DEFAULT, VIS_PUBLIC, VIS_PRIVATE)


@dataclass
class Result:
    ok: bool
    msg: str
    need_confirm: bool = False  # 被拒绝的原因是还没确认（页面可以弹窗问一下再重发）


def _confirm_msg(what: str, target: str) -> str:
    action = "公开" if target == VIS_PUBLIC else "移出私密文件夹"
    return f"「{what}」在私密文件夹里，确定要{action}吗？"


def set_entry(entry: Entry, target: str, confirmed: bool = False) -> Result:
    if target not in VALID:
        return Result(False, "没有这个选项")
    if target == entry.visibility:
        return Result(True, "")
    if entry.visibility == VIS_PRIVATE and not confirmed:
        return Result(False, _confirm_msg(entry.title, target), need_confirm=True)

    entry.visibility = target
    if target != VIS_PUBLIC:
        for att in entry.attachments:  # 经历不公开了，它的文件也不能公开
            if att.visibility == VIS_PUBLIC:
                att.visibility = VIS_DEFAULT
    return Result(True, {
        VIS_PUBLIC: f"「{entry.title}」已公开到个人主页 🌐",
        VIS_PRIVATE: f"「{entry.title}」已放进私密文件夹 🔒",
        VIS_DEFAULT: f"「{entry.title}」已设为不公开",
    }[target])


def set_file(att: Attachment, target: str, confirmed: bool = False) -> Result:
    if target not in VALID:
        return Result(False, "没有这个选项")
    if target == att.visibility:
        return Result(True, "")
    if att.visibility == VIS_PRIVATE and not confirmed:
        return Result(False, _confirm_msg(att.original_name, target), need_confirm=True)
    if target == VIS_PUBLIC:
        if att.entry is None:
            return Result(False, "没归到经历的文件不能公开，先把它归到一条经历")
        if att.entry.visibility != VIS_PUBLIC:
            return Result(False, f"先公开经历「{att.entry.title}」，才能公开它的证明文件")

    att.visibility = target
    vault.organize(att)  # 没归类的文件在 _待归类 和 _私密 之间移动
    return Result(True, {
        VIS_PUBLIC: f"「{att.original_name}」已公开 🌐",
        VIS_PRIVATE: f"「{att.original_name}」已放进私密文件夹 🔒",
        VIS_DEFAULT: f"「{att.original_name}」已设为不公开" if att.entry else f"「{att.original_name}」已移回待归类",
    }[target])
