#!/usr/bin/env python3
"""透過後端 API 建立隔離、可重建的示範資料。"""

import argparse
import json
import sys
import urllib.error
import urllib.request
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

DATA_FILE = Path(__file__).parents[1] / "data" / "seed.json"
COOKIE_NAME = "__Host-inspectflow_session"


LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def require_loopback_base(base: str) -> str:
    """只接受本機後端位址。

    為什麼：seed 會用 README 公開的示範密碼登入並建立帳號；指到非本機
    位址（誤打正式或測試環境）會把示範帳號寫進別人的系統。
    """
    host = urlsplit(base).hostname
    if host not in LOOPBACK_HOSTS:
        raise ValueError(
            f"--base {base!r} is not a loopback address; demo seed only "
            "talks to 127.0.0.1, localhost or ::1"
        )
    return base


class Api:
    """管理單一登入工作階段，資料操作都走正式 API。"""

    def __init__(self, base: str) -> None:
        self.base = require_loopback_base(base).rstrip("/") + "/api/v1"
        self.cookie: str | None = None

    def call(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        ok: tuple[int, ...] = (200, 201, 204),
    ) -> dict | None:
        data = None if body is None else json.dumps(body).encode()
        headers = {}
        if method == "POST" and path.endswith("/follow-ups"):
            headers["Idempotency-Key"] = str(uuid.uuid4())
        return self.send(method, path, data, headers, ok)

    def send(
        self,
        method: str,
        path: str,
        data: bytes | None,
        headers: dict,
        ok: tuple[int, ...] = (200, 201, 204),
    ) -> dict | None:
        """共用驗證與錯誤處理，讓照片也經正式 multipart API 建立。"""
        request = urllib.request.Request(
            self.base + path,
            data=data,
            method=method,
            headers={"Content-Type": "application/json", **headers},
        )
        if self.cookie:
            request.add_header("Cookie", self.cookie)
        try:
            response = urllib.request.urlopen(request)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read().decode()
        if response.status not in ok:
            message = f"{method} {path}"
            message += f" returned {response.status}"
            raise RuntimeError(f"{message}: {raw}")
        for header in response.headers.get_all("Set-Cookie") or []:
            if header.startswith(COOKIE_NAME + "="):
                self.cookie = header.split(";", 1)[0]
        return json.loads(raw) if raw else None


def login(base: str, username: str, password: str) -> Api:
    """以示範帳號登入後端並回傳已驗證的 API 工作階段。"""
    api = Api(base)
    api.call(
        "POST",
        "/auth/login",
        {
            "login": username,
            "password": password,
        },
    )
    return api


def temporary_password_of(admin: Api, created: dict) -> str:
    """取得新人員的臨時密碼；示範環境是 dry-run，新增會走邀請。

    郵件模式不是 off 時，新增人員回傳的 ``temporary_password`` 是
    ``None``（改寄邀請，AUT-R46）。示範資料需要能直接登入的帳號，所以
    改用「改用臨時密碼」退路（``invitation-fallback``）取得一組。
    """
    if created.get("temporary_password"):
        return created["temporary_password"]
    result = admin.call("POST", f"/users/{created['id']}/invitation-fallback")
    return result["temporary_password"]


def change_first_password(
    base: str, username: str, temporary: str, password: str
) -> Api:
    """更換臨時密碼，避免首次登入畫面打斷示範。"""
    api = login(base, username, temporary)
    api.call(
        "POST",
        "/auth/password",
        {
            "current_password": temporary,
            "new_password": password,
        },
    )
    return login(base, username, password)


def build_template_points(spec: list[dict]) -> list[dict]:
    """將示範項目轉成範本 API 結構並連結量測欄位標準。"""
    points = []
    for sequence, point in enumerate(spec, start=1):
        fields = []
        numeric = None
        for field in point.get("fields", []):
            client_id = str(uuid.uuid4())
            bound = bool(field.get("standard"))
            fields.append(
                {
                    "client_id": client_id,
                    "name": field["name"],
                    "field_type": field["type"],
                    "unit": None if bound else field.get("unit"),
                }
            )
            if bound:
                numeric = dict(
                    field["standard"],
                    unit=field["unit"],
                    measurement_field_client_id=client_id,
                )
        text = None
        if point.get("text_standard") and numeric is None:
            text = {"text": point["text_standard"]}
        points.append(
            {
                "sequence": sequence,
                "title": point["title"],
                "instruction": point["instruction"],
                "text_standard": text,
                "numeric_standard": numeric,
                "measurement_fields": fields,
                "evidence_requirements": [{"min_count": point["photos"]}],
            }
        )
    return points


def create_accounts(
    base: str, admin: Api, company_id: str, data: dict
) -> tuple[dict, dict]:
    """建立虛構帳號；管理權（人員／跨專案／範本）由 Admin 授予。"""
    users = {}
    sessions = {}
    for account in data["accounts"]:
        created = admin.call(
            "POST",
            "/users",
            {
                "username": account["username"],
                "email": account["email"],
                "name_zh": account["name"],
                "company_id": company_id,
            },
        )
        user_id = created["id"]
        users[account["key"]] = user_id
        change_first_password(
            base,
            account["username"],
            temporary_password_of(admin, created),
            account["password"],
        )
        rights = account.get("management_rights")
        if rights:
            admin.call(
                "PUT",
                f"/users/{user_id}/management-rights",
                rights,
            )
        credentials = account["username"], account["password"]
        sessions[account["key"]] = login(base, *credentials)
        if account.get("is_active") is False:
            admin.call(
                "PUT",
                f"/users/{user_id}/active",
                {"is_active": False},
            )
            sessions.pop(account["key"], None)
    return users, sessions


def create_deleted_people(
    admin: Api, data: dict, users: dict, projects: dict
) -> None:
    """退場已加入示範專案的人員並核對歷史關係與個資清除。"""
    for person in data.get("deleted_people", []):
        # 保留前面建立且已加入專案的帳號，讓歷史關聯指向同一人。
        user_id = users[person["key"]]
        project_id = projects[person["project_key"]]
        before = admin.call("GET", f"/users/{user_id}")
        members_before = admin.call("GET", f"/projects/{project_id}/members")
        history_before = [
            item for item in members_before if item["user_id"] == user_id
        ]
        if before["name_zh"] != person["name"] or len(history_before) != 1:
            raise RuntimeError("待退場人員的示範專案歷史關係不完整")

        admin.call("PUT", f"/users/{user_id}/active", {"is_active": False})
        deleted = admin.call(
            "DELETE",
            f"/users/{user_id}",
            {"confirmation_name": person["username"]},
            ok=(200,),
        )
        if deleted != {
            "id": user_id,
            "deleted": True,
            "permanently_disabled": True,
            "display_name": "已刪除人員",
            "physically_deleted": False,
        }:
            raise RuntimeError("示範人員未以原 ID 永久退場")

        retired = admin.call("GET", f"/users/{user_id}")
        directory = admin.call("GET", "/users?limit=100")
        private_fields = (
            "email",
            "name_en",
            "company_id",
            "company_name",
            "department",
            "location",
            "employee_no",
            "extension_1",
            "extension_2",
            "mobile",
            "line_id",
            "wechat_id",
            "responsibilities",
        )
        # 遮罩姓名由上方獨立比對；不可同時要求它為 None。
        if (
            retired["id"] != user_id
            or not retired["deleted_at"]
            or retired["is_active"]
            or retired["name_zh"] != deleted["display_name"]
            or any(retired[field] is not None for field in private_fields)
            or person["name"] in json.dumps(retired, ensure_ascii=False)
            or any(item["id"] == user_id for item in directory["items"])
            or any(
                item["name_zh"] == person["name"]
                for item in directory["items"]
            )
        ):
            raise RuntimeError("已退場人員仍可由人員清單讀取或含個資")

        members_after = admin.call("GET", f"/projects/{project_id}/members")
        history_after = [
            item for item in members_after if item["user_id"] == user_id
        ]
        if (
            len(members_after) != len(members_before)
            or len(history_after) != 1
        ):
            raise RuntimeError("人員退場時變更了既有專案成員紀錄")
        prior, current = history_before[0], history_after[0]
        if (
            current["id"] != prior["id"]
            or current["role_id"] != prior["role_id"]
            or current["role_name"] != prior["role_name"]
            or current["name_zh"] != deleted["display_name"]
            or person["name"] in json.dumps(current, ensure_ascii=False)
        ):
            raise RuntimeError("已退場人員的專案角色歷史遭到改寫")


def create_templates(admin: Api, templates: list[dict]) -> dict[str, str]:
    """依系統建立範本，保留一組供專案任務種子使用。"""
    category = admin.call(
        "POST",
        "/template-categories",
        {
            "name": "建築工程",
        },
    )
    systems = {}
    sequences = {}
    template_ids = {}
    for template in templates:
        system_name = template.get("system", "給排水")
        if system_name not in systems:
            systems[system_name] = admin.call(
                "POST",
                f"/template-categories/{category['id']}/systems",
                {"name": system_name},
            )
        sequence = sequences.get(system_name, 0) + 1
        sequences[system_name] = sequence
        created = admin.call(
            "POST",
            "/templates",
            {
                "system_id": systems[system_name]["id"],
                "sequence": sequence,
                "title": template["title"],
                "instruction": template["instruction"],
                "inspection_points": build_template_points(template["points"]),
            },
        )
        template_ids[template["title"]] = created["id"]
    template_ids["systems"] = {
        name: system["id"] for name, system in systems.items()
    }
    return template_ids


def set_checklist_types(
    api: Api, project_id: str, project: dict, items: list[dict]
) -> None:
    """以 fixture 明訂的類型補齊專案全部檢查表，包括尚未開單的表。

    舊版範本建立契約不接受類型；套用後沿用既有預覽及修改流程，
    明確設定專案檢查表，不擴充或繞過 API。
    """
    # 範本是類型權威；沒被單據用過的表也要能在對應類型下選到。
    systems = set(
        project.get(
            "template_systems", [project.get("template_system", "給排水")]
        )
    )
    wanted = {
        row["title"]: row["inspection_type"]
        for row in json.loads(DATA_FILE.read_text())["templates"]
        if row.get("system", "給排水") in systems
    }
    for item in items:
        kind = wanted.get(item["title"])
        if kind is None or item.get("inspection_type") == kind:
            continue
        path = f"/projects/{project_id}/inspection-items/{item['id']}"
        body = {
            "inspection_type": kind,
            "content_version": item["content_version"],
        }
        preview = api.call("POST", path + ":preview-change", body)
        api.call(
            "PATCH",
            path,
            {
                **body,
                "preview_token": preview["preview_token"],
                "apply_to_open_sheets": False,
            },
        )


def create_task(
    api: Api,
    project_id: str,
    item_id: str,
    zone_id: str,
    task: dict,
    users: dict,
    sessions: dict,
) -> str:
    """依示範狀態建立 Task，保留可實際操作的草稿。"""
    created = api.send(
        "POST",
        f"/projects/{project_id}/inspection-tasks:create-batch",
        json.dumps(
            {
                "mode": "DRAFT",
                "rows": [
                    {
                        "name": task["name"],
                        "inspection_type": task.get("inspection_type", "TEST"),
                        "system": {"name": task.get("system", "DEMO")},
                        "checklist_id": item_id,
                        "locations": [{"zone_id": zone_id}],
                        "location_text": task["location"],
                        "assignee_id": users.get(task["assignee"]),
                        "due_date": task.get("due_date"),
                    }
                ],
            }
        ).encode(),
        {"Idempotency-Key": str(uuid.uuid4())},
    )
    task_id = created["items"][0]["sheet"]["id"]
    desired = task["status"]
    if task.get("defer_status"):
        return task_id
    if desired != "DRAFT":
        api.call("POST", f"/inspection-tasks/{task_id}:dispatch")
    if desired in {"IN_PROGRESS", "COMPLETED"}:
        field = sessions[task["assignee"]]
        field.call("POST", f"/inspection-tasks/{task_id}:start")
    elif desired == "CANCELLED":
        api.call(
            "POST",
            f"/inspection-tasks/{task_id}:cancel",
            {"reason": "示範資料中的取消狀態"},
        )
    return task_id


def set_task_status(
    office: Api, task_id: str, task: dict, sessions: dict
) -> None:
    """在同一計畫的任務都建立後，才派出或完成指定任務。"""
    desired = task["status"]
    if desired == "DRAFT":
        return
    office.call("POST", f"/inspection-tasks/{task_id}:dispatch")
    if desired == "PENDING":
        return
    if desired == "CANCELLED":
        office.call(
            "POST",
            f"/inspection-tasks/{task_id}:cancel",
            {"reason": "示範資料中的取消狀態"},
        )
        return
    field = sessions[task["assignee"]]
    field.call("POST", f"/inspection-tasks/{task_id}:start")


def upload_overview_photo(
    api: Api,
    task_id: str,
    item_id: str,
    caption: str,
    captured_minutes_ago: int | None = None,
) -> dict:
    """以正式上傳端點建立一張總覽照片（不連結任何項次）。

    為什麼：報告頁籤要能示範「總覽照片排在最前面」，總覽照片必須
    `is_overview=true` 且不帶 point_ids（見 evidence 服務的檢查）。
    captured_minutes_ago 有值時，以「相機」來源帶上拍攝時間（現在往前
    推幾分鐘，落在非即時判斷的 600 秒內）；其餘照片不帶，工程標示與
    報告查驗照片頁就會顯示「上傳時間」，兩種時間都能走查。
    """
    import hashlib

    from evidence_photos import synthetic_photo

    image = synthetic_photo(7)
    boundary = f"demo-{uuid.uuid4()}"
    fields = {
        "sha256": hashlib.sha256(image).hexdigest(),
        "item_id": item_id,
        "is_overview": "true",
        "capture_source": "library",
        "caption": caption,
        "layer": json.dumps({"enabled": True, "corner": "bottom_right"}),
    }
    if captured_minutes_ago is not None:
        captured = datetime.now(UTC) - timedelta(minutes=captured_minutes_ago)
        fields["capture_source"] = "camera"
        fields["captured_at"] = captured.isoformat()
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; "
        f'name="{name}"\r\n\r\n{value}\r\n'.encode()
        for name, value in fields.items()
    ]
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
        'filename="demo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'.encode()
        + image
        + f"\r\n--{boundary}--\r\n".encode()
    )
    return api.send(
        "POST",
        f"/inspection-tasks/{task_id}/photos",
        b"".join(parts),
        {
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Idempotency-Key": str(uuid.uuid4()),
        },
        (201,),
    )


def complete_task(
    api: Api,
    task_id: str,
    scenario: str = "pass",
    proxy_member_name: str | None = None,
    overview_photo: bool = False,
    measurement_values: dict | None = None,
    photo_caption: str | None = None,
    overview_captured_minutes_ago: int | None = None,
    failure_comment: str | None = None,
) -> list[tuple[dict, dict]]:
    """依現行 API 建立結果與足量照片後完成任務。

    proxy_member_name 有值時以代登完成，實際檢查人是該姓名的專案成員。
    overview_photo 為真時每個項目另補一張總覽照片，供報告頁籤示範。
    failure_comment 讓缺失說明跟著任務內容走；沒給才用通用說明，
    避免進料的缺失印成試壓用語。
    """
    from evidence_photos import upload_photo

    results = api.call("GET", f"/field/inspection-tasks/{task_id}/results")
    evidence = api.call("GET", f"/field/inspection-tasks/{task_id}/evidence")
    saved_results = []
    evidence_by_item = {row["item_id"]: row for row in evidence["items"]}
    measurement_values = measurement_values or {}
    for item in results["items"]:
        for index, point in enumerate(item["points"]):
            outcome = scenario if index == 0 else "pass"
            if outcome == "general":
                body = {
                    "outcome": "FAIL",
                    "severity": "MODERATE",
                    "comment": failure_comment
                    or "DEMO 一般缺失：固定件間距需調整。",
                }
            elif outcome == "severe":
                body = {
                    "outcome": "FAIL",
                    "severity": "SEVERE",
                    "comment": failure_comment
                    or "DEMO 嚴重缺失：試壓讀值未達要求。",
                }
            elif outcome == "not_applicable":
                body = {
                    "outcome": "NA",
                    "na_kind": "NONE",
                    "na_reason": "DEMO 本次未施作此項。",
                }
            else:
                body = {"outcome": "PASS"}
            if outcome != "not_applicable":
                measurements = []
                for field in point["measurement_fields"]:
                    value = "1.5"
                    if field["field_type"] == "text":
                        value = "DEMO-01"
                    value = measurement_values.get(field["name"], value)
                    measurement = {"field_id": field["field_id"]}
                    measurement["value"] = value
                    measurements.append(measurement)
                body["measurements"] = measurements
            saved = api.call(
                "PUT",
                f"/inspection-tasks/{task_id}/results/{point['point_id']}",
                body,
            )
            saved_results.append((point, saved))
        evidence_item = evidence_by_item[item["item_id"]]
        photo_count = max(
            (point["min_count"] for point in evidence_item["points"]),
            default=1,
        )
        point_records = []
        for point in item["points"]:
            point_records.append({"id": point["point_id"]})
        for index in range(photo_count):
            upload_photo(
                api,
                task_id,
                {
                    "item_id": item["item_id"],
                    "points": point_records,
                },
                index,
                caption=(
                    photo_caption or f"DEMO 完成查核佐證 {index + 1:02d}"
                ),
            )
        if overview_photo:
            upload_overview_photo(
                api,
                task_id,
                item["item_id"],
                "DEMO 現場整體概況",
                overview_captured_minutes_ago,
            )
    complete_body = None
    if proxy_member_name:
        # 代登必須指明實際檢查人身分；成員的 id 只能從候選清單取得，
        # 與現場畫面的選單同一條路，不在 seed 內猜 id。
        candidates = api.call(
            "GET", f"/inspection-tasks/{task_id}/inspector-candidates"
        )["items"]
        member = next(
            row for row in candidates if row["name"] == proxy_member_name
        )
        complete_body = {
            "proxy_entry": True,
            "actual_inspector_identity_type": "PROJECT_MEMBER",
            "actual_inspector_project_member_id": member["project_member_id"],
        }
    api.call("POST", f"/inspection-tasks/{task_id}:complete", complete_body)
    return saved_results


def complete_story_task(api: Api, office: Api, task_id: str, task: dict):
    """依項次名稱寫入各自的結果、照片與改善歷程後完成任務。"""
    from evidence_photos import upload_image
    from photo_scenes import scene_photo

    results = api.call("GET", f"/field/inspection-tasks/{task_id}/results")
    specs = task.get("point_results", {})
    (item,) = results["items"]
    points = {row["title"]: row for row in item["points"]}
    unknown = set(specs) - set(points)
    if unknown:
        raise RuntimeError(f"示範項次名稱對不到：{unknown}")
    saved = []
    for title, point in points.items():
        spec = specs.get(title, {})
        values = spec.get("measurements", {})
        body = {
            "outcome": spec.get("outcome", "PASS"),
        }
        # 不適用沒有實測值，只要寫原因。
        if body["outcome"] != "NA":
            body["measurements"] = [
                {
                    "field_id": field["field_id"],
                    "value": values[field["name"]],
                }
                for field in point["measurement_fields"]
            ]
        for key in ("severity", "comment", "na_kind", "na_reason"):
            if spec.get(key):
                body[key] = spec[key]
        row = api.call(
            "PUT",
            f"/inspection-tasks/{task_id}/results/{point['point_id']}",
            body,
        )
        saved.append((point, row))
    for photo in task["photos"]:
        upload_image(
            api,
            task_id,
            item["item_id"],
            [points[title]["point_id"] for title in photo["points"]],
            scene_photo(photo["scene"]),
            photo["caption"],
        )
    api.call("POST", f"/inspection-tasks/{task_id}:complete", None)
    for title, spec in specs.items():
        for step in spec.get("follow_ups", []):
            deficiency_id = deficiency_for_point(
                office, task_id, points[title]["point_id"]
            )
            path = f"/inspection-tasks/{task_id}/deficiencies/{deficiency_id}"
            ids = []
            if step.get("scene"):
                from evidence_photos import upload_follow_up_image

                ids.append(
                    upload_follow_up_image(
                        office,
                        task_id,
                        deficiency_id,
                        scene_photo(step["scene"]),
                    )["id"]
                )
            office.call(
                "POST",
                f"{path}/follow-ups",
                {
                    "state": (
                        "IMPROVED"
                        if step["outcome"] == "IMPROVED"
                        else "IMPROVING"
                    ),
                    "note": step["note"],
                    "photo_ids": ids,
                },
            )
    return saved


def deficiency_for_point(api: Api, task_id: str, point_id: str) -> str:
    """完成後以公開缺失清單取得自動產生的缺失識別。"""
    rows = api.call("GET", f"/inspection-tasks/{task_id}/deficiencies")[
        "items"
    ]
    return next(row["id"] for row in rows if row["point_id"] == point_id)


def add_follow_up(office: Api, task_id: str, point_id: str, photos) -> None:
    """建立改善中與附照片的已改善兩筆歷程。"""
    deficiency_id = deficiency_for_point(office, task_id, point_id)
    path = f"/inspection-tasks/{task_id}/deficiencies/{deficiency_id}"
    office.call(
        "POST",
        f"{path}/follow-ups",
        {
            "state": "IMPROVING",
            "note": "DEMO 改善中：已安排調整。",
            "photo_ids": [],
        },
    )
    photo = photos.upload_follow_up_photo(office, task_id, deficiency_id)
    office.call(
        "POST",
        f"{path}/follow-ups",
        {
            "state": "IMPROVED",
            "note": "DEMO 已改善：完成調整並複查。",
            "photo_ids": [photo["id"]],
        },
    )


def create_inactive_company(admin: Api, name: str) -> dict:
    """建立一家已停用且沒有任何人員的公司。

    為什麼：走查要能看到公司清單的「（已停用）」徽章、人員表單的
    公司下拉排除停用公司，以及「停用後才能刪除公司」的流程。這家公司
    刻意不放人員，才能在不影響其他示範資料時演練刪除。
    """
    company = admin.call("POST", "/companies", {"name": name})
    admin.call(
        "PUT",
        f"/companies/{company['id']}/active",
        {"is_active": False, "disable_user_ids": []},
    )
    return company


def check_test_dashboard(admin_view: Api, project_id: str) -> dict:
    """核對測試專案 B 的統計，數字不對就中止。"""
    summary = admin_view.call(
        "GET", f"/admin/dashboard/summary?project_id={project_id}"
    )
    engineers = admin_view.call(
        "GET", f"/admin/dashboard/engineers?project_id={project_id}"
    )
    if (
        summary["pending_count"],
        summary["in_progress_count"],
        summary["completed_count"],
    ) != (1, 1, 4):
        raise RuntimeError("示範 Dashboard 狀態數字與 seed 情境不一致")
    if not any(item["name_zh"] == "吳怡君" for item in engineers["items"]):
        raise RuntimeError("示範 Dashboard 必須列出現場工作量")
    return summary


PROFILES = ("full", "trial")


def profile_data(data: dict, profile: str) -> dict:
    """依載入組合挑資料。

    full 載入全部，供自動測試使用；trial 只留標成給人試用的專案與範本
    （略過 audience 為 test 的資料），並改用 trial_members 的成員名單。
    """
    if profile == "full":
        return data
    shown = dict(data, deleted_people=[])
    for name in ("projects", "templates"):
        shown[name] = [
            row for row in data[name] if row.get("audience") != "test"
        ]
    shown["projects"] = [
        {**row, "members": row.get("trial_members", row["members"])}
        for row in shown["projects"]
    ]
    return shown


def seed(base: str, code: str, profile: str = "full") -> dict:
    """建立公司、人員、專案、範本及各狀態示範任務。"""
    import evidence_photos

    data = json.loads(DATA_FILE.read_text())
    trial = profile == "trial"
    data = profile_data(data, profile)
    admin = Api(base)
    admin.call(
        "POST",
        "/setup/admin-password",
        {
            "code": code,
            "password": data["admin"]["password"],
        },
    )
    company = admin.call(
        "POST",
        "/companies",
        {
            "name": data["company"],
        },
    )
    related_company = admin.call(
        "POST", "/companies", {"name": data["related_company"]}
    )
    work_scope = data.get("company_work_scope")
    if work_scope:
        # 承接工項是選填的文字欄位（DOM-R88），不是類別清單。
        admin.call(
            "PATCH",
            f"/companies/{company['id']}/vendor-profile",
            {"work_scope": work_scope},
        )
    inactive_company = create_inactive_company(admin, data["inactive_company"])
    users, sessions = create_accounts(base, admin, company["id"], data)
    deleted_people = data.get("deleted_people", [])
    for person in deleted_people:
        created = admin.call(
            "POST",
            "/users",
            {
                "username": person["username"],
                "email": person["username"] + "@example.com",
                "name_zh": person["name"],
                "company_id": company["id"],
            },
        )
        users[person["key"]] = created["id"]
    account_names = {}
    for account in data["accounts"]:
        account_names[account["key"]] = account["name"]
    # 專案角色是四個固定角色（DOM-R19），種子資料直接寫角色鍵。
    role_ids = dict(data["roles"])
    template_ids = create_templates(admin, data["templates"])
    projects = {}
    tasks = {}
    task_specs = {}
    project_items = {}
    for project in data["projects"]:
        office = sessions["office"]
        # 建立專案需要跨專案管理權或 Admin；示範由 Admin 建立並指定
        # demo-office 為專案經理（DOM-R65）。
        created = admin.call(
            "POST",
            "/projects",
            {
                "project_code": project["code"],
                "name": project["name"],
                "client_name": project["client"],
                "site_location": project["location"],
                # DOM-R65：新專案必須同時指定專案經理。
                "manager_user_id": users["office"],
            },
        )
        project_id = created["id"]
        projects[project["key"]] = project_id
        # DOM-R84：明確選取示範公司，不以 client_name 推測或比對關係。
        admin.call(
            "PUT",
            f"/projects/{project_id}/companies",
            {
                "expected_revision": 0,
                "items": [
                    {"role_key": "owner", "company_id": related_company["id"]},
                    {"role_key": "contractor", "company_id": company["id"]},
                ],
            },
        )
        for user_key, role_key in project["members"]:
            office.call(
                "POST",
                f"/projects/{project_id}/members",
                {
                    "user_id": users[user_key],
                    "role_id": role_ids[role_key],
                },
            )
        for person in deleted_people:
            if person.get("project_key") == project["key"]:
                office.call(
                    "POST",
                    f"/projects/{project_id}/members",
                    {
                        "user_id": users[person["key"]],
                        "role_id": role_ids[person["role_key"]],
                    },
                )
        # 一個專案可套用多個系統，讓練習專案放得下好幾個工種。
        for system_name in project.get(
            "template_systems", [project.get("template_system", "給排水")]
        ):
            office.call(
                "POST",
                f"/projects/{project_id}/inspection-items:apply-template",
                {"system_id": template_ids["systems"][system_name]},
            )
        item_path = f"/projects/{project_id}/inspection-items"
        items = office.call("GET", item_path)["items"]
        item_ids = {item["title"]: item["id"] for item in items}
        project_items[project["key"]] = item_ids
        set_checklist_types(office, project_id, project, items)
        zone_names = project.get("zones")
        if zone_names is None:
            zone_names = list(
                dict.fromkeys(task["zone"] for task in project["tasks"])
            )
        zones = {}
        for name in zone_names:
            zone = office.call(
                "POST", f"/projects/{project_id}/zones", {"name": name}
            )
            zones[name] = zone["id"]
        if project.get("plans"):
            deferred = []
            for plan_spec in project["plans"]:
                for task in plan_spec["tasks"]:
                    task_data = {
                        **task,
                        "item_ids": [item_ids[task["item"]]],
                        "defer_status": True,
                        "due_date": plan_spec["planned_completion_date"],
                    }
                    task_id = create_task(
                        office,
                        project_id,
                        task_data["item_ids"][0],
                        zones[task["zone"]],
                        task_data,
                        users,
                        sessions,
                    )
                    key = f"{project['key']}_{task['key']}"
                    tasks[key] = task_id
                    task_specs[key] = {
                        **task,
                        "project_key": project["key"],
                    }
                    deferred.append((task_id, task))
            for task_id, task in deferred:
                set_task_status(office, task_id, task, sessions)
        else:
            for task in project["tasks"]:
                task_id = create_task(
                    office,
                    project_id,
                    item_ids[task["item"]],
                    zones[task["zone"]],
                    task,
                    users,
                    sessions,
                )
                key = f"{project['key']}_{task['key']}"
                tasks[key] = task_id
                task_specs[key] = {**task, "project_key": project["key"]}
    # 測試用照片與統計只存在 A、B；trial 組合不載入。
    photos = {} if trial else evidence_photos.seed_photos(sessions, tasks)
    completed_records = {}
    for key, task in task_specs.items():
        if task["status"] != "COMPLETED":
            continue
        if task.get("photos"):
            complete_story_task(
                sessions[task["assignee"]],
                sessions["office"],
                tasks[key],
                task,
            )
            continue
        records = complete_task(
            sessions[task["assignee"]],
            tasks[key],
            task.get("scenario", "pass"),
            account_names.get(task.get("proxy_member", "")),
            task.get("overview_photo", False),
            task.get("measurement_values"),
            task.get("photo_caption"),
            task.get("overview_captured_minutes_ago"),
            task.get("failure_comment"),
        )
        completed_records[key] = records
        office_results = sessions["office"].call(
            "GET", f"/inspection-tasks/{tasks[key]}/results"
        )
        point_results = {
            point["point_id"]: point["result"]
            for item in office_results["items"]
            for point in item["points"]
        }
        first_result = point_results[records[0][0]["point_id"]]
        expected = {
            "general": ("FAIL", "MODERATE"),
            "severe": ("FAIL", "SEVERE"),
            "not_applicable": ("NA", None),
        }.get(task.get("scenario", "pass"))
        actual = first_result["outcome"], first_result["severity"]
        if expected and actual != expected:
            raise RuntimeError(f"示範結果驗證失敗：{key}")
        na_reason = first_result["na_reason"]
        if task.get("scenario") == "not_applicable" and not na_reason:
            raise RuntimeError("不適用示範必須有原因")
        correction_by = task.get("correction_by")
        if correction_by:
            point, original = records[0]
            sessions[correction_by].call(
                "PATCH",
                f"/inspection-tasks/{tasks[key]}/results/{point['point_id']}",
                {
                    "expected_revision": original["revision"],
                    "comment": "DEMO 完成後更正：補充現場查核說明。",
                    "reason": "DEMO 示範完成後更正註記。",
                },
            )
            corrections = sessions["office"].call(
                "GET", f"/inspection-tasks/{tasks[key]}/corrections"
            )["items"]
            correction = next(
                record
                for record in corrections
                if record["target_id"] == point["point_id"]
            )
            valid_actor = correction["is_original_inspector"] is (
                correction_by == task["assignee"]
            )
            corrected_name = correction["corrected_by"]["name_zh"]
            valid_name = corrected_name == account_names[correction_by]
            valid_before = correction["before"].get("comment") == (
                original.get("comment")
            )
            valid_after = correction["after"].get("comment") == (
                "DEMO 完成後更正：補充現場查核說明。"
            )
            if not all((valid_actor, valid_name, valid_before, valid_after)):
                raise RuntimeError(f"完成後更正示範驗證失敗：{key}")
        if task.get("follow_up"):
            point = records[0][0]
            add_follow_up(
                sessions["office"],
                tasks[key],
                point["point_id"],
                evidence_photos,
            )
            deficiencies = sessions["office"].call(
                "GET", f"/inspection-tasks/{tasks[key]}/deficiencies"
            )["items"]
            history = next(
                row["follow_ups"]
                for row in deficiencies
                if row["point_id"] == point["point_id"]
            )
            history_outcomes = [record["state"] for record in history]
            # 改善歷程最新的在前，示範要驗的是最後一次（已改善）的照片。
            expected_outcomes = ["IMPROVED", "IMPROVING"]
            follow_up_record = history[0]
            has_follow_up_photo = len(follow_up_record["photos"]) == 1
            history_matches = history_outcomes == expected_outcomes
            if not history_matches or not has_follow_up_photo:
                raise RuntimeError("改善複查示範必須含歷程與照片")
        if task.get("void_after_standard_change"):
            project_key = task["project_key"]
            item_id = project_items[project_key][task["item"]]
            item_path = f"/projects/{projects[project_key]}"
            item_path += f"/inspection-items/{item_id}"
            # 與介面一致：先讀目前內容版本，再預覽影響，最後帶著版本與預覽
            # token 套用（先預覽再套用，並明確選擇要不要更新未完成的單）。
            current = next(
                row
                for row in sessions["office"].call(
                    "GET",
                    f"/projects/{projects[project_key]}/inspection-items",
                )["items"]
                if row["id"] == item_id
            )
            change = {
                "instruction": "DEMO 標準變更：依更新後規範重新查核。",
                "content_version": current["content_version"],
            }
            preview = sessions["office"].call(
                "POST", item_path + ":preview-change", change
            )
            sessions["office"].call(
                "PATCH",
                item_path,
                {
                    **change,
                    "preview_token": preview["preview_token"],
                    "apply_to_open_sheets": True,
                    "reinspect": True,
                },
            )
            voided = sessions["office"].call(
                "GET", f"/inspection-tasks/{tasks[key]}/voided-results"
            )
            completion = sessions[task["assignee"]].call(
                "GET",
                f"/field/inspection-tasks/{tasks[key]}/completion-check",
            )
            if voided["items"] or any(
                problem["kind"] == "needs_refill"
                for problem in completion["problems"]
            ):
                raise RuntimeError("完成的查驗單不得因檢查表變更而重新查核")
    admin_config = data["admin"]
    credentials = admin_config["username"], admin_config["password"]
    admin_view = login(base, *credentials)
    summary = {}
    if not trial:
        summary = check_test_dashboard(admin_view, projects["B"])
    create_deleted_people(admin_view, data, users, projects)
    return {
        "company_id": company["id"],
        "inactive_company_id": inactive_company["id"],
        "users": users,
        "projects": projects,
        "tasks": tasks,
        "photos": photos,
        "dashboard": summary,
    }


def main() -> None:
    """執行一次性資料初始化並可選擇輸出 UUID 對照表。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8300")
    parser.add_argument("--code", required=True)
    parser.add_argument("--out")
    parser.add_argument(
        "--profile",
        choices=PROFILES,
        default="full",
        help="full：全部資料（自動測試用，預設）；"
        "trial：只載入 DEMO-D、DEMO-E 與相關範本",
    )
    args = parser.parse_args()
    try:
        require_loopback_base(args.base)
        result = seed(args.base, args.code, args.profile)
    except (
        OSError,
        RuntimeError,
        ValueError,
        urllib.error.URLError,
    ) as error:
        sys.exit(f"demo seed failed: {error}")
    if args.out:
        output = json.dumps(result, ensure_ascii=False, indent=2)
        Path(args.out).write_text(output)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print("demo seed: done")


if __name__ == "__main__":
    main()
