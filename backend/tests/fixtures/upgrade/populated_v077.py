"""「有資料的 v0.7.7 資料庫」夾具（SHT-R15）。

用法：先把空資料庫以 alembic 升到 ``FIXTURE_REVISION``，再呼叫
:func:`seed_populated_v077` 寫入示範資料。資料全部是虛構的 DEMO，
每張表（``alembic_version`` 除外）至少一列；系統自帶的單例表
``mail_notification_settings`` 沿用 migration 建立的那一列。

不放二進位資料庫檔，也不使用 ORM 模型：模型之後會改，而這份資料
代表的是已發布的 v0.7.7 結構。寫入一律走 :class:`Seeder` 的反射。

涵蓋的情境（升級測試要證明這些在升級後都還在）：

- 多個專案：進行中、已結案、已封存；其中兩個已有名為「跨區／整棟」
  的位置（0.8.0 會為每個專案補內建同名位置，撞名者要改名）。
- 位置沒有停用欄位（0.8.0 才加）；「停用」情境以停用的檢查項目、
  公司與帳號代表。
- 計畫、各狀態任務、結果（含因標準變更而作廢的舊結果）、量測、
  改善複查、更正、照片（含刪除、作廢與多項連結）。
- 報告各狀態：草稿、產生中、待核發、已核發、被取代、已取消；
  報告系列編號含已釋放與手改過者；編號高水位（含分範圍）。
- 公司、帳號、角色、權限、專案成員、郵件、稽核紀錄、檢查表範本庫
  與範本建議、報告樣板與其版本。
"""

import hashlib
import uuid
from dataclasses import dataclass, field

from sqlalchemy import Engine

from tests.fixtures.upgrade.report_number_floor import required_high_water
from tests.fixtures.upgrade.seeder import Seeder, moment

# 夾具所代表的歷史版本（v0.7.7 的 alembic head）。
FIXTURE_REVISION = "d8f914a7c201"

# 0.8.0 會為每個專案補內建位置；這個名字已被專案手動建立者要改名。
WHOLE_ZONE_NAME = "跨區／整棟"

# 超過 64 字的系統名稱：之後若有欄位以 64 字為限，PostgreSQL 會報錯，
# SQLite 卻會靜默放行，必須有資料才測得到。
_LONG_SYSTEM_NAME = "DEMO-" + "示範系統名稱" * 12


@dataclass
class PopulatedManifest:
    """夾具寫了哪些值得核對的事實，供測試與之後的 migration 測試取用。"""

    project_keys: tuple[str, ...] = ()
    # 已有「跨區／整棟」位置的專案代稱。
    projects_with_whole_zone: tuple[str, ...] = ()
    # 專案代稱 -> [(文件編號, 是否已釋放)]。
    series_numbers: dict[str, list[tuple[str, bool]]] = field(
        default_factory=dict
    )
    # (專案代稱, scope_key) -> 夾具寫入的高水位。
    sequence_high_water: dict[tuple[str, str], int] = field(
        default_factory=dict
    )
    # 專案代稱 -> UUID。
    project_ids: dict[str, uuid.UUID] = field(default_factory=dict)
    # 完全沒有位置的專案代稱。
    zero_zone_projects: tuple[str, ...] = ()

    def required_high_water(self) -> dict[tuple[str, str], int]:
        """依規格演算法，升級後各（專案, 範圍）高水位的下限。"""
        return required_high_water(
            {
                project: [number for number, _ in rows]
                for project, rows in self.series_numbers.items()
            }
        )


def _sha(name: str) -> str:
    return hashlib.sha256(name.encode()).hexdigest()


def _hex_key(name: str) -> str:
    """32 字元的儲存鍵（CHAR(32)）。"""
    return hashlib.md5(name.encode()).hexdigest()  # noqa: S324


def seed_populated_v077(engine: Engine) -> PopulatedManifest:
    """在已升到 ``FIXTURE_REVISION`` 的資料庫寫入示範資料。

    整批在同一個交易提交，使 ``DEFERRABLE INITIALLY DEFERRED`` 的外鍵
    （帳號所屬公司、範本建議的目前版本）能在最後才檢查。
    """
    with engine.begin() as connection:
        seeder = Seeder(connection)
        return _Builder(seeder).build()


class _Builder:
    def __init__(self, seeder: Seeder) -> None:
        self.s = seeder
        self.manifest = PopulatedManifest()

    def build(self) -> PopulatedManifest:
        self._accounts()
        self._mail_and_sessions()
        self._permissions()
        self._projects()
        self._template_library()
        self._project_items()
        self._template_suggestions()
        self._planning()
        self._results_and_photos()
        self._report_templates()
        self._reports()
        self._audit()
        return self.manifest

    # ---------------------------------------------------------------- 帳號
    def _accounts(self) -> None:
        s = self.s
        admin = s.admin
        s.add(
            "users",
            "admin",
            created_by=admin,
            updated_by=admin,
            username="admin",
            is_system=True,
            is_admin=True,
        )
        companies = {
            "owner": "DEMO 示範業主公司",
            "contractor": "DEMO 示範承攬公司",
            "supervisor": "DEMO 示範監造公司",
        }
        for key, name in companies.items():
            s.add(
                "companies",
                key,
                name=name,
                report_name=name,
                report_name_en=f"DEMO {key.title()} Co.",
                address="DEMO 市示範路 1 號",
                phone="02-0000-0000",
                tax_id="00000001",
                vendor_code=f"DEMO-{key[:3].upper()}",
                erp_vendor_code=f"ERP-{key[:3].upper()}",
                remarks="示範資料",
                work_scope="示範工項",
                fax="02-0000-0001",
                email=f"{key}@example.test",
                website=f"https://{key}.example.test",
                logo_digest=_sha(f"logo-{key}"),
                logo_key=_hex_key(f"logo-{key}"),
            )
        # 已永久退場的公司：停用、有刪除時間，名稱與編號進保留簿。
        retired = s.add(
            "companies",
            "retired",
            name="DEMO 已停用公司",
            is_active=False,
            deleted_at=moment(3),
            vendor_code="DEMO-OLD",
        )
        s.add(
            "company_identifier_reservations",
            company_id=retired,
            name="DEMO 已停用公司",
            vendor_code="DEMO-OLD",
            retired_at=moment(3),
        )
        contractor = s.ref("companies", "contractor")
        s.add(
            "company_contacts",
            "primary",
            company_id=contractor,
            name="DEMO 聯絡人甲",
            title="經理",
            phone="0900-000-001",
            is_primary=True,
            position=0,
        )
        s.add(
            "company_contacts",
            "secondary",
            company_id=contractor,
            name="DEMO 聯絡人乙",
            phone="0900-000-002",
            email="contact-b@example.test",
            position=1,
        )

        def person(key, company, name, **extra):
            s.add(
                "users",
                key,
                username=key,
                email=f"{key}@example.test",
                name_zh=name,
                name_en=f"Demo {key}",
                company_id=s.ref("companies", company),
                employee_no=f"E-{key[:6]}",
                department="示範部",
                location="示範廠區",
                extension_1="1001",
                extension_2="1002",
                mobile="0900-000-000",
                line_id=f"demo-line-{key}",
                wechat_id=f"demo-wechat-{key}",
                responsibilities="示範職責說明",
                is_external_collaborator=False,
                **extra,
            )

        person("pm1", "contractor", "示範專案經理", can_manage_people=True)
        person(
            "eng1",
            "contractor",
            "示範工程師",
            email_verified_at=moment(1),
            pending_email="eng1-new@example.test",
        )
        # 由外部身分來源同步的帳號。
        person(
            "insp1",
            "supervisor",
            "示範查核人員",
            auth_source="external",
            external_source="demo-idp",
            external_id="demo-0001",
            external_synced_at=moment(2),
        )
        person("viewer1", "owner", "示範查閱人員")
        s.add(
            "users",
            "ext1",
            username="ext1",
            email="ext1@example.test",
            name_zh="示範外部協力",
            is_external_collaborator=True,
            account_expires_on=moment(60).date(),
        )
        person(
            "pending1",
            "contractor",
            "示範待邀請人員",
            account_activation="pending_invitation",
        )
        s.add(
            "users",
            "gone1",
            username="gone1",
            email="gone1@example.test",
            name_zh="示範已退場人員",
            is_active=False,
            deleted_at=moment(5),
            is_external_collaborator=False,
        )
        for key in ("pm1", "eng1", "insp1"):
            s.add(
                "user_passwords",
                key,
                user_id=s.ref("users", key),
                password_hash="demo-not-a-real-hash",
                must_change_password=key == "eng1",
            )

    def _mail_and_sessions(self) -> None:
        s = self.s
        pm = s.ref("users", "pm1")
        s.add(
            "auth_sessions",
            user_id=pm,
            token_hash=_sha("session-1"),
            expires_at=moment(1),
            last_seen_at=moment(0, 30),
        )
        s.add(
            "login_counters",
            user_id=pm,
            revision=1,
            failure_count=2,
            locked_until=moment(0, 15),
        )
        s.add("login_failures", user_id=pm, failed_at=moment(0, 5))
        s.add(
            "setup_codes",
            "open",
            code_hash="demo-code-hash",
            expires_at=moment(1),
            failed_attempts=0,
        )
        s.add(
            "setup_codes",
            "voided",
            code_hash="demo-code-hash-old",
            expires_at=moment(-1),
            voided_at=moment(-1, 5),
            failed_attempts=5,
            failure_window_started_at=moment(-1),
            locked_until=moment(-1, 15),
        )
        # 通知設定單例列由 migration 建立；補上最後修改者。
        s.update(
            "mail_notification_settings",
            {"singleton": True},
            updated_by=s.admin,
        )
        s.add(
            "mail_deliveries",
            user_id=pm,
            purpose="invitation",
            recipient="pm1@example.test",
            status="sent",
            attempts=1,
            next_attempt_at=moment(0, 1),
            generation="gen-demo-1",
        )
        s.add(
            "mail_deliveries",
            "failed",
            user_id=pm,
            purpose="reset_password",
            recipient="pm1@example.test",
            status="failed",
            attempts=3,
            next_attempt_at=moment(0, 30),
            lease_until=moment(0, 20),
            lease_owner=_hex_key("worker-1"),
            error_category="smtp_timeout",
            generation="gen-demo-1",
            throttle_key="demo-throttle-1",
            global_throttle_key="demo-global-1",
        )
        s.add(
            "mail_generation_fences",
            generation="gen-demo-1",
            fence_date=moment().date(),
        )
        s.add(
            "mail_rate_slots",
            slot_key="demo-slot-1",
            expires_at=moment(0, 10),
        )
        s.add(
            "mail_tokens",
            user_id=pm,
            purpose="verify_email",
            target_email="pm1@example.test",
            token_hash=_sha("mail-token-1"),
            expires_at=moment(1),
        )
        for key, state, extra in (
            (
                "insp1",
                "accepted",
                {"accepted_at": moment(1)},
            ),
            (
                "viewer1",
                "revoked",
                {"revoked_at": moment(1)},
            ),
        ):
            s.add(
                "user_invitations",
                key,
                user_id=s.ref("users", key),
                target_email=f"{key}@example.test",
                state=state,
                **extra,
            )
        s.add(
            "mail_tokens",
            "consumed",
            user_id=pm,
            purpose="reset_password",
            token_hash=_sha("mail-token-2"),
            expires_at=moment(1),
            consumed_at=moment(0, 20),
        )
        s.add(
            "mail_tokens",
            "revoked",
            user_id=pm,
            purpose="change_email",
            target_email="pm1-new@example.test",
            token_hash=_sha("mail-token-3"),
            expires_at=moment(1),
            revoked_at=moment(0, 25),
        )
        s.add(
            "user_invitations",
            user_id=s.ref("users", "pending1"),
            target_email="pending1@example.test",
            state="active",
        )
        s.add("user_mail_preferences", user_id=pm, overdue_email_enabled=False)

    def _permissions(self) -> None:
        s = self.s
        for key, assignable in (("manager", True), ("viewer", True)):
            s.add(
                "roles",
                key,
                name=f"DEMO 角色 {key}",
                is_assignable=assignable,
                is_external_allowed=key == "viewer",
            )
            s.add(
                "role_permissions",
                key,
                role_id=s.ref("roles", key),
                code="project.read" if key == "viewer" else "project.manage",
            )
        s.add(
            "creator_role_settings",
            role_id=s.ref("roles", "manager"),
        )
        s.add("permission_bundles", "bundle1", name="DEMO 權限組合")
        s.add(
            "permission_bundle_permissions",
            bundle_id=s.ref("permission_bundles", "bundle1"),
            permission_code="template.read",
        )
        pm = s.ref("users", "pm1")
        s.add(
            "user_module_delegations",
            user_id=pm,
            module="project",
        )
        for code, source in (
            ("project.manage", "manual"),
            ("template.read", "bundle"),
        ):
            s.add(
                "user_module_permissions",
                f"pm1-{code}",
                user_id=pm,
                permission_code=code,
                source=source,
            )

    # ---------------------------------------------------------------- 專案
    def _projects(self) -> None:
        s = self.s
        states = {
            "p1": ("ACTIVE", 0, None),
            "p2": ("ACTIVE", 0, None),
            "p3": ("CLOSED", 1, None),
            "p4": ("ARCHIVED", 2, moment(10)),
            # 沒有任何位置的專案：0.8.0 要為它補出內建位置。
            "p5": ("ACTIVE", 0, None),
        }
        for key, (state, revision, archived_at) in states.items():
            s.add(
                "projects",
                key,
                project_code=f"DEMO-{key.upper()}",
                name=f"DEMO 示範工程 {key.upper()}",
                client_name="DEMO 示範業主",
                site_location="DEMO 市示範路 1 號",
                planned_start_date=moment(-30).date(),
                planned_completion_date=moment(90).date(),
                company_role="contractor",
                lifecycle_state=state,
                lifecycle_revision=revision,
                archived_at=archived_at,
            )
            s.add(
                "project_company_sets",
                project_id=s.ref("projects", key),
                revision=1,
            )
            self.manifest.project_ids[key] = s.ref("projects", key)
        self.manifest.project_keys = tuple(states)
        for role_key, company in (
            ("owner", "owner"),
            ("contractor", "contractor"),
            ("supervisor", "supervisor"),
        ):
            s.add(
                "project_companies",
                f"p1-{role_key}",
                project_id=s.ref("projects", "p1"),
                role_key=role_key,
                company_id=s.ref("companies", company),
            )
        members = (
            ("pm1", "manager"),
            ("eng1", "engineer"),
            ("insp1", "inspector"),
            ("viewer1", "viewer"),
        )
        for user, role in members:
            s.add(
                "project_members",
                f"p1-{user}",
                project_id=s.ref("projects", "p1"),
                user_id=s.ref("users", user),
                role=role,
            )
        s.add(
            "project_member_roles",
            project_member_id=s.ref("project_members", "p1-pm1"),
            role_id=s.ref("roles", "manager"),
        )
        s.add(
            "project_members",
            "p2-pm1",
            project_id=s.ref("projects", "p2"),
            user_id=s.ref("users", "pm1"),
            role="manager",
        )
        zones = {
            "p1": [WHOLE_ZONE_NAME, "1F 機房", "2F 辦公室"],
            "p2": [WHOLE_ZONE_NAME, "B1 停車場"],
            "p3": ["3F 大廳"],
            "p4": ["舊廠區"],
        }
        for project, names in zones.items():
            for index, name in enumerate(names):
                s.add(
                    "project_zones",
                    f"{project}-z{index}",
                    project_id=s.ref("projects", project),
                    name=name,
                    name_key=name.casefold(),
                )
        self.manifest.projects_with_whole_zone = ("p1", "p2")
        self.manifest.zero_zone_projects = ("p5",)

    # ------------------------------------------------------------ 範本庫
    def _template_library(self) -> None:
        s = self.s
        for cat in ("機電", "土木"):
            s.add("template_categories", cat, name=f"DEMO {cat}")
        for cat, system in (("機電", "空調"), ("土木", "結構")):
            s.add(
                "template_systems",
                system,
                category_id=s.ref("template_categories", cat),
                name=f"DEMO {system}",
            )
        s.add(
            "template_systems",
            "長名稱",
            category_id=s.ref("template_categories", "機電"),
            name=_LONG_SYSTEM_NAME,
        )
        for index, system in enumerate(("空調", "結構")):
            s.add(
                "template_items",
                f"item{index}",
                system_id=s.ref("template_systems", system),
                sequence=1,
                title=f"DEMO 範本項目 {index}",
                instruction="示範說明",
            )
        item = s.ref("template_items", "item0")
        for seq in (1, 2):
            s.add(
                "template_inspection_points",
                f"pt{seq}",
                template_item_id=item,
                sequence=seq,
                title=f"DEMO 檢查點 {seq}",
                instruction="示範說明",
            )
        pt1 = s.ref("template_inspection_points", "pt1")
        pt2 = s.ref("template_inspection_points", "pt2")
        s.add("template_text_standards", inspection_point_id=pt1, text="合格")
        s.add(
            "template_measurement_fields",
            "num",
            inspection_point_id=pt2,
            name="厚度",
            field_type="number",
            unit="mm",
            sort_order=1,
        )
        s.add(
            "template_numeric_standards",
            inspection_point_id=pt2,
            value="10",
            condition="range",
            range_form="tolerance",
            tolerance="0.5",
            unit="mm",
            measurement_field_id=s.ref("template_measurement_fields", "num"),
            measurement_field_type="number",
            measurement_field_unit="mm",
        )
        s.add(
            "template_inspection_points",
            "pt3",
            template_item_id=item,
            sequence=3,
            title="DEMO 檢查點 3",
            instruction="示範說明",
        )
        s.add(
            "template_measurement_fields",
            "num2",
            inspection_point_id=s.ref("template_inspection_points", "pt3"),
            name="寬度",
            field_type="number",
            unit="mm",
            sort_order=1,
        )
        s.add(
            "template_numeric_standards",
            "interval",
            inspection_point_id=s.ref("template_inspection_points", "pt3"),
            condition="range",
            range_form="interval",
            lower_bound="5",
            upper_bound="15",
            unit="mm",
            measurement_field_id=s.ref("template_measurement_fields", "num2"),
            measurement_field_type="number",
            measurement_field_unit="mm",
        )
        s.add(
            "template_evidence_requirements",
            inspection_point_id=pt2,
            required=True,
            min_count=1,
        )

    def _project_items(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")
        for key, active in (
            ("item1", True),
            ("item2", False),
            ("item3", True),
        ):
            s.add(
                "project_inspection_items",
                key,
                project_id=p1,
                sequence=int(key[-1]),
                title=f"DEMO 專案項目 {key}",
                instruction="示範說明",
                source_template_name="DEMO 範本項目 0",
                applied_at=moment(),
                source_category_name="DEMO 機電",
                source_system_name=(
                    _LONG_SYSTEM_NAME if key == "item3" else "DEMO 空調"
                ),
                is_active=active,
            )
        s.add(
            "project_inspection_items",
            "p2-item",
            project_id=s.ref("projects", "p2"),
            sequence=1,
            title="DEMO 專案 P2 項目",
            instruction="示範說明",
        )
        item1 = s.ref("project_inspection_items", "item1")
        item3 = s.ref("project_inspection_items", "item3")
        points = {
            "pt1": item1,
            "pt2": item1,
            "pt3": item1,
            "pt4": item3,
            "pt5": item1,
        }
        for key, item in points.items():
            s.add(
                "project_inspection_points",
                key,
                project_inspection_item_id=item,
                sequence=int(key[-1]) if item == item1 else 1,
                title=f"DEMO 專案檢查點 {key}",
                instruction="示範說明",
            )

        def point(key):
            return s.ref("project_inspection_points", key)

        for key in ("pt1", "pt4"):
            s.add(
                "project_text_standards",
                key,
                inspection_point_id=point(key),
                project_inspection_item_id=points[key],
                text="合格",
            )
        fields = (
            ("f_text", "pt1", "目視結果", "text", None),
            ("f_num", "pt2", "厚度", "number", "mm"),
            ("f_text3", "pt3", "備註", "text", None),
        )
        for order, (key, pt, name, kind, unit) in enumerate(fields):
            s.add(
                "project_measurement_fields",
                key,
                inspection_point_id=point(pt),
                project_inspection_item_id=item1,
                name=name,
                field_type=kind,
                unit=unit,
                sort_order=order,
            )
        s.add(
            "project_numeric_standards",
            inspection_point_id=point("pt2"),
            project_inspection_item_id=item1,
            value="10",
            condition="range",
            range_form="tolerance",
            tolerance="0.5",
            unit="mm",
            measurement_field_id=s.ref("project_measurement_fields", "f_num"),
            measurement_field_type="number",
            measurement_field_unit="mm",
        )
        s.add(
            "project_measurement_fields",
            "f_range",
            inspection_point_id=point("pt5"),
            project_inspection_item_id=item1,
            name="寬度",
            field_type="number",
            unit="mm",
            sort_order=3,
        )
        s.add(
            "project_numeric_standards",
            "interval",
            inspection_point_id=point("pt5"),
            project_inspection_item_id=item1,
            condition="range",
            range_form="interval",
            lower_bound="5",
            upper_bound="15",
            unit="mm",
            measurement_field_id=s.ref(
                "project_measurement_fields", "f_range"
            ),
            measurement_field_type="number",
            measurement_field_unit="mm",
        )
        for key in ("pt2", "pt3"):
            s.add(
                "project_evidence_requirements",
                key,
                inspection_point_id=point(key),
                project_inspection_item_id=item1,
                required=True,
                min_count=1,
            )
        s.add(
            "project_inspection_item_changes",
            project_inspection_item_id=item1,
            before_revision=1,
            after_revision=2,
            reinspection_required=True,
            before_data={"title": "舊標題"},
            after_data={"title": "DEMO 專案項目 item1"},
        )

    def _template_suggestions(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")
        item1 = s.ref("project_inspection_items", "item1")
        item3 = s.ref("project_inspection_items", "item3")
        content = {"title": "DEMO 建議", "points": []}

        def suggestion(key, source_item, status, **extra):
            sid = s.ref("template_suggestions", key)
            rid = s.ref("template_suggestion_revisions", key)
            s.add(
                "template_suggestions",
                key,
                proposer_id=s.ref("users", "eng1"),
                source_project_id=p1,
                source_item_id=source_item,
                source_project_original_id=p1,
                source_item_original_id=source_item,
                source_project_name="DEMO 示範工程 P1",
                source_item_title=f"DEMO 專案項目 {key}",
                status=status,
                current_revision_id=rid,
                first_submitted_at=moment(2),
                **extra,
            )
            s.add(
                "template_suggestion_revisions",
                key,
                suggestion_id=sid,
                revision_no=1,
                content=content,
                content_sha256=_sha(f"rev-{key}"),
            )
            return sid, rid

        for key in ("returned", "approved"):
            s.add(
                "audit_logs",
                f"{key}-submit",
                created_by=s.ref("users", "eng1"),
                event_type="template_suggestion.submitted",
                entity_type="template_suggestion",
                entity_id=s.ref("template_suggestions", key),
                actor_snapshot='{"name": "DEMO"}',
                project_id=p1,
                created_at=moment(2),
            )
            s.add(
                "audit_logs",
                f"{key}-review",
                created_by=s.ref("users", "pm1"),
                event_type="template_suggestion.reviewed",
                entity_type="template_suggestion",
                entity_id=s.ref("template_suggestions", key),
                actor_snapshot='{"name": "DEMO"}',
                created_at=moment(3),
            )
        approved_item = s.ref("template_items", "item1")
        sid, rid = suggestion("returned", item1, "RETURNED")
        sid2, rid2 = suggestion(
            "approved",
            item3,
            "APPROVED",
            approved_template_id=approved_item,
        )
        s.add(
            "template_suggestion_reviews",
            "returned",
            suggestion_id=sid,
            revision_id=rid,
            decision="RETURNED",
            reason="請補充說明",
        )
        s.add(
            "template_suggestion_reviews",
            "approved",
            suggestion_id=sid2,
            revision_id=rid2,
            decision="APPROVED",
            approved_template_id=approved_item,
            approved_template_title="DEMO 範本項目 1",
            target_category_id=s.ref("template_categories", "土木"),
            target_category_name="DEMO 土木",
            target_system_id=s.ref("template_systems", "結構"),
            target_system_name="DEMO 結構",
        )
        for key, sug, rev in (
            ("returned", sid, rid),
            ("approved", sid2, rid2),
        ):
            s.add(
                "template_suggestion_transitions",
                f"{key}-1",
                suggestion_id=sug,
                revision_id=rev,
                from_status=None,
                to_status="PENDING",
                audit_log_id=s.ref("audit_logs", f"{key}-submit"),
            )
            s.add(
                "template_suggestion_transitions",
                f"{key}-2",
                suggestion_id=sug,
                revision_id=rev,
                from_status="PENDING",
                to_status=key.upper(),
                review_id=s.ref("template_suggestion_reviews", key),
                audit_log_id=s.ref("audit_logs", f"{key}-review"),
            )
        # 被退回的建議修改後重新送審：第 2 版以第 1 版為基礎，狀態回到
        # PENDING。
        s.add(
            "audit_logs",
            "returned-resubmit",
            created_by=s.ref("users", "eng1"),
            event_type="template_suggestion.resubmitted",
            entity_type="template_suggestion",
            entity_id=sid,
            actor_snapshot='{"name": "DEMO"}',
            project_id=p1,
            created_at=moment(4),
        )
        s.add(
            "template_suggestion_revisions",
            "returned-2",
            suggestion_id=sid,
            revision_no=2,
            based_on_revision_id=rid,
            content={"title": "DEMO 建議（修訂）", "points": []},
            content_sha256=_sha("rev-returned-2"),
        )
        rid_new = s.ref("template_suggestion_revisions", "returned-2")
        s.update(
            "template_suggestions",
            {"id": sid},
            current_revision_id=rid_new,
            status="PENDING",
        )
        s.add(
            "template_suggestion_transitions",
            "returned-3",
            suggestion_id=sid,
            revision_id=rid_new,
            from_status="RETURNED",
            to_status="PENDING",
            audit_log_id=s.ref("audit_logs", "returned-resubmit"),
        )

    # ---------------------------------------------------------------- 計畫
    def _planning(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")
        p2 = s.ref("projects", "p2")
        plans = (
            ("plan_a", p1, "IN_PROGRESS", False),
            ("plan_b", p1, "COMPLETED", False),
            ("plan_c", p1, "DRAFT", True),
            ("plan_d", p2, "CANCELLED", False),
        )
        for key, project, status, archived in plans:
            s.add(
                "inspection_plans",
                key,
                project_id=project,
                name=f"DEMO 計畫 {key}",
                status=status,
                is_archived=archived,
                planned_completion_date=moment(30).date(),
            )

        def task(key, plan, project, status, zone, **extra):
            s.add(
                "inspection_tasks",
                key,
                plan_id=s.ref("inspection_plans", plan),
                project_id=project,
                zone_id=s.ref("project_zones", zone) if zone else None,
                location_text="示範位置",
                status=status,
                name=f"DEMO 任務 {key}",
                **extra,
            )

        eng = s.ref("users", "eng1")
        who = {"name": "示範工程師", "user_id": eng.hex}
        task("t_draft", "plan_a", p1, "DRAFT", "p1-z0")
        task(
            "t_pending",
            "plan_a",
            p1,
            "PENDING",
            "p1-z1",
            assignee_id=eng,
            dispatched_at=moment(1),
        )
        task(
            "t_inprog",
            "plan_a",
            p1,
            "IN_PROGRESS",
            "p1-z1",
            assignee_id=eng,
            dispatched_at=moment(1),
            started_by=eng,
            started_at=moment(2),
            started_by_snapshot=who,
        )
        task(
            "t_done",
            "plan_b",
            p1,
            "COMPLETED",
            "p1-z2",
            assignee_id=eng,
            dispatched_at=moment(1),
            started_by=eng,
            started_at=moment(2),
            started_by_snapshot=who,
            completed_by=eng,
            completed_at=moment(3),
            completed_by_snapshot=who,
            proxy_entry=True,
            actual_inspector="DEMO 外部檢驗員",
            actual_inspector_identity_type="EXTERNAL",
        )
        task(
            "t_cancel",
            "plan_a",
            p1,
            "CANCELLED",
            None,
            cancelled_from_status="PENDING",
            cancellation_reason="示範取消原因",
        )
        task(
            "t_p2",
            "plan_d",
            p2,
            "CANCELLED",
            "p2-z1",
            cancelled_from_status="IN_PROGRESS",
            cancellation_reason="示範取消原因",
        )

    # ---------------------------------------------------- 結果、量測、照片
    def _snapshot(self, key, revision, current, points):
        """寫一份任務項目的需求快照與其檢查點；回傳快照 id。"""
        s = self.s
        item = s.ref("task_inspection_items", key)
        s.add(
            "task_requirement_snapshots",
            f"{key}-r{revision}",
            task_inspection_item_id=item,
            revision=revision,
            source_standard_revision=revision,
            title="DEMO 專案項目",
            instruction="示範說明",
            source_template_name="DEMO 範本項目 0",
            is_current=current,
            superseded_reason=None if current else "STANDARD_CHANGED",
            superseded_at=None if current else moment(3),
        )
        snapshot = s.ref("task_requirement_snapshots", f"{key}-r{revision}")
        for sequence, point in enumerate(points, start=1):
            s.add(
                "task_snapshot_points",
                f"{key}-r{revision}-{point}",
                snapshot_id=snapshot,
                source_point_id=s.ref("project_inspection_points", point),
                sequence=sequence,
                title=f"DEMO 專案檢查點 {point}",
                instruction="示範說明",
            )
        return snapshot

    def _task_item(self, key, task, project, item):
        self.s.add(
            "task_inspection_items",
            key,
            task_id=self.s.ref("inspection_tasks", task),
            project_id=self.s.ref("projects", project),
            project_inspection_item_id=self.s.ref(
                "project_inspection_items", item
            ),
            item_status="COMPLETED" if task == "t_done" else "PENDING",
            needs_reinspection=task == "t_done",
        )

    def _results_and_photos(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")
        # t_pending / t_inprog 各一個項目；t_done 兩個項目（其中一個有
        # 新舊兩版快照）。
        self._task_item("ti_pending", "t_pending", "p1", "item3")
        self._task_item("ti_inprog", "t_inprog", "p1", "item3")
        self._task_item("ti_done1", "t_done", "p1", "item1")
        self._task_item("ti_done2", "t_done", "p1", "item3")
        self._snapshot("ti_inprog", 1, True, ["pt4"])
        self._snapshot("ti_done2", 1, True, ["pt4"])
        # 舊版快照只含 pt2；新版含 pt1～pt3（標準變更後重新快照）。
        self._snapshot("ti_done1", 1, False, ["pt2"])
        self._snapshot("ti_done1", 2, True, ["pt1", "pt2", "pt3"])

        def spt(point, revision=2):
            return s.ref(
                "task_snapshot_points", f"ti_done1-r{revision}-{point}"
            )

        s.add(
            "task_snapshot_text_standards",
            point_id=spt("pt1"),
            text="合格",
        )
        fields = (
            ("pt1", "f_text", "目視結果", "text", None),
            ("pt2", "f_num", "厚度", "number", "mm"),
            ("pt3", "f_text3", "備註", "text", None),
        )
        for order, (pt, field_key, name, kind, unit) in enumerate(fields):
            s.add(
                "task_snapshot_measurement_fields",
                f"ti_done1-{field_key}",
                point_id=spt(pt),
                source_field_id=s.ref("project_measurement_fields", field_key),
                name=name,
                field_type=kind,
                unit=unit,
                sort_order=order,
            )
        s.add(
            "task_snapshot_numeric_standards",
            point_id=spt("pt2"),
            value="10",
            condition=">=",
            unit="mm",
            source_measurement_field_id=s.ref(
                "project_measurement_fields", "f_num"
            ),
            measurement_field_type="number",
            measurement_field_unit="mm",
        )
        for pt in ("pt2", "pt3"):
            s.add(
                "task_snapshot_evidence_requirements",
                pt,
                point_id=spt(pt),
                evidence_type="photo",
                required=True,
                min_count=1,
            )

        task = s.ref("inspection_tasks", "t_done")
        item = s.ref("task_inspection_items", "ti_done1")
        who = {"name": "示範工程師"}

        def result(key, point, outcome, revision=2, **extra):
            s.add(
                "inspection_results",
                key,
                project_id=p1,
                task_id=task,
                task_inspection_item_id=item,
                source_point_id=s.ref("project_inspection_points", point),
                snapshot_revision=revision,
                outcome=outcome,
                recorded_by_snapshot=who,
                **extra,
            )

        result("r_pass", "pt1", "PASS")
        result(
            "r_fail",
            "pt2",
            "FAIL",
            severity="MODERATE",
            comment="示範缺失說明",
        )
        result("r_na", "pt3", "NA", na_reason="本區無此項目")
        # 標準變更前的舊結果：作廢但保留，仍指向舊快照。
        result(
            "r_old",
            "pt2",
            "PASS",
            revision=1,
            voided_at=moment(3),
            void_reason="STANDARD_CHANGED",
        )
        s.add(
            "result_measurements",
            "m_num",
            result_id=s.ref("inspection_results", "r_fail"),
            source_field_id=s.ref("project_measurement_fields", "f_num"),
            value="8.5",
            unit="mm",
        )
        s.add(
            "result_measurements",
            "m_text",
            result_id=s.ref("inspection_results", "r_pass"),
            source_field_id=s.ref("project_measurement_fields", "f_text"),
            value="合格",
        )
        s.add(
            "result_follow_ups",
            "fu1",
            project_id=p1,
            task_id=task,
            result_id=s.ref("inspection_results", "r_fail"),
            outcome="IMPROVED",
            note="示範改善說明",
            created_by_snapshot=who,
        )
        s.add(
            "task_corrections",
            "c_result",
            project_id=p1,
            task_id=task,
            target_type="RESULT",
            target_id=s.ref("inspection_results", "r_fail"),
            before={"comment": "舊"},
            after={"comment": "示範缺失說明"},
            reason="示範更正原因",
            corrected_by_snapshot=who,
            is_original_inspector=True,
        )
        s.add(
            "task_corrections",
            "c_caption",
            project_id=p1,
            task_id=task,
            target_type="PHOTO_CAPTION",
            target_id=s.ref("evidence", "ev1"),
            before={"caption": None},
            after={"caption": "示範說明"},
            corrected_by_snapshot=who,
            is_original_inspector=False,
            upload_key=_hex_key("corr-up"),
            request_fingerprint=_sha("corr-fp"),
            response={"ok": True},
        )

        def evidence(key, **extra):
            s.add(
                "evidence",
                key,
                project_id=p1,
                task_id=task,
                task_inspection_item_id=item,
                snapshot_revision=2,
                upload_key=_hex_key(f"up-{key}"),
                request_fingerprint=_sha(f"fp-{key}"),
                is_overview=False,
                uploader_snapshot=who,
                label_source={"kind": "auto"},
                label_layer={"frame": True},
                **{"capture_source": "camera", **extra},
            )

        evidence("ev1", caption="示範照片")
        evidence(
            "ev2",
            result_id=s.ref("inspection_results", "r_fail"),
            follow_up_id=s.ref("result_follow_ups", "fu1"),
            capture_source="library",
        )
        evidence(
            "ev3",
            deleted_at=moment(4),
            deleted_by=s.ref("users", "eng1"),
        )
        evidence(
            "ev4",
            voided_at=moment(3),
            void_reason="STANDARD_CHANGED",
        )
        for key in ("ev1", "ev2", "ev3", "ev4"):
            for kind in ("FIELD", "OFFICE"):
                extra = {}
                if kind == "OFFICE":
                    extra = dict(
                        edit_params={"rotate": 90},
                        edited_by=s.ref("users", "pm1"),
                        edited_at=moment(4),
                        label_rule={"text": "示範"},
                    )
                s.add(
                    "evidence_variants",
                    f"{key}-{kind}",
                    evidence_id=s.ref("evidence", key),
                    variant_type=kind,
                    storage_key=_hex_key(f"var-{key}-{kind}"),
                    content_type="image/jpeg",
                    byte_size=1024,
                    sha256=_sha(f"var-{key}-{kind}"),
                    width=640,
                    height=480,
                    **extra,
                )
        # 一張照片連到多個檢查點。
        for pt in ("pt2", "pt3"):
            s.add(
                "evidence_point_links",
                f"ev1-{pt}",
                evidence_id=s.ref("evidence", "ev1"),
                source_point_id=s.ref("project_inspection_points", pt),
            )

    # ---------------------------------------------------------- 報告樣板
    def _report_templates(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")

        def template(key, project, builtin):
            s.add(
                "report_templates",
                key,
                project_id=project,
                name=f"DEMO 樣板 {key}",
                description="示範樣板說明",
                is_builtin=builtin,
                version_chosen_at=moment(1),
            )

        template("global", None, True)
        template("project", p1, False)
        versions = (
            ("global-v1", "global", 1, True, None),
            ("global-v2", "global", 2, False, moment(6)),
            ("project-v1", "project", 1, False, None),
        )
        for key, tpl, number, system, removed in versions:
            s.add(
                "report_template_versions",
                key,
                template_id=s.ref("report_templates", tpl),
                version=number,
                docx_storage_key=f"demo/templates/{key}.docx",
                mapping_json={"fields": []},
                is_system=system,
                change_note="示範修訂說明",
                removed_at=removed,
                content_sha256=_sha(key),
                upload_request_id=_hex_key(f"upload-{key}")
                if key == "project-v1"
                else None,
            )
        for tpl, version in (
            ("global", "global-v1"),
            ("project", "project-v1"),
        ):
            s.update(
                "report_templates",
                {"id": s.ref("report_templates", tpl)},
                active_version_id=s.ref("report_template_versions", version),
            )
        s.add(
            "report_template_leases",
            version_id=s.ref("report_template_versions", "global-v1"),
            expires_at=moment(0, 30),
        )

    # ------------------------------------------------------------- 報告
    def _report(self, key, project, series, revision, number, **extra):
        s = self.s
        s.add(
            "reports",
            key,
            series_id=s.ref("report_series", series),
            project_id=s.ref("projects", project),
            revision=revision,
            template_version_id=s.ref("report_template_versions", "global-v1"),
            text_overrides_json={"title": f"DEMO 報告 {number}"},
            **extra,
        )

    def _snapshot_for(self, report, form_revision=1):
        s = self.s
        s.add(
            "report_snapshots",
            f"{report}-{form_revision}",
            report_id=s.ref("reports", report),
            form_revision=form_revision,
            source_revision_hash=_sha(f"src-{report}"),
            data_snapshot_json={"report": report},
            snapshot_sha256=_sha(f"snap-{report}-{form_revision}"),
        )
        return s.ref("report_snapshots", f"{report}-{form_revision}")

    def _issue(self, report, status, issued_at, snapshot):
        """把草稿一次更新成已核發／被取代（CHECK 要求欄位成組出現）。"""
        s = self.s
        s.update(
            "reports",
            {"id": s.ref("reports", report)},
            status=status,
            snapshot_id=snapshot,
            issued_by=s.ref("users", "pm1"),
            issued_by_name="示範專案經理",
            issued_at=issued_at,
            issued_docx_storage_key=f"demo/issued/{report}.docx",
            issued_pdf_storage_key=f"demo/issued/{report}.pdf",
            issued_docx_sha256=_sha(f"{report}.docx"),
            issued_pdf_sha256=_sha(f"{report}.pdf"),
            issued_docx_byte_size=2048,
            issued_pdf_byte_size=4096,
            preview_stale=False,
        )

    def _reports(self) -> None:
        s = self.s
        # 編號情境（RPT-R43、RPT-AC52）：
        # - p1 用預設配號（空代碼、類型 RPT）：手改成 -050 的已釋放系列，
        #   高水位列只到 20，必須被推高；
        # - p1 的 DEMO-2F-HV-RPT-050 沒有對應高水位列，必須新增；
        # - 舊格式 RPT-000007 要推高舊相容的空範圍；
        # - p2 在同一個範圍（空代碼、RPT）有自己較低的編號，不得互相影響。
        numbers = {
            "p1": [
                ("s1", "DEMO-1F-ME-MC-001", False),
                ("s2", "MANUAL-DEMO-0042", False),
                ("s3", "DEMO-1F-ME-MC-003", False),
                ("s4", "DEMO-1F-ME-MC-004", False),
                ("s5", "DEMO-1F-ME-MC-005", True),
                ("s7", "DEMO-RPT-050", True),
                ("s8", "DEMO-2F-HV-RPT-050", False),
                ("s9", "RPT-000007", False),
            ],
            "p2": [("s6", "DEMO-RPT-012", False)],
        }
        for project, rows in numbers.items():
            self.manifest.series_numbers[project] = [
                (number, released) for _, number, released in rows
            ]
            for key, number, released in rows:
                s.add(
                    "report_series",
                    key,
                    project_id=s.ref("projects", project),
                    document_number=number,
                    released_at=moment(7) if released else None,
                )
        # s1：第 1 版被第 2 版取代；第 2 版為目前核發版。
        self._report("r1_1", "p1", "s1", 1, "001", form_revision=1)
        snap = self._snapshot_for("r1_1")
        self._issue("r1_1", "ISSUED", moment(4), snap)
        self._report(
            "r1_2",
            "p1",
            "s1",
            2,
            "001",
            supersedes_report_id=s.ref("reports", "r1_1"),
            revision_note="示範修訂說明",
            replaced_template_version=1,
        )
        snap2 = self._snapshot_for("r1_2")
        s.update(
            "reports",
            {"id": s.ref("reports", "r1_1")},
            status="SUPERSEDED",
        )
        self._issue("r1_2", "ISSUED", moment(5), snap2)
        # s2：手改編號的草稿（名稱有覆寫）。
        self._report(
            "r2",
            "p1",
            "s2",
            1,
            "042",
            name_override="DEMO 手改名稱",
            name_default_ack="DEMO 預設名稱",
            preview_docx_storage_key="demo/preview/r2.docx",
            preview_pdf_storage_key="demo/preview/r2.pdf",
            preview_docx_sha256=_sha("r2.docx"),
            preview_pdf_sha256=_sha("r2.pdf"),
            preview_docx_byte_size=1024,
            preview_pdf_byte_size=2048,
        )
        # s3：待核發（已有快照與成功的產生紀錄）。
        self._report("r3", "p1", "s3", 1, "003")
        snap3 = self._snapshot_for("r3")
        s.update(
            "reports",
            {"id": s.ref("reports", "r3")},
            status="PENDING_ISSUE",
            snapshot_id=snap3,
        )
        s.add(
            "report_generation_attempts",
            "a3",
            report_id=s.ref("reports", "r3"),
            idempotency_key="demo-attempt-3",
            snapshot_id=snap3,
            status="SUCCEEDED",
            origin_status="DRAFT",
            started_at=moment(5),
            finished_at=moment(5, 1),
            lease_expires_at=moment(5, 5),
            worker_heartbeat_at=moment(5, 1),
        )
        # s4：產生中（有執行中的紀錄）。
        self._report("r4", "p1", "s4", 1, "004")
        s.update(
            "reports",
            {"id": s.ref("reports", "r4")},
            status="GENERATING",
        )
        s.add(
            "report_generation_attempts",
            "a4",
            report_id=s.ref("reports", "r4"),
            idempotency_key="demo-attempt-4",
            status="RUNNING",
            origin_status="DRAFT",
            started_at=moment(6),
            lease_expires_at=moment(6, 5),
            worker_heartbeat_at=moment(6, 1),
        )
        s.add(
            "report_generation_attempts",
            "a4-failed",
            report_id=s.ref("reports", "r4"),
            idempotency_key="demo-attempt-4-failed",
            status="FAILED",
            origin_status="DRAFT",
            started_at=moment(5),
            finished_at=moment(5, 2),
            error_code="render_failed",
            lease_expires_at=moment(5, 5),
            worker_heartbeat_at=moment(5, 1),
        )
        # s5：已取消，編號已釋放（released_at）。
        self._report("r5", "p1", "s5", 1, "005")
        s.update(
            "reports",
            {"id": s.ref("reports", "r5")},
            status="CANCELLED",
        )
        # s7：手改成 050 後已取消並釋放編號；s8、s9 為草稿。
        self._report("r7", "p1", "s7", 1, "050")
        s.update(
            "reports",
            {"id": s.ref("reports", "r7")},
            status="CANCELLED",
        )
        self._report("r8", "p1", "s8", 1, "050")
        self._report("r9", "p1", "s9", 1, "000007")
        # p2 另有一份已核發報告，證明多專案。
        self._report("r6", "p2", "s6", 1, "RPT-012")
        snap6 = self._snapshot_for("r6")
        self._issue("r6", "ISSUED", moment(6), snap6)

        # 編號高水位（scope_key 與程式一致：casefold 後的 [系統, 類型]）。
        # 刻意讓部分列低於已出現的編號、部分範圍沒有列，0.8.0 要把它們
        # 補到至少 ``required_high_water``。
        for project, scope, last in (
            ("p1", "", 3),
            ("p1", '["","rpt"]', 20),
            ("p1", '["me","mc"]', 5),
            ("p2", "", 1),
            ("p2", '["","rpt"]', 3),
        ):
            s.add(
                "report_sequences",
                f"{project}-{scope or 'legacy'}",
                project_id=s.ref("projects", project),
                scope_key=scope,
                last_sequence=last,
            )
            self.manifest.sequence_high_water[(project, scope)] = last

        r12 = s.ref("reports", "r1_2")
        for index, (kind, order) in enumerate((("RESULT", 0), ("PHOTO", 1))):
            s.add(
                "report_selections",
                f"sel{index}",
                report_id=r12,
                source_record_id=s.ref(
                    "inspection_results" if kind == "RESULT" else "evidence",
                    "r_fail" if kind == "RESULT" else "ev1",
                ),
                selection_type=kind,
                selected=True,
                display_order=order,
            )
        s.add(
            "report_company_role_mappings",
            report_id=r12,
            role_key="contractor",
            company_id=s.ref("companies", "contractor"),
            field_overrides_json={"phone": "02-0000-0000"},
            source_revision="1",
        )
        s.add(
            "report_photo_blobs",
            "blob1",
            project_id=s.ref("projects", "p1"),
            sha256=_sha("blob1"),
            storage_key=_hex_key("blob1"),
            byte_size=1024,
        )
        s.add(
            "report_photo_references",
            report_id=r12,
            evidence_id=s.ref("evidence", "ev1"),
            source_sha256=_sha("blob1"),
            blob_id=s.ref("report_photo_blobs", "blob1"),
            issued=True,
        )

    # ---------------------------------------------------------------- 稽核
    def _audit(self) -> None:
        s = self.s
        p1 = s.ref("projects", "p1")
        events = (
            ("project.created", "project", p1),
            (
                "project_zone.renamed",
                "project_zone",
                s.ref("project_zones", "p1-z1"),
            ),
            ("report.issued", "report", s.ref("reports", "r1_2")),
            ("user.created", "user", s.ref("users", "pm1")),
            # 查驗域事件：0.8.0 重置任務與報告資料，但稽核紀錄必須原封
            # 保留（含指向已不存在對象的紀錄）。
            (
                "inspection_plan.created",
                "inspection_plan",
                s.ref("inspection_plans", "plan_a"),
            ),
            (
                "inspection_task.completed",
                "inspection_task",
                s.ref("inspection_tasks", "t_done"),
            ),
            (
                "inspection_result.recorded",
                "inspection_result",
                s.ref("inspection_results", "r_fail"),
            ),
            ("evidence.uploaded", "evidence", s.ref("evidence", "ev1")),
            ("evidence.deleted", "evidence", s.ref("evidence", "ev3")),
            (
                "inspection_task.cancelled",
                "inspection_task",
                s.ref("inspection_tasks", "t_gone"),
            ),
        )
        for index, (event_type, entity_type, entity_id) in enumerate(events):
            s.add(
                "audit_logs",
                f"event{index}",
                created_by=s.ref("users", "pm1"),
                created_at=moment(index),
                event_type=event_type,
                entity_type=entity_type,
                entity_id=entity_id,
                before=None if index == 0 else {"name": "舊"},
                after={"name": "新"},
                project_id=p1,
                actor_snapshot='{"name": "示範專案經理"}',
            )
