"""机构：哪些写法算同一家。

机构只是经历上的一段文字，没有单独的表。同一家可能写法不同，这里只认有把握的：
- 只差空格、大小写、全角半角的，算同一家；
- 某条经历的机构是中文、又填了英文机构名，那么直接写这个英文名的经历也算同一家。
其余的（简称、旧名、学校和它的学院）不猜，由用户在「机构」页手动合并。
"""
import unicodedata
from collections import Counter

from app.english import has_chinese


def org_key(name: str) -> str:
    """比较用的写法：全角转半角、不分大小写、去掉所有空格。"""
    return "".join(unicodedata.normalize("NFKC", name).casefold().split())


def _home_keys(entries) -> dict[str, str]:
    """英文写法 → 它对应的中文机构（都是 org_key）。"""
    owners: dict[str, set[str]] = {}
    for e in entries:
        english = org_key(e.org_en)
        if e.org and english and has_chinese(e.org) and not has_chinese(e.org_en):
            owners.setdefault(english, set()).add(org_key(e.org))
    # 两家不同的中文机构填了同一个英文名时，说不清是哪一家，就不自动归
    return {english: next(iter(keys)) for english, keys in owners.items() if len(keys) == 1}


def group_orgs(entries) -> dict[str, list]:
    """把经历按机构分组：{显示用的名字: [经历]}。没填机构的不算。"""
    entries = [e for e in entries if e.org]
    home = _home_keys(entries)
    groups: dict[str, list] = {}
    for e in entries:
        key = org_key(e.org)
        groups.setdefault(home.get(key, key), []).append(e)
    return {_display_name(group): group for group in groups.values()}


def _display_name(group) -> str:
    """一组里用哪个写法：中文的优先，其次用得最多的。"""
    counts = Counter(e.org for e in group)
    return max(counts, key=lambda name: (has_chinese(name), counts[name]))


def canonical_names(entries) -> dict[str, str]:
    """每种写法 → 这家机构显示用的名字。"""
    return {e.org: name for name, group in group_orgs(entries).items() for e in group}


def english_name(group) -> str:
    """一组经历里填过的英文机构名，没填过就是空的。"""
    return next((e.org_en.strip() for e in group if e.org_en.strip()), "")


def org_names(entries) -> dict[str, str]:
    """个人网站用：每种写法 → 显示的名字。同一家只要有一条经历填了英文，其他经历也用它。只传公开的经历进来。"""
    return {e.org: english_name(group) or name for name, group in group_orgs(entries).items() for e in group}
