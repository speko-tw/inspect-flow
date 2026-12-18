"""#381 示範資料契約與範本 payload 回歸測試。"""

import importlib.util
import json
from pathlib import Path

REPO = Path(__file__).parents[3]
DATA_PATH = REPO / "demo" / "data" / "seed.json"
SCRIPT_PATH = REPO / "demo" / "scripts" / "seed.py"


def load_seed_data() -> dict:
    """讀取 demo/ 中供啟動腳本與教學共同使用的資料。"""
    return json.loads(DATA_PATH.read_text())


def seed_tasks(project: dict) -> list[dict]:
    """同時讀取舊式單一計畫與多計畫 demo 資料。"""
    if "plans" in project:
        return [task for plan in project["plans"] for task in plan["tasks"]]
    return project["tasks"]


def load_seed_module():
    """載入獨立 CLI，驗證真正送往 API 的 payload builder。"""
    spec = importlib.util.spec_from_file_location("demo_seed", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_demo_accounts_cover_two_layer_access_identities():
    data = load_seed_data()
    accounts = {account["key"]: account for account in data["accounts"]}

    assert data["company"] == "示範公司"
    assert set(accounts) == {
        "office",
        "manager",
        "people_manager",
        "field_a",
        "field_b",
        "inactive_field",
        "consultant",
        "template_delegate",
        "template_manager",
        "no_access",
    }
    assert len(accounts) + 1 == 11
    assert data["admin"] == {
        "username": "admin",
        "password": "DemoAdmin2026",
    }

    expected = {
        "office": (
            "demo-office",
            {"project.create", "inspection.use", "template.use"},
            [],
            False,
        ),
        "manager": (
            "demo-manager",
            {"all_project_progress.read"},
            [],
            False,
        ),
        "people_manager": (
            "demo-people-manager",
            set(),
            [],
            False,
        ),
        "field_a": (
            "demo-field-a",
            {"project.use", "inspection.use"},
            [],
            False,
        ),
        "field_b": (
            "demo-field-b",
            {"project.use", "inspection.use"},
            [],
            False,
        ),
        "inactive_field": (
            "demo-inactive-field",
            set(),
            [],
            False,
        ),
        "consultant": (
            "demo-consultant",
            {"project.use", "inspection.use", "template.use"},
            [],
            True,
        ),
        "template_delegate": (
            "demo-template-delegate",
            set(),
            ["template"],
            False,
        ),
        "template_manager": (
            "demo-template-manager",
            {"template.manage"},
            [],
            False,
        ),
        "no_access": (
            "demo-no-access",
            set(),
            [],
            False,
        ),
    }
    for key, (username, permissions, delegated, external) in expected.items():
        account = accounts[key]
        assert account["username"] == username
        assert set(account["permissions"]) == permissions
        assert account["delegated_modules"] == delegated
        assert account["external"] is external

    assert accounts["people_manager"]["management_rights"] == {
        "people": True,
        "all_projects": False,
        "templates": False,
    }
    assert accounts["inactive_field"]["is_active"] is False

    assert (
        "template.manage" not in accounts["template_delegate"]["permissions"]
    )
    assert accounts["no_access"]["permissions"] == []
    assert accounts["no_access"]["delegated_modules"] == []

    projects = data["projects"]
    assert {project["client"] for project in projects} == {
        "示範公司",
        "示範廠機電工程",
    }
    role_names = data["roles"]
    project_roles = {key: [] for key in accounts}
    project_roles["admin"] = []
    for project in projects:
        # 專案建立 API 會自動給建立者內業角色，因此要補入角色預期。
        project_roles["office"].append(role_names["office"])
        for member, role in project["members"]:
            project_roles[member].append(role_names[role])

    assert project_roles == {
        "admin": [],
        "office": ["專案工程師", "專案工程師", "專案工程師"],
        "manager": [],
        "people_manager": [],
        "field_a": ["現場工程師", "現場工程師", "現場工程師"],
        "field_b": ["現場工程師", "現場工程師", "現場工程師"],
        "inactive_field": [],
        "consultant": ["專案查閱人員"],
        "template_delegate": [],
        "template_manager": [],
        "no_access": [],
    }


def test_demo_projects_cover_statuses_and_real_dispatch_walkthrough():
    data = load_seed_data()
    projects = {project["key"]: project for project in data["projects"]}
    tasks = [
        task for project in projects.values() for task in seed_tasks(project)
    ]

    assert set(projects) == {"A", "B", "C"}
    assert {task["status"] for task in tasks} == {
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
        "COMPLETED",
        "CANCELLED",
    }
    walkthrough = next(
        task for task in projects["B"]["tasks"] if task["key"] == "walkthrough"
    )
    assert walkthrough["status"] == "DRAFT"
    assert walkthrough["assignee"] == "field_a"
    assert any(
        member == ["consultant", "reader"]
        for member in projects["B"]["members"]
    )


def test_demo_task_locations_do_not_include_status_or_demo_notes():
    data = load_seed_data()
    locations = [
        task["location"]
        for project in data["projects"]
        for task in seed_tasks(project)
    ]

    forbidden = ("已開始", "請開始查核", "完成紀錄", "取消紀錄", "草稿")
    assert all(
        word not in location for location in locations for word in forbidden
    )


def test_demo_c_has_three_trades_and_complete_plan_task_inventory():
    project = next(
        item for item in load_seed_data()["projects"] if item["key"] == "C"
    )
    tasks = seed_tasks(project)
    items = project["inspection_items"]

    assert project["code"] == "DEMO-C"
    assert len(project["zones"]) == 13
    assert len(items) == 17
    assert sum(len(item["points"]) for item in items) == 60
    assert {item["code"] for item in items} == {
        "IN-01",
        "CO-01",
        "CO-02",
        "IN-02",
        "IN-03",
        "IN-04",
        "CO-03",
        "CO-04",
        "CO-05",
        "CO-06",
        "CO-07",
        "IN-05",
        "IN-06",
        "CO-10",
        "CO-11",
        "CO-12",
        "CO-13",
    }
    assert {item["code"]: len(item["points"]) for item in items} == {
        "IN-01": 8,
        "CO-01": 5,
        "CO-02": 1,
        "IN-02": 6,
        "IN-03": 2,
        "IN-04": 2,
        "CO-03": 5,
        "CO-04": 3,
        "CO-05": 4,
        "CO-06": 3,
        "CO-07": 4,
        "IN-05": 7,
        "IN-06": 2,
        "CO-10": 2,
        "CO-11": 4,
        "CO-12": 1,
        "CO-13": 1,
    }
    assert all(
        point["title"].startswith(point["sequence"])
        for item in items
        for point in item["points"]
    )
    assert "待提供" not in json.dumps(project, ensure_ascii=False)
    assert len(project["plans"]) == 8
    assert len(tasks) == 37
    assert {task["status"] for task in tasks} == {
        "DRAFT",
        "PENDING",
        "COMPLETED",
    }
    assert sum(task["status"] == "COMPLETED" for task in tasks) == 4
    assert sum(task["status"] == "PENDING" for task in tasks) == 2
    assert all(
        plan["planned_completion_date"].startswith("2027-")
        for plan in project["plans"]
    )
    assert any(task.get("follow_up") for task in tasks)
    assert any(task.get("proxy_external_name") for task in tasks)
    assert any(task.get("items") == ["CO-03", "CO-04"] for task in tasks)
    assert any(task["zone"] == "進料暫存區" for task in tasks)
    by_code = {item["code"]: item for item in items}
    dimensions = next(
        point
        for point in by_code["IN-01"]["points"]
        if point["sequence"] == "1.2"
    )
    assert [field["unit"] for field in dimensions["fields"]] == [
        "mm",
        "mm",
        "mm",
        "mm/1000 mm",
    ]
    assert dimensions["fields"][0]["standard"] == {
        "condition": "range",
        "range_form": "tolerance",
        "value": "7000",
        "tolerance": "2",
    }
    trial = next(
        point
        for point in by_code["CO-12"]["points"]
        if point["sequence"] == "5.1"
    )
    assert trial["fields"][0]["unit"] == "L/s"
    assert trial["fields"][0]["standard"] == {
        "condition": "<=",
        "value": "0.5",
    }


def test_template_payload_links_numeric_standard_to_its_field():
    data = load_seed_data()
    seed = load_seed_module()
    payloads = [
        seed.build_template_points(template["points"])
        for template in data["templates"]
    ]
    points = [point for template in payloads for point in template]
    numeric_points = [point for point in points if point["numeric_standard"]]

    assert len(numeric_points) == 4
    for point in numeric_points:
        standard = point["numeric_standard"]
        field_ids = {
            field["client_id"] for field in point["measurement_fields"]
        }
        assert standard["measurement_field_client_id"] in field_ids
        assert point["evidence_requirements"]


def test_templates_include_a_separate_system_for_apply_walkthrough():
    templates = load_seed_data()["templates"]
    by_system = {}
    for template in templates:
        system = template.get("system", "給排水")
        by_system.setdefault(system, []).append(template["title"])

    assert by_system["給排水"] == [
        "排水管坡度檢查",
        "給水管試壓檢查",
        "止水閥標示檢查",
    ]
    assert by_system["電氣設備"] == [
        "配電盤外觀檢查",
        "接地電阻量測",
    ]


def test_seed_creates_systems_and_resets_sequences_per_system():
    seed = load_seed_module()

    class RecordingApi:
        def __init__(self):
            self.calls = []

        def call(self, method, path, body):
            self.calls.append((method, path, body))
            if path == "/template-categories":
                return {"id": "category"}
            if path.endswith("/systems"):
                return {"id": body["name"]}
            return {"id": body["title"]}

    api = RecordingApi()
    ids = seed.create_templates(api, load_seed_data()["templates"])
    created = [
        body for method, path, body in api.calls if path == "/templates"
    ]

    assert ids["system_id"] == "給排水"
    assert [item["sequence"] for item in created] == [1, 2, 3, 1, 2]
    assert [item["system_id"] for item in created] == [
        "給排水",
        "給排水",
        "給排水",
        "電氣設備",
        "電氣設備",
    ]


def test_seed_retains_default_system_id_for_project_task_templates():
    seed = load_seed_module()

    class RecordingApi:
        def call(self, method, path, body):
            if path == "/template-categories":
                return {"id": "category"}
            if path.endswith("/systems"):
                return {"id": body["name"]}
            return {"id": body["title"]}

    result = seed.create_templates(
        RecordingApi(), load_seed_data()["templates"]
    )

    assert result["排水管坡度檢查"] == "排水管坡度檢查"
    assert result["接地電阻量測"] == "接地電阻量測"
    assert result["system_id"] == "給排水"


README_PATH = REPO / "demo" / "README.md"
PERMISSION_CODES_PATH = REPO / "backend" / "app" / "permission_codes.json"


def test_readme_account_table_matches_seed_accounts():
    """README 帳號表的帳號、密碼與登入落點必須與 seed 一致。"""
    data = load_seed_data()
    expected = {
        data["admin"]["username"]: (data["admin"]["password"], "全部專案"),
    }
    landings = {
        "office": "我的專案",
        "manager": "全部專案",
        "people_manager": "人員與公司",
        "field_a": "我的任務",
        "field_b": "我的任務",
        "inactive_field": None,
        "consultant": "我的專案",
        "template_delegate": "歡迎使用",
        "template_manager": "範本",
        "no_access": "歡迎使用",
    }
    for account in data["accounts"]:
        expected[account["username"]] = (
            account["password"],
            landings[account["key"]],
        )

    rows = {}
    for line in README_PATH.read_text().splitlines():
        cells = [cell.strip() for cell in line.strip("|").split("|")]
        if len(cells) == 3 and cells[0].startswith("`demo-"):
            rows[cells[0].strip("`")] = cells
        elif len(cells) == 3 and cells[0] == "`admin`":
            rows["admin"] = cells

    assert set(rows) == set(expected)
    for username, (password, landing) in expected.items():
        cells = rows[username]
        assert cells[1] == f"`{password}`"
        if landing is None:
            assert "無法登入" in cells[2]
        else:
            assert f"登入落在「{landing}」" in cells[2]


def test_seed_creates_inactive_company_without_people():
    """#1186：停用且無人員的示範公司，供走查公司停用與刪除。"""
    seed = load_seed_module()
    data = load_seed_data()

    assert data["inactive_company"]
    assert data["inactive_company"] != data["company"]

    class RecordingApi:
        def __init__(self):
            self.calls = []

        def call(self, method, path, body=None):
            self.calls.append((method, path, body))
            return {"id": "inactive-1"}

    api = RecordingApi()
    company = seed.create_inactive_company(api, data["inactive_company"])

    assert company == {"id": "inactive-1"}
    assert api.calls == [
        ("POST", "/companies", {"name": data["inactive_company"]}),
        (
            "PUT",
            "/companies/inactive-1/active",
            {"is_active": False, "disable_user_ids": []},
        ),
    ]


def test_readme_documents_people_and_company_walkthrough():
    """走查要寫明停用公司，以及 admin 與人員管理者的對照。"""
    readme = README_PATH.read_text()
    data = load_seed_data()
    section = readme.split("## 人員與公司走查", 1)[1].split("\n## ", 1)[0]

    assert data["inactive_company"] in section
    assert "`admin`" in section and "`demo-people-manager`" in section
    for label in ("刪除公司…", "刪除人員…", "啟用帳號", "（已停用）"):
        assert label in section


def test_seed_has_exactly_one_overview_photo_with_capture_time():
    """#1186：一張帶拍攝時間，其餘只有上傳時間，兩種標示都能走查。"""
    data = load_seed_data()
    captured = [
        task
        for project in data["projects"]
        for task in seed_tasks(project)
        if task.get("overview_captured_minutes_ago") is not None
    ]

    assert [task["name"] for task in captured] == ["設備間試壓紀錄"]
    assert captured[0]["overview_photo"] is True
    # 600 秒內才不會被標成非即時拍攝（FEV-R27）。
    assert 0 < captured[0]["overview_captured_minutes_ago"] < 10


def test_overview_photo_upload_sends_capture_time_only_when_asked(
    monkeypatch,
):
    # 照片產生器與 seed 同在 demo/scripts，執行時靠腳本目錄在 sys.path。
    monkeypatch.syspath_prepend(str(SCRIPT_PATH.parent))
    seed = load_seed_module()

    class RecordingApi:
        def __init__(self):
            self.bodies = []

        def send(self, method, path, data, headers, ok):
            self.bodies.append(data.decode("latin-1"))
            return {"id": "photo"}

    plain, timed = RecordingApi(), RecordingApi()
    seed.upload_overview_photo(plain, "task", "item", "無拍攝時間")
    seed.upload_overview_photo(timed, "task", "item", "有拍攝時間", 3)

    assert "captured_at" not in plain.bodies[0]
    assert 'name="captured_at"' in timed.bodies[0]
    assert "camera" in timed.bodies[0]


def test_readme_documents_photo_page_walkthrough():
    section = README_PATH.read_text().split("## 報告頁籤走查", 1)[1]
    section = section.split("\n## ", 1)[0]

    for phrase in ("查驗照片", "拍攝時間", "上傳時間", "每頁最多 3 張"):
        assert phrase in section


def test_external_accounts_hold_only_external_allowed_permissions():
    """外部協作帳號不得直接持有登記表標為「外部不可用」的權限。"""
    registry = json.loads(PERMISSION_CODES_PATH.read_text())["codes"]
    allowed = {item["code"] for item in registry if item["external_allowed"]}
    external = [
        account
        for account in load_seed_data()["accounts"]
        if account["external"]
    ]

    assert external
    for account in external:
        assert set(account["permissions"]) <= allowed, account["username"]
        assert account["delegated_modules"] == []


def test_seed_rejects_non_loopback_base():
    """#711：seed 只接受本機位址，避免把示範帳號寫進別人的環境。"""
    import pytest

    seed = load_seed_module()
    for ok in (
        "http://127.0.0.1:8300",
        "http://localhost:8300",
        "http://[::1]:8300",
    ):
        assert seed.require_loopback_base(ok) == ok
    for bad in (
        "http://192.168.1.20:8300",
        "https://staging.example.test",
        "http://localhost.example.test",
        "http://0.0.0.0:8300",
    ):
        with pytest.raises(ValueError, match="loopback"):
            seed.require_loopback_base(bad)
        with pytest.raises(ValueError, match="loopback"):
            seed.Api(bad)


def test_start_script_binds_loopback_unless_https():
    """#711：預設 `--host 127.0.0.1`，只有 --https 才綁區網 IP。"""
    script = (REPO / "demo" / "scripts" / "start.sh").read_text()
    assert "0.0.0.0" not in script
    assert "HOST_ARGS=(--host 127.0.0.1)" in script
    https_block = script.split('if [ "$HTTPS" = 1 ]; then', 1)[1]
    assert 'INSPECTFLOW_DEV_HOST="$LAN_IP"' in https_block
    assert "HOST_ARGS=()" in https_block


def test_e2e_scripts_reject_non_loopback_base_url():
    """#711：e2e 的 DEMO_BASE_URL 非本機位址一律拒絕。"""
    import shutil
    import subprocess

    import pytest

    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    module = REPO / "demo" / "e2e" / "base-url.mjs"
    program = (
        "import(process.argv[1]).then(({demoBaseUrl}) => {"
        "for (const url of process.argv.slice(2)) {"
        "try { demoBaseUrl(url); console.log('ok') }"
        "catch { console.log('rejected') } } })"
    )
    result = subprocess.run(
        [
            node,
            "-e",
            program,
            module.as_uri(),
            "http://127.0.0.1:1",
            "http://localhost:1",
            "http://[::1]:1",
            "http://192.168.1.20:1",
            "https://staging.example.test",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert result.stdout.split() == [
        "ok",
        "ok",
        "ok",
        "rejected",
        "rejected",
    ]
    for name in (
        "walkthrough",
        "field-acceptance",
        "template-acceptance",
        "permissions-acceptance",
        "completion-acceptance",
    ):
        text = (REPO / "demo" / "e2e" / f"{name}.mjs").read_text()
        assert "process.env.DEMO_BASE_URL" not in text
        assert "demoBaseUrl()" in text
