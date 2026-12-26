"""透過上一版 seed 的 API 工具補齊 AC09 的報告與位置撞名情境。"""

import importlib
import json
import sys
from pathlib import Path


def main() -> None:
    """只在呼叫端建立的示範環境操作，不直接寫入資料庫。"""
    scripts = Path(sys.argv[1])
    sys.path.insert(0, str(scripts))
    seed = importlib.import_module("seed")
    data = json.loads((scripts.parent / "data/seed.json").read_text())
    result = json.loads(Path(sys.argv[2]).read_text())
    account = next(row for row in data["accounts"] if row["key"] == "office")
    api = seed.login(
        "http://127.0.0.1:6150", account["username"], account["password"]
    )
    project = result["projects"]["B"]
    prefix = f"/projects/{project}"
    api.call("POST", prefix + "/zones", {"name": "跨區／整棟"})
    sources = api.call("GET", prefix + "/report-preview/sources")["items"]
    item = next(row for row in sources if row["eligible"] and row["photos"])
    selections = [
        {
            "selection_type": "inspection_item",
            "source_record_id": item["id"],
            "selected": True,
        }
    ]
    for point in item["points"]:
        selections.append(
            {
                "selection_type": "inspection_point",
                "source_record_id": point["id"],
                "selected": True,
            }
        )
        if point["result_id"]:
            selections.append(
                {
                    "selection_type": "result",
                    "source_record_id": point["result_id"],
                    "selected": True,
                }
            )
    selections.extend(
        {
            "selection_type": "evidence",
            "source_record_id": photo["id"],
            "selected": True,
        }
        for photo in item["photos"]
    )
    for index in range(3):
        report = api.call(
            "POST",
            prefix + "/reports",
            {
                "selections": selections,
                "numbering": {"prefix": "DEMO", "document_type": "RPT"},
            },
        )
        path = prefix + "/reports/" + report["id"]
        if index == 0:
            api.call("POST", path + ":generate")
            detail = api.call("GET", path)
            api.call(
                "POST",
                path + ":issue",
                {"expected_snapshot_id": detail["snapshot_id"]},
            )
        if index == 1:
            api.call("POST", path + ":discard", {})
        if index == 2:
            api.call(
                "PATCH",
                path + "/document-number",
                {
                    "document_number": "DEMO-RPT-00999",
                },
            )
    print("上一版 API 補齊：WHOLE 撞名、報告、已釋放與手改編號 PASS")


if __name__ == "__main__":
    main()
