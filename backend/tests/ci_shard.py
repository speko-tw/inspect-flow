"""為 CI jobs 依測試檔案確定性分配測試案例。"""

from collections import defaultdict
from collections.abc import Iterable

import pytest


def partition_nodeids(
    nodeids: Iterable[str], shard_count: int
) -> tuple[tuple[str, ...], ...]:
    """按案例數平衡分配測試檔，並讓同一檔案留在同一 shard。"""
    if shard_count < 1:
        raise ValueError("shard_count must be positive")

    by_file: dict[str, list[str]] = defaultdict(list)
    for nodeid in nodeids:
        by_file[nodeid.split("::", 1)[0]].append(nodeid)

    shards: list[list[str]] = [[] for _ in range(shard_count)]
    sizes = [0] * shard_count
    files = sorted(by_file.items(), key=lambda item: (-len(item[1]), item[0]))
    for _path, file_nodeids in files:
        index = min(
            range(shard_count), key=lambda shard: (sizes[shard], shard)
        )
        shards[index].extend(file_nodeids)
        sizes[index] += len(file_nodeids)

    return tuple(tuple(sorted(shard)) for shard in shards)


def pytest_addoption(parser: pytest.Parser) -> None:
    """註冊選擇 CI 測試 shard 的可選參數。"""
    parser.addoption(
        "--ci-shard-index",
        dest="ci_shard_index",
        type=int,
        default=None,
        help="CI 測試 shard 的零起始索引。",
    )
    parser.addoption(
        "--ci-shard-count",
        dest="ci_shard_count",
        type=int,
        default=None,
        help="CI 測試 shard 總數。",
    )


def pytest_collection_modifyitems(
    config: pytest.Config, items: list[pytest.Item]
) -> None:
    """選取本 shard，並通知其他外掛哪些測試未在此執行。"""
    shard_index = config.getoption("ci_shard_index")
    shard_count = config.getoption("ci_shard_count")
    if shard_index is None and shard_count is None:
        return
    if shard_index is None or shard_count is None:
        raise pytest.UsageError(
            "--ci-shard-index and --ci-shard-count must be set together"
        )
    if shard_count < 1 or not 0 <= shard_index < shard_count:
        raise pytest.UsageError("CI shard index is outside the shard count")

    partitions = partition_nodeids(
        (item.nodeid for item in items), shard_count
    )
    selected_nodeids = set(partitions[shard_index])
    selected = [item for item in items if item.nodeid in selected_nodeids]
    deselected = [
        item for item in items if item.nodeid not in selected_nodeids
    ]
    if deselected:
        config.hook.pytest_deselected(items=deselected)
    items[:] = selected
