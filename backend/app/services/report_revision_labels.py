"""正式檔名所用版次字母。"""


def revision_letter(revision: int) -> str:
    """從 A、Z 延伸為 AA，不限制文件系列的版次數。"""
    if revision < 1:
        raise ValueError("revision must be positive")
    result = ""
    while revision:
        revision, digit = divmod(revision - 1, 26)
        result = chr(65 + digit) + result
    return result
