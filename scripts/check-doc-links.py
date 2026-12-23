#!/usr/bin/env python3
"""檢查版控 Markdown 的內部檔案與章節連結（#1237）。

產品手冊採自訂語法，仍由 check-manual.mjs 驗證；本工具處理工程文件的
相對連結、同頁片段、參照式連結，以及 GitHub 標題與明確 HTML 錨點。
不連網，避免外站變動讓 CI 不穩定。
"""

import argparse
import html
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit


def prose(text: str) -> str:
    """略過 fenced code，避免把示範 Markdown 當成文件連結。"""
    lines = []
    fence = ""
    for line in text.splitlines():
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})", line)
        if fence:
            if re.fullmatch(rf" {{0,3}}{fence[0]}{{{len(fence)},}}\s*", line):
                fence = ""
            lines.append("")
        elif marker:
            fence = marker[1]
            lines.append("")
        else:
            lines.append(line)
    return "\n".join(lines)


def anchors(text: str) -> set[str]:
    """產生 GitHub 章節識別與重複標題後綴，保留明確 id/name。"""
    found = set(re.findall(r'<[^>]+(?:id|name)=["\']([^"\']+)', text))
    used: set[str] = set()
    for line in text.splitlines():
        match = re.match(r"^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$", line)
        if not match:
            continue
        title = re.sub(r"\[([^]]+)\]\([^)]*\)", r"\1", match[1])
        title = html.unescape(re.sub(r"<[^>]*>", "", title)).lower()
        slug = re.sub(r"[^\w -]", "", title).replace(" ", "-")
        candidate = slug
        suffix = 0
        while candidate in used:
            suffix += 1
            candidate = f"{slug}-{suffix}"
        used.add(candidate)
    return found | used


def check(root: Path, paths: list[Path]) -> list[str]:
    """回傳缺檔或缺章節的逐行診斷，供本機、測試與 CI 共用。"""
    errors = []
    cache: dict[Path, set[str]] = {}
    for source in paths:
        text = prose(source.read_text(encoding="utf-8"))
        for number, line in enumerate(text.splitlines(), 1):
            links = re.findall(r"\]\(<?([^\s)>]+)>?(?:\s+[^)]*)?\)", line)
            reference = re.match(r"^\s{0,3}\[[^]]+\]:\s*<?([^\s>]+)", line)
            if reference:
                links.append(reference[1])
            for link in links:
                url = urlsplit(link)
                if url.scheme or url.netloc or link.startswith("/"):
                    continue
                target = (source.parent / unquote(url.path)).resolve()
                if not url.path:
                    target = source.resolve()
                reason = None
                if not target.exists():
                    reason = "找不到檔案"
                elif url.fragment and target.suffix.lower() == ".md":
                    if target not in cache:
                        cache[target] = anchors(
                            prose(target.read_text(encoding="utf-8"))
                        )
                    if unquote(url.fragment) not in cache[target]:
                        reason = "找不到章節"
                if reason:
                    errors.append(
                        f"{source.relative_to(root)}:{number}: {reason} {link}"
                    )
    return errors


def main() -> int:
    """以 git 清單限定文件，避免掃描依賴、暫存與其他 worktree。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).parents[1])
    args = parser.parse_args()
    root = args.root.resolve()
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--", "*.md"],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    )
    paths = [root / name for name in listed.stdout.split("\0") if name]
    if not paths:
        print("找不到版控 Markdown，拒絕略過檢查")
        return 1
    errors = check(root, paths)
    print(f"檢查 {len(paths)} 份 Markdown，{len(errors)} 處內部連結錯誤")
    for error in errors:
        print(error)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
