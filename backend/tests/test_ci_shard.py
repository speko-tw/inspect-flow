"""驗證 CI 測試分片完整、互斥且不拆分測試檔案。"""

import pytest

from tests.ci_shard import partition_nodeids


def test_partition_is_disjoint_complete_and_keeps_files_together() -> None:
    nodeids = [
        *(f"tests/a.py::test_{index}" for index in range(5)),
        *(f"tests/b.py::test_{index}" for index in range(3)),
        *(f"tests/c.py::test_{index}" for index in range(2)),
        "tests/d.py::test_only",
    ]

    shards = partition_nodeids(nodeids, 3)
    assigned = [nodeid for shard in shards for nodeid in shard]

    assert sorted(assigned) == sorted(nodeids)
    assert len(assigned) == len(set(assigned))
    assert sorted(map(len, shards)) == [3, 3, 5]
    owners: dict[str, int] = {}
    for index, shard in enumerate(shards):
        for nodeid in shard:
            path = nodeid.split("::", 1)[0]
            assert path not in owners or owners[path] == index
            owners[path] = index


def test_partition_rejects_an_empty_shard_count() -> None:
    with pytest.raises(ValueError, match="positive"):
        partition_nodeids(["tests/a.py::test_a"], 0)
