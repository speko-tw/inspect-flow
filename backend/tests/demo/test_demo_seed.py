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


def test_demo_accounts_cover_fixed_role_and_management_right_identities():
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
        "template_manager",
        "no_access",
    }
    assert len(accounts) + 1 == 10
    assert data["admin"] == {
        "username": "admin",
        "password": "DemoAdmin2026",
    }
    usernames = {
        "office": "demo-office",
        "manager": "demo-manager",
        "people_manager": "demo-people-manager",
        "field_a": "demo-field-a",
        "field_b": "demo-field-b",
        "inactive_field": "demo-inactive-field",
        "consultant": "demo-consultant",
        "template_manager": "demo-template-manager",
        "no_access": "demo-no-access",
    }
    for key, username in usernames.items():
        assert accounts[key]["username"] == username
        # 沒有模組權限、委派與外部協作旗標（#1075）。
        assert not {"permissions", "delegated_modules", "external"} & set(
            accounts[key]
        )

    rights = {
        key: account.get("management_rights")
        for key, account in accounts.items()
    }
    assert rights["people_manager"] == {
        "people": True,
        "all_projects": False,
        "templates": False,
    }
    assert rights["manager"] == {
        "people": False,
        "all_projects": True,
        "templates": False,
    }
    assert rights["template_manager"] == {
        "people": False,
        "all_projects": False,
        "templates": True,
    }
    assert accounts["inactive_field"]["is_active"] is False

    projects = data["projects"]
    assert {project["client"] for project in projects} == {
        "示範公司",
        "示範廠機電工程",
    }
    # 專案角色只有四個固定角色鍵（DOM-R19）。
    assert data["roles"] == {
        "office": "engineer",
        "field": "inspector",
        "reader": "viewer",
    }
    role_keys = data["roles"]
    project_roles = {key: [] for key in accounts}
    project_roles["admin"] = []
    for project in projects:
        # 種子由 Admin 建立專案並指定 demo-office 為專案經理。
        project_roles["office"].append("manager")
        for member, role in project["members"]:
            project_roles[member].append(role_keys[role])

    assert project_roles == {
        "admin": [],
        # DEMO-E 在完整組合沒有其他成員，只有專案經理。
        "office": ["manager", "manager", "manager", "manager"],
        "manager": [],
        "people_manager": [],
        "field_a": ["inspector", "inspector"],
        "field_b": ["inspector", "inspector"],
        "inactive_field": [],
        "consultant": ["viewer"],
        "template_manager": [],
        "no_access": [],
    }


def test_demo_projects_cover_statuses_and_real_dispatch_walkthrough():
    data = load_seed_data()
    projects = {project["key"]: project for project in data["projects"]}
    tasks = [
        task for project in projects.values() for task in seed_tasks(project)
    ]

    assert set(projects) == {"A", "B", "D", "E"}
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


def test_template_payload_links_numeric_standard_to_its_field():
    data = load_seed_data()
    seed = load_seed_module()
    payloads = [
        seed.build_template_points(template["points"])
        for template in data["templates"]
    ]
    points = [point for template in payloads for point in template]
    numeric_points = [point for point in points if point["numeric_standard"]]

    assert len(points) == 127
    assert len(numeric_points) == 35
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
        "排水管坡度與吊架檢查",
        "給水管試壓檢查",
        "止水閥標示檢查",
    ]
    assert by_system["電氣設備"] == [
        "配電盤外觀檢查",
        "接地電阻量測",
    ]
    assert by_system["給水配管（進料到試壓）"] == [
        "進料查驗：鋼管",
        "進料查驗：閥件",
        "施工中查驗：配管與吊架",
        "施工完成查驗：管路試壓",
    ]
    assert by_system["材料進場（通用）"] == ["進料查驗：通用材料"]
    assert by_system["隔間庫板（進料到安裝）"] == [
        "進料查驗：隔間庫板",
        "施工中查驗：隔間庫板安裝",
    ]
    assert by_system["空調風管（進料到測試）"] == [
        "進料查驗：風管",
        "進料查驗：風門與風口",
        "施工中查驗：風管安裝",
        "施工完成查驗：風管漏風測試",
    ]
    assert by_system["空調水與空壓管路（進料到試壓）"] == [
        "進料查驗：不鏽鋼管",
        "施工中查驗：立管與支撐",
        "施工完成查驗：空調水管水壓試驗",
        "施工完成查驗：管路氣壓試驗",
    ]
    assert by_system["電氣配線（進料到測試）"] == [
        "進料查驗：電纜與導線管",
        "施工中查驗：導線管與配線",
        "施工完成查驗：絕緣電阻測試",
    ]
    assert by_system["防火填塞"] == [
        "進料查驗：防火填塞材料",
        "施工中查驗：防火填塞",
    ]
    assert by_system["管路保溫"] == [
        "進料查驗：保溫材料",
        "施工完成查驗：管路保溫",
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

    systems = [
        ("給排水", 3),
        ("電氣設備", 2),
        ("給水配管（進料到試壓）", 4),
        ("材料進場（通用）", 1),
        ("隔間庫板（進料到安裝）", 2),
        ("空調風管（進料到測試）", 4),
        ("空調水與空壓管路（進料到試壓）", 4),
        ("電氣配線（進料到測試）", 3),
        ("防火填塞", 2),
        ("管路保溫", 2),
    ]
    assert [item["sequence"] for item in created] == [
        sequence for _, count in systems for sequence in range(1, count + 1)
    ]
    assert [item["system_id"] for item in created] == [
        name for name, count in systems for _ in range(count)
    ]
    assert set(ids["systems"]) == {name for name, _ in systems}


def test_seed_returns_template_ids_by_title_without_default_system():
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

    assert result["排水管坡度與吊架檢查"] == "排水管坡度與吊架檢查"
    assert result["接地電阻量測"] == "接地電阻量測"
    # 精簡組合沒有「給排水」，不得再假設它存在。
    assert "system_id" not in result


def test_trial_profile_keeps_only_the_shown_projects_and_templates():
    data = load_seed_data()
    seed = load_seed_module()
    full = seed.profile_data(data, "full")
    trial = seed.profile_data(data, "trial")

    assert full is data
    assert [project["key"] for project in trial["projects"]] == ["D", "E"]
    assert all(
        template.get("audience") != "test" for template in trial["templates"]
    )
    # 精簡組合用到的系統都在，專案套用的系統也都建得出來。
    systems = {
        template.get("system", "給排水") for template in trial["templates"]
    }
    for project in trial["projects"]:
        wanted = project.get(
            "template_systems", [project.get("template_system")]
        )
        assert set(wanted) <= systems
    assert trial["deleted_people"] == []
    members = {
        project["key"]: project["members"] for project in trial["projects"]
    }
    assert members["D"] == []
    assert members["E"] == [
        ["field_a", "field"],
        ["field_b", "field"],
        ["consultant", "reader"],
    ]


def test_trial_profile_roles_match_the_two_shown_projects():
    data = load_seed_data()
    trial = load_seed_module().profile_data(data, "trial")
    roles = {}
    for project in trial["projects"]:
        roles.setdefault("office", []).append("manager")
        for member, role in project["members"]:
            roles.setdefault(member, []).append(data["roles"][role])

    assert roles == {
        "office": ["manager", "manager"],
        "field_a": ["inspector"],
        "field_b": ["inspector"],
        "consultant": ["viewer"],
    }


def test_demo_e_tasks_cover_three_finished_examples_and_six_exercises():
    project = next(
        project
        for project in load_seed_data()["projects"]
        if project["key"] == "E"
    )
    tasks = seed_tasks(project)
    finished = [task for task in tasks if task["status"] == "COMPLETED"]
    exercises = [task for task in tasks if task["status"] != "COMPLETED"]

    assert [task["key"] for task in finished] == [
        "board_in1",
        "riser",
        "air_test",
    ]
    assert len(exercises) == 6
    assert all("（練習）" in task["name"] for task in exercises)
    # 每個任務都對得到專案套用的範本項目。
    titles = {
        template["title"]
        for template in load_seed_data()["templates"]
        if template.get("system") in project["template_systems"]
    }
    assert {task["item"] for task in tasks} <= titles


README_PATH = REPO / "demo" / "README.md"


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
        "field_a": "我的查驗單",
        "field_b": "我的查驗單",
        "inactive_field": None,
        "consultant": "我的專案",
        "template_manager": "檢查表範本",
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
    # 專案角色頁籤已移除，人員管理者也能重新啟用一般人員。
    assert "重新啟用僅限系統管理員" not in section
    assert "「專案角色」" not in section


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


STORY_SYSTEM = "給水配管（進料到試壓）"
STORY_STAGES = ("進料查驗", "施工中查驗", "施工完成查驗")

# 照片標示只印項目名稱，所以名稱必須涵蓋底下每個項次：每個項次
# 都要歸到一個主題，且該主題字樣出現在項目名稱裡。新增項次時，這張表
# 沒補上就會失敗，逼人想清楚名稱還對不對得上。
TEMPLATE_TOPICS = {
    "排水管坡度與吊架檢查": {
        "排水橫管坡度": "坡度",
        "支撐吊架間距": "吊架",
    },
    "進料查驗：鋼管": {
        "規格與數量": "鋼管",
        "出廠證明與批號": "鋼管",
        "外觀": "鋼管",
        "管外徑抽驗": "鋼管",
        "管壁厚抽驗": "鋼管",
        "存放": "鋼管",
    },
    "進料查驗：閥件": {
        "規格與數量": "閥件",
        "出廠證明": "閥件",
        "外觀與標示": "閥件",
        "開關動作": "閥件",
    },
    "施工中查驗：配管與吊架": {
        "使用已查驗合格的管材": "配管",
        "管路位置與高程": "配管",
        "接頭": "配管",
        "吊架間距": "吊架",
        "管口保護": "配管",
    },
    "施工完成查驗：管路試壓": {
        "試壓前準備": "試壓",
        "試驗壓力": "試壓",
        "持壓時間": "試壓",
        "壓力降": "試壓",
        "接頭滲漏": "試壓",
    },
    "進料查驗：通用材料": {
        "品名、規格與數量": "材料",
        "證明文件": "材料",
        "外觀與包裝": "材料",
        "尺寸抽驗": "材料",
        "存放": "材料",
    },
}


def story_project() -> dict:
    return next(
        item for item in load_seed_data()["projects"] if item["key"] == "D"
    )


def story_tasks() -> dict[str, dict]:
    return {task["key"]: task for task in seed_tasks(story_project())}


def template_by_title() -> dict[str, dict]:
    return {item["title"]: item for item in load_seed_data()["templates"]}


def test_demo_d_tells_the_story_from_incoming_to_pressure_test():
    """DEMO-D 一個帳號走完：先後順序、狀態與練習用草稿都要在。"""
    project = story_project()
    data = load_seed_data()

    assert project["code"] == "DEMO-D"
    assert project["members"] == []
    assert project["template_system"] == STORY_SYSTEM
    assert STORY_SYSTEM in {item.get("system") for item in data["templates"]}
    assert [plan["name"][0] for plan in project["plans"]] == ["1", "2", "3"]
    dates = [plan["planned_completion_date"] for plan in project["plans"]]
    assert dates == sorted(dates)
    assert all(date.startswith("2027-") for date in dates)
    for plan, stage in zip(project["plans"], STORY_STAGES, strict=True):
        assert stage in plan["name"]

    tasks = story_tasks()
    status = {key: task["status"] for key, task in tasks.items()}
    assert status == {
        "in_pipe1": "COMPLETED",
        "in_valve": "COMPLETED",
        "in_pipe2": "DRAFT",
        "in_pipe3": "DRAFT",
        "co_pipe": "COMPLETED",
        "co_test": "COMPLETED",
    }
    # 一個人從頭做到尾：所有任務指派給 demo-office，不需要換帳號。
    assert {task["assignee"] for task in tasks.values()} == {"office"}
    practice = [task for task in tasks.values() if task["status"] == "DRAFT"]
    assert len(practice) == 2
    assert all("練習" in task["name"] for task in practice)
    assert {task["item"] for task in practice} == {"進料查驗：鋼管"}
    # 練習用草稿只有名稱與地點，不帶結果，才是空白任務。
    assert all(
        not {"point_results", "photos"} & set(task) for task in practice
    )


def test_demo_d_incoming_failure_is_followed_up_and_kept_in_history():
    """進料外觀不符合 4 支：改善中到已改善，原判定不被覆蓋。"""
    appearance = story_tasks()["in_pipe1"]["point_results"]["外觀"]

    assert appearance["outcome"] == "FAIL"
    assert appearance["severity"] == "MODERATE"
    assert appearance["measurements"] == {
        "檢查數量": "60",
        "不合格數量": "4",
    }
    assert "4 支" in appearance["comment"]
    steps = appearance["follow_ups"]
    assert [step["outcome"] for step in steps] == [
        "NOT_IMPROVED",
        "IMPROVED",
    ]
    assert steps[-1]["scene"]
    # 缺失說明由任務自帶，不得是試壓用語。
    assert "試壓" not in appearance["comment"]


def test_demo_d_lot_number_is_the_same_from_incoming_to_installation():
    """進料登記的批號，就是施工中填的使用批號，也畫在示意圖上。"""
    tasks = story_tasks()
    incoming = tasks["in_pipe1"]["point_results"]["出廠證明與批號"]
    used = tasks["co_pipe"]["point_results"]["使用已查驗合格的管材"]
    lot = incoming["measurements"]["批號"]

    assert lot
    assert used["measurements"]["使用批號"] == lot
    scenes = (SCRIPT_PATH.parent / "photo_scenes.py").read_text()
    # 證明文件與管身標示兩張圖都印著同一個批號。
    assert scenes.count(lot) >= 2


def test_demo_d_certificate_photos_carry_their_own_numbers():
    """出廠證明圖只能印自己那批的編號：閥件不得出現鋼管批號。"""
    tasks = story_tasks()
    lot = tasks["in_pipe1"]["point_results"]["出廠證明與批號"]["measurements"][
        "批號"
    ]
    sources = (SCRIPT_PATH.parent / "photo_scenes.py").read_text()

    def branch(scene: str) -> str:
        head = f'scene == "{scene}":'
        body = sources.split(head, 1)[1]
        return body.split("\n    elif scene", 1)[0]

    def scenes_of(key: str) -> set[str]:
        return {photo["scene"] for photo in tasks[key]["photos"]}

    assert lot in branch("certificate")
    assert lot not in branch("valve_certificate")
    assert "certificate" in scenes_of("in_pipe1")
    assert "valve_certificate" in scenes_of("in_valve")
    assert "certificate" not in scenes_of("in_valve")
    # 證明圖印的證明編號，要與任務填的一致。
    valve_no = tasks["in_valve"]["point_results"]["出廠證明"]["measurements"][
        "證明編號"
    ]
    pipe_no = tasks["in_pipe1"]["point_results"]["出廠證明與批號"][
        "measurements"
    ]["證明編號"]
    assert valve_no in branch("valve_certificate")
    assert pipe_no in branch("certificate")


def test_demo_d_pressure_test_holds_pressure_and_time_is_consistent():
    results = story_tasks()["co_test"]["point_results"]
    start = results["試驗壓力"]["measurements"]["起始壓力"]
    hold = results["持壓時間"]["measurements"]
    end = results["壓力降"]["measurements"]
    templates = template_by_title()["施工完成查驗：管路試壓"]
    standard = {
        point["title"]: field["standard"]
        for point in templates["points"]
        for field in point.get("fields", [])
        if field.get("standard")
    }

    assert float(start) >= float(standard["試驗壓力"]["value"])
    assert float(hold["持壓時間"]) >= float(standard["持壓時間"]["value"])
    assert hold["開始時間"] == "10:00" and hold["結束時間"] == "11:00"
    drop = float(start) - float(end["結束壓力"])
    assert drop <= float(standard["壓力降"]["value"])
    # 壓力降欄位是人填的，系統不會自動算，所以要和兩端壓力一致。
    assert abs(float(end["壓力降"]) - drop) < 1e-9


def test_demo_d_story_results_and_photos_match_template_points():
    """結果與照片只能指向範本裡真的有的項次；每個項次至少一張。"""
    templates = template_by_title()
    for key, task in story_tasks().items():
        if task["status"] != "COMPLETED":
            continue
        points = templates[task["item"]]["points"]
        titles = [point["title"] for point in points]
        specs = task["point_results"]
        assert set(specs) <= set(titles), key
        fields = {
            point["title"]: {field["name"] for field in point["fields"]}
            for point in points
        }
        for title, spec in specs.items():
            measured = set(spec.get("measurements", {}))
            assert measured <= fields[title], (key, title)
        # 每個量測欄位都要有值，seed 才不會送出空欄位。
        for title in titles:
            given = set(specs.get(title, {}).get("measurements", {}))
            assert given == fields[title], (key, title)
        covered = [t for photo in task["photos"] for t in photo["points"]]
        assert set(covered) == set(titles), key
        assert all(photo["caption"] for photo in task["photos"]), key


def test_demo_d_scene_names_all_render():
    """示意圖名稱打錯字要在測試就失敗，不要等到重建資料才爆。"""
    scenes = {
        photo["scene"]
        for task in story_tasks().values()
        for photo in task.get("photos", [])
    }
    for task in story_tasks().values():
        for spec in task.get("point_results", {}).values():
            for step in spec.get("follow_ups", []):
                if step.get("scene"):
                    scenes.add(step["scene"])
    module_path = SCRIPT_PATH.parent / "photo_scenes.py"
    spec = importlib.util.spec_from_file_location("demo_scenes", module_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    assert len(scenes) >= 12
    for scene in scenes:
        assert module.scene_photo(scene)[:2] == b"\xff\xd8", scene
    import pytest

    with pytest.raises(KeyError):
        module.scene_photo("typo")


def test_template_titles_cover_every_point_they_contain():
    """項目名稱是照片標示唯一印出的文字，必須涵蓋底下所有項次。"""
    templates = template_by_title()

    assert set(TEMPLATE_TOPICS) <= set(templates)
    for title, topics in TEMPLATE_TOPICS.items():
        points = [point["title"] for point in templates[title]["points"]]
        assert sorted(points) == sorted(topics), title
        for point, topic in topics.items():
            assert topic in title, (title, point)

    for title in (
        name
        for name, item in templates.items()
        if item.get("system") in {STORY_SYSTEM, "材料進場（通用）"}
    ):
        stage, _, topic = title.partition("：")
        assert stage in STORY_STAGES and topic, title
        # 範本說明要告訴使用者何時查、一批查一次還是一處查一次。
        assert templates[title]["instruction"]


def test_story_templates_are_labelled_as_demo_values():
    """數值標準是示範值，說明要寫明，避免被當成驗收依據。"""
    templates = template_by_title()
    for title in (
        "進料查驗：鋼管",
        "施工中查驗：配管與吊架",
        "施工完成查驗：管路試壓",
    ):
        numeric = [
            point
            for point in templates[title]["points"]
            for field in point.get("fields", [])
            if field.get("standard")
        ]
        assert numeric, title
        assert all("示範值" in point["instruction"] for point in numeric)


def test_complete_story_task_rejects_unknown_point_names(monkeypatch):
    """項次名稱打錯要明確失敗，不能悄悄少填。"""
    import pytest

    # 與 seed 同在 demo/scripts，執行時靠腳本目錄在 sys.path。
    monkeypatch.syspath_prepend(str(SCRIPT_PATH.parent))
    seed = load_seed_module()

    class Api:
        def call(self, method, path, body=None):
            return {
                "items": [
                    {
                        "item_id": "item",
                        "points": [
                            {
                                "title": "規格與數量",
                                "point_id": "p1",
                                "measurement_fields": [],
                            }
                        ],
                    }
                ]
            }

    task = {"point_results": {"不存在的項次": {}}, "photos": []}
    with pytest.raises(RuntimeError, match="對不到"):
        seed.complete_story_task(Api(), Api(), "task", task)


def test_demo_checklist_types_are_explicit_and_match_sheet_examples():
    """#1305：進料、施工與測試可直接在開單類型下找到。"""
    data = load_seed_data()
    types = {row["title"]: row["inspection_type"] for row in data["templates"]}
    for title, kind in types.items():
        assert kind in {"INTAKE", "BUILD", "TEST"}
        if title.startswith("進料查驗"):
            assert kind == "INTAKE"
        if title.startswith("施工中查驗"):
            assert kind == "BUILD"
        if any(word in title for word in ("漏風測試", "水壓試驗", "氣壓試驗")):
            assert kind == "TEST"
    for project in data["projects"]:
        for task in seed_tasks(project):
            assert task["inspection_type"] == types[task["item"]]


def test_seed_template_payload_obeys_existing_api_contract():
    """#1305：類型由專案檢查表流程設定，不送範本 API 未支援的欄位。"""
    from uuid import UUID

    from app.template_structure import TemplateBody

    seed = load_seed_module()
    bodies = []

    class RecordingApi:
        def call(self, method, path, body):
            if path == "/templates":
                TemplateBody.model_validate(body)
                bodies.append(body)
            return {"id": str(UUID(int=1))}

    seed.create_templates(RecordingApi(), load_seed_data()["templates"])
    assert len(bodies) == len(load_seed_data()["templates"])


def test_seed_sets_type_for_checklists_without_example_tasks():
    """#1305：未被示範單使用的表也可由進料或施工類型直接找到。"""
    seed = load_seed_module()
    data = load_seed_data()
    project = next(p for p in data["projects"] if p["key"] == "E")
    rows = [
        {
            "id": str(index),
            "title": t["title"],
            "inspection_type": None,
            "content_version": "DEMO",
        }
        for index, t in enumerate(data["templates"])
        if t.get("system", "給排水") in project["template_systems"]
    ]
    patched = {}

    class RecordingApi:
        def call(self, method, path, body):
            if method == "PATCH":
                patched[path.rsplit("/", 1)[-1]] = body["inspection_type"]
            return {"preview_token": "DEMO"}

    seed.set_checklist_types(RecordingApi(), "DEMO", project, rows)
    assert len(patched) == len(rows)
    for row in rows:
        kind = patched[row["id"]]
        if row["title"].startswith("進料查驗"):
            assert kind == "INTAKE"
        elif row["title"].startswith("施工中查驗"):
            assert kind == "BUILD"
