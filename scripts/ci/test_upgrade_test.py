"""升級判定器的故障注入：資料遺失與失敗證據不可被誤判成通過。"""

import contextlib
import copy
import io
import json
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from upgrade_test import (
    GATED_REVISION,
    STARTUP_ROW_TABLE,
    Runner,
    compare,
    declarations,
    integrity_errors,
    main,
    needs_gate,
    previous_tag,
    require_baseline,
)


class UpgradeTests(unittest.TestCase):
    """用合成報告驗證升級的資料與宣告邊界。"""

    def setUp(self):
        """每案複製完整成功基準，故障只變動一個條件。"""
        self.before = {
            "tables": {
                "users": 3,
                "inspection_tasks": 4,
                "project_zones": 2,
                "audit_logs": 8,
            },
            "integrity_check": {"ok": True},
            "foreign_key_check": {"ok": True},
            "summary": {"errors": 0},
        }
        self.after = copy.deepcopy(self.before)
        self.after["tables"].update(project_zones=4, audit_logs=9)
        self.old = {
            "tables": list(self.before["tables"]),
            "numbers": [{"project_id": "a", "document_number": "DEMO-00004"}],
            "projects": ["a", "b"],
            "collisions": 1,
            "whole": [],
            "sequences": [
                {"project_id": "a", "scope_key": "", "last_sequence": 4}
            ],
        }
        self.new = copy.deepcopy(self.old)
        self.new["whole"] = ["a", "b"]
        self.allowed = {
            "changes": {"project_zones": "WHOLE", "audit_logs": "改名"},
            "reset_tables": [],
            "gate_tables": ["inspection_tasks"],
            "row_deltas": {
                "project_zones": ["projects"],
                "audit_logs": ["collisions"],
            },
        }

    def problems(self):
        """集中傳入基準，讓每個故障的差異易於審閱。"""
        return compare(
            self.before, self.after, self.allowed, self.old, self.new
        )

    def test_running_image_identity_checks_commit_and_image_id(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            config = runner.temp / "new.json"
            config.write_text("{}")
            revision = "a" * 40
            runner.expected_images[config] = "doc7:candidate"
            runner.expected_revisions[config] = revision
            replies = [
                subprocess.CompletedProcess([], 0, "sha256:image-id\n", ""),
                subprocess.CompletedProcess(
                    [], 0, "sha256:image-id|doc7:candidate", ""
                ),
                subprocess.CompletedProcess([], 0, "[]\n", ""),
            ]
            with (
                patch.object(
                    runner,
                    "compose",
                    return_value=subprocess.CompletedProcess(
                        [], 0, "container-id\n", ""
                    ),
                ),
                patch.object(runner, "run", side_effect=replies),
            ):
                runner.verify_running_image(config)
            identity = json.loads(
                (runner.output / "new-runtime-image.json").read_text()
            )
            self.assertEqual(identity["expected_source_commit"], revision)
            self.assertEqual(
                identity["container_image_id"], "sha256:image-id"
            )
            with contextlib.redirect_stdout(io.StringIO()):
                runner.finish("PASS")

    def test_running_image_identity_rejects_other_image_id(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            config = runner.temp / "old.json"
            config.write_text("{}")
            runner.expected_images[config] = "doc7:old"
            runner.expected_revisions[config] = "b" * 40
            replies = [
                subprocess.CompletedProcess([], 0, "sha256:expected\n", ""),
                subprocess.CompletedProcess(
                    [], 0, "sha256:other|doc7:old|[]", ""
                ),
            ]
            with (
                patch.object(
                    runner,
                    "compose",
                    return_value=subprocess.CompletedProcess(
                        [], 0, "container-id\n", ""
                    ),
                ),
                patch.object(runner, "run", side_effect=replies),
            ):
                with self.assertRaisesRegex(RuntimeError, "image 不符"):
                    runner.verify_running_image(config)
            with contextlib.redirect_stdout(io.StringIO()):
                runner.finish("PASS")

    def test_success(self):
        self.assertEqual(self.problems(), [])

    def test_lost_retained_row_names_table(self):
        self.after["tables"]["users"] -= 1
        self.assertIn("users: 3 → 2", self.problems()[0])

    def test_declared_reset_not_hardcoded(self):
        self.after["tables"]["inspection_tasks"] = 0
        self.assertTrue(self.problems())
        self.allowed["reset_tables"] = ["inspection_tasks"]
        self.assertEqual(self.problems(), [])

    def test_retained_declaration_cannot_hide_row_loss(self):
        self.allowed["changes"]["users"] = "欄位回填"
        self.after["tables"]["users"] = 2
        self.assertIn("users: 3 → 2", self.problems()[0])

    def test_reset_must_be_empty(self):
        self.allowed["reset_tables"] = ["inspection_tasks"]
        self.assertTrue(self.problems())

    def test_reset_cannot_be_hidden_by_addition_declaration(self):
        self.allowed["reset_tables"] = ["inspection_tasks"]
        self.allowed["row_deltas"]["inspection_tasks"] = [0]
        self.assertTrue(self.problems())

    def test_whole_and_audit_are_exact(self):
        self.after["tables"]["audit_logs"] += 1
        self.new["whole"] = ["a", "a"]
        self.assertEqual(len(self.problems()), 2)

    def test_missing_table_fails_even_if_declared(self):
        del self.after["tables"]["users"]
        self.allowed["changes"]["users"] = "重建"
        self.assertIn("users: 資料表消失", self.problems())

    def test_foreign_key_and_file_errors_fail(self):
        self.after["foreign_key_check"]["ok"] = False
        self.after["summary"]["errors"] = 1
        self.assertEqual(len(self.problems()), 2)

    def test_sequence_cannot_regress(self):
        self.new["sequences"][0]["last_sequence"] = 3
        self.assertIn("高水位倒退", self.problems()[0])

    def test_released_and_manual_number_floor(self):
        self.allowed["reset_tables"] = ["report_series"]
        self.old["numbers"] = [
            {
                "project_id": "a",
                "document_number": "RPT-00999",
                "released_at": "DEMO",
            }
        ]
        self.assertTrue(self.problems())
        scopes = ('["","rpt"]', '["rpt",""]', '["",""]')
        self.new["sequences"].extend(
            {
                "project_id": "a",
                "scope_key": scope,
                "last_sequence": 999,
            }
            for scope in scopes
        )
        self.assertEqual(self.problems(), [])
        complete = self.new["sequences"]
        for scope in scopes:
            with self.subTest(missing_scope=scope):
                self.new["sequences"] = [
                    row for row in complete if row["scope_key"] != scope
                ]
                self.assertTrue(
                    any(
                        scope in error and "999" in error
                        for error in self.problems()
                    )
                )
        self.new["sequences"] = complete

    def test_number_floor_obeys_rpt_r43_scope_rules(self):
        """RPT-R43(a)～(e)：範圍解讀、正規化及無效尾碼均有固定答案。"""
        path = (
            Path(__file__).resolve().parents[2]
            / "backend/tests/fixtures/upgrade/report_number_floor.py"
        )
        floor = runpy.run_path(str(path))["required_high_water"]
        three_parts = {
            '["hv","rpt"]': 42,
            '["","rpt"]': 42,
            '["rpt",""]': 42,
            '["",""]': 42,
        }
        cases = [
            ("HV-RPT-00042", three_parts),
            (" ＨＶ - ＲＰＴ -０００４２ ", three_parts),
            (
                "RPT-00999",
                {
                    scope: 999
                    for scope in ('["","rpt"]', '["rpt",""]', '["",""]')
                },
            ),
            ("27", {'["",""]': 27}),
            (
                "RPT-000007",
                {
                    '["","rpt"]': 7,
                    '["rpt",""]': 7,
                    '["",""]': 7,
                    "": 7,
                },
            ),
            ("HV-RPT-2147483648", {}),
            ("HV-RPT-invalid", {}),
        ]
        for number, expected in cases:
            with self.subTest(number=number):
                self.assertEqual(
                    floor({"a": [number]}),
                    {("a", scope): value for scope, value in expected.items()},
                )

    def test_patch_and_minor_source(self):
        tags = ["v0.7.6", "v0.7.7", "v0.7.8-rc1", "v0.6.9"]
        self.assertEqual(previous_tag(tags, "0.7.8", "v0.7.7"), "v0.7.7")
        self.assertEqual(previous_tag(tags, "0.8.0", "v0.7.7"), "v0.7.7")
        self.assertEqual(previous_tag(tags, "0.7.7", "v0.7.7"), "v0.7.7")

    def test_tagged_patch_uses_previous_same_series(self):
        self.assertEqual(
            previous_tag(["v0.7.6", "v0.7.7"], "0.7.7", "v0.7.7", True),
            "v0.7.6",
        )

    def test_tagged_minor_uses_previous_release(self):
        self.assertEqual(
            previous_tag(["v0.7.7", "v0.8.0"], "0.8.0", "v0.8.0", True),
            "v0.7.7",
        )

    def test_only_applied_migration_declarations(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "one.py").write_text(
                "revision: str = 'new'\ndown_revision = 'old'\n"
                "MAY_CHANGE_ROWS = [{'table': 'inspection_tasks', "
                "'reason': 'reset'}]\n"
            )
            (root / "unrelated.py").write_text(
                "revision = 'other'\ndown_revision = 'old'\n"
                "MAY_CHANGE_ROWS = [{'table': 'users', 'reason': 'other'}]\n"
            )
            self.assertEqual(
                declarations(root, "old", "new")["changes"],
                {"inspection_tasks": "reset"},
            )
            with self.assertRaises(ValueError):
                declarations(root, "missing", "new")

    def test_m2_declares_exact_reset_and_sequence_growth(self):
        """M2 的實際宣告須涵蓋24表重置與只增不減的編號高水位。"""
        directory = (
            Path(__file__).resolve().parents[2] / "backend/alembic/versions"
        )
        policy = declarations(directory, "b0801c4a7e11", "b0802d6f9a31")
        self.assertEqual(len(policy["reset_tables"]), 24)
        self.assertEqual(policy["reset_tables"], policy["domain_tables"])
        self.assertEqual(
            policy["row_deltas"],
            {"report_sequences": ["nondecreasing"]},
        )

    def test_empty_comparison_fails(self):
        self.before["tables"] = {}
        self.after["tables"] = {}
        self.assertIn("表清單為空", self.problems())

    def test_baseline_requires_all_positive_probes(self):
        self.old.update(
            tables=list(self.before["tables"]),
            numbers=[{"document_number": "DEMO-00999"}],
        )
        require_baseline(self.before, self.old)
        for field in (
            "tables",
            "projects",
            "collisions",
            "sequences",
            "numbers",
        ):
            with self.subTest(field=field):
                probe = dict(self.old, **{field: []})
                with self.assertRaises(ValueError):
                    require_baseline(self.before, probe)
        with self.assertRaises(ValueError):
            require_baseline({"tables": {}}, self.old)

    def test_gate_obligation_survives_removed_or_rewritten_guard(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for implementation in ("pass", "renamed_guard()"):
                (root / "one.py").write_text(
                    "revision='new'\ndown_revision='old'\n"
                    "_RESET_TABLES=('inspection_tasks',)\n"
                    f"def upgrade(): {implementation}\n"
                )
                policy = declarations(root, "old", "new")
                self.assertTrue(needs_gate(policy, self.before))
                self.assertFalse(needs_gate(policy, {"tables": {}}))
            self.assertFalse(
                needs_gate(declarations(root, "old", "old"), self.before)
            )

    def test_gated_revision_cannot_drop_its_declaration(self):
        tables = tuple(f"demo_{'x' * n}" for n in range(1, 25))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for declared, valid in ((tables, True), (tables[1:], False)):
                (root / "one.py").write_text(
                    f"revision={GATED_REVISION!r}\ndown_revision='old'\n"
                    f"_RESET_TABLES={declared!r}\n"
                )
                with self.subTest(valid=valid):
                    if valid:
                        declarations(root, "old", GATED_REVISION)
                    else:
                        with self.assertRaises(ValueError):
                            declarations(root, "old", GATED_REVISION)
            (root / "one.py").write_text(
                f"revision={GATED_REVISION!r}\ndown_revision='old'\n"
            )
            with self.assertRaises(ValueError):
                declarations(root, "old", GATED_REVISION)

    def test_undeclared_reset_fails(self):
        self.after["tables"]["inspection_tasks"] = 0
        self.assertTrue(self.problems())

    def test_future_declared_additions_are_exact(self):
        self.allowed["row_deltas"]["users"] = [2, 1]
        self.after["tables"]["users"] += 3
        self.assertEqual(self.problems(), [])
        self.after["tables"]["users"] -= 1
        self.assertTrue(self.problems())

    def growth_case(self):
        """CI 實測的情況：v0.7.7 的內建樣板 1 版，升級後啟動多登記 1 版。"""
        self.allowed["builtin_growth"] = True
        self.allowed["changes"][STARTUP_ROW_TABLE] = "啟動登記"
        self.allowed["row_deltas"][STARTUP_ROW_TABLE] = [1]
        self.before["tables"][STARTUP_ROW_TABLE] = 1
        self.after["tables"][STARTUP_ROW_TABLE] = 2
        self.old["tables"] = list(self.before["tables"])
        self.old["template_versions"] = [
            {
                "id": "v1",
                "template_id": "t1",
                "version": 1,
                "content_sha256": "aa",
                "is_system": 1,
                "removed": False,
            }
        ]
        self.old["templates"] = [
            {"id": "t1", "is_builtin": 1, "active_version_id": "v1"}
        ]
        self.new["template_versions"] = [
            self.old["template_versions"][0],
            {
                "id": "v2",
                "template_id": "t1",
                "version": 2,
                "content_sha256": "bb",
                "is_system": 1,
                "removed": False,
            },
        ]
        self.new["templates"] = [
            {"id": "t1", "is_builtin": 1, "active_version_id": "v2"}
        ]

    def test_builtin_layout_registration_is_exactly_one_active_row(self):
        self.growth_case()
        self.assertEqual(self.problems(), [])

    def test_builtin_layout_registration_count_is_exact(self):
        for after, label in ((3, "多 2 筆"), (1, "沒增加"), (0, "少 1 筆")):
            with self.subTest(label):
                self.growth_case()
                self.after["tables"][STARTUP_ROW_TABLE] = after
                self.assertIn(
                    f"{STARTUP_ROW_TABLE}: 1 → {after}，預期 2",
                    self.problems(),
                )

    def test_builtin_layout_registration_cannot_replace_old_version(self):
        """筆數仍是 +1，但舊版被換掉：只看筆數會誤判通過。"""
        self.growth_case()
        self.new["template_versions"][0] = dict(
            self.new["template_versions"][0], id="v1-replaced"
        )
        self.assertEqual(self.after["tables"][STARTUP_ROW_TABLE], 2)
        self.assertTrue(
            any("既有版本 v1 消失" in error for error in self.problems())
        )

    def test_builtin_layout_registration_keeps_old_identity_and_hash(self):
        for field, value, message in (
            ("content_sha256", "zz", "內容雜湊被改"),
            ("version", 7, "樣板或版次被改"),
            ("template_id", "t9", "樣板或版次被改"),
        ):
            with self.subTest(field):
                self.growth_case()
                self.new["template_versions"][0] = dict(
                    self.new["template_versions"][0], **{field: value}
                )
                self.assertTrue(
                    any(message in error for error in self.problems())
                )

    def test_builtin_layout_registration_allows_hash_backfill(self):
        self.growth_case()
        self.old["template_versions"][0] = dict(
            self.old["template_versions"][0], content_sha256=None
        )
        self.new["template_versions"][0] = dict(
            self.new["template_versions"][0], content_sha256="aa"
        )
        self.assertEqual(self.problems(), [])

    def test_builtin_layout_registration_must_be_active_system_version(self):
        for change, message in (
            (("versions", "is_system", 0), "不是使用中的系統版本"),
            (("versions", "removed", True), "不是使用中的系統版本"),
            (("templates", "active_version_id", "v1"), "沒有被啟用"),
            (("templates", "is_builtin", 0), "不屬於內建樣板"),
            (("versions", "version", 1), "次序沒有接在既有版本之後"),
        ):
            with self.subTest(change):
                self.growth_case()
                kind, field, value = change
                if kind == "versions":
                    self.new["template_versions"][1][field] = value
                else:
                    self.new["templates"][0][field] = value
                self.assertTrue(
                    any(message in error for error in self.problems())
                )

    def test_builtin_layout_registration_needs_a_baseline_and_one_row(self):
        self.growth_case()
        self.old["template_versions"] = []
        self.assertTrue(
            any("升級基準沒有既有版本" in e for e in self.problems())
        )
        self.growth_case()
        self.new["template_versions"].append(
            dict(self.new["template_versions"][1], id="v3", version=3)
        )
        self.assertTrue(
            any("新增 2 筆，預期剛好 1 筆" in e for e in self.problems())
        )

    def test_startup_registration_only_declared_across_0_8_0(self):
        """跨過 0.8.0 才預期啟動多一版；其他升級仍逐表精確不變。"""
        tables = tuple(f"demo_{'x' * n}" for n in range(1, 25))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "one.py").write_text(
                f"revision={GATED_REVISION!r}\ndown_revision='old'\n"
                f"_RESET_TABLES={tables!r}\n"
            )
            (root / "two.py").write_text(
                f"revision='later'\ndown_revision={GATED_REVISION!r}\n"
            )
            across = declarations(root, "old", "later")
            self.assertEqual(across["row_deltas"][STARTUP_ROW_TABLE], [1])
            self.assertTrue(across["builtin_growth"])
            self.assertIn(STARTUP_ROW_TABLE, across["changes"])
            after = declarations(root, GATED_REVISION, "later")
            self.assertNotIn(STARTUP_ROW_TABLE, after["row_deltas"])
            self.assertNotIn("builtin_growth", after)

    def test_release_override_declares_the_startup_table(self):
        """CI 的精確預期與部署端依 release.json 核對的宣告必須同表。"""
        overrides = json.loads(
            (
                Path(__file__).resolve().parents[2] / "release/overrides.json"
            ).read_text(encoding="utf-8")
        )
        declared = {
            row["table"]: row["reason"]
            for row in overrides["0.8.0"]["may_change_rows"]
        }
        self.assertIn(STARTUP_ROW_TABLE, declared)
        self.assertIn("內建版面", declared[STARTUP_ROW_TABLE])

    def test_reset_declaration_requires_reason(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "one.py").write_text(
                "revision='new'\ndown_revision='old'\nRESET_TABLES=['reports']\n"
            )
            with self.assertRaises(ValueError):
                declarations(root, "old", "new")

    def test_retained_table_cannot_be_declared_as_reset_domain(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "old.py").write_text(
                "revision='old'\ndown_revision='base'\n"
                "_RESET_TABLES=['inspection_tasks']\n"
            )
            (root / "new.py").write_text(
                "revision='new'\ndown_revision='old'\n"
                "RESET_TABLES=['users']\n"
                "MAY_CHANGE_ROWS=[{'table':'users','reason':'DEMO'}]\n"
            )
            with self.assertRaisesRegex(ValueError, "超出"):
                declarations(root, "old", "new")

    def test_missing_file_key_in_summary(self):
        report = {
            "summary": {"errors": 1},
            "references": {"missing": [{"level": "error", "key": "DEMO-key"}]},
        }
        self.assertIn("missing: DEMO-key", integrity_errors(report))

    def test_unexpected_error_is_summarized(self):
        with tempfile.TemporaryDirectory() as directory:
            with (
                patch("sys.argv", ["upgrade", "--output", directory]),
                patch.object(Runner, "execute", side_effect=KeyError("DEMO")),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(main(), 1)
            summary = (Path(directory) / "summary.md").read_text()
            self.assertIn("KeyError", summary)
            self.assertIn("DEMO", summary)

    def test_total_deadline_is_below_job_limit_with_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            try:
                with patch(
                    "upgrade_test.time.monotonic",
                    return_value=(runner.deadline + 1),
                ):
                    with self.assertRaisesRegex(TimeoutError, "720"):
                        runner.run(["DEMO"])
                workflow = (
                    Path(__file__).resolve().parents[2]
                    / ".github/workflows/upgrade-test.yml"
                ).read_text()
                self.assertIn("timeout-minutes: 15", workflow)
                self.assertLess(720 + 90, 15 * 60)
            finally:
                with contextlib.redirect_stdout(io.StringIO()):
                    runner.finish("PASS")

    def test_config_and_http_use_remaining_total_budget(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            try:
                with (
                    patch(
                        "upgrade_test.time.monotonic",
                        return_value=(runner.deadline - 2),
                    ),
                    patch("upgrade_test.subprocess.run") as execute,
                ):
                    execute.return_value = subprocess.CompletedProcess(
                        [], 0, '{"volumes":{},"services":{}}', ""
                    )
                    runner.config(Path(directory), "DEMO", "DEMO")
                    self.assertEqual(execute.call_args.kwargs["timeout"], 2)
                    response = contextlib.nullcontext(
                        io.StringIO(
                            '{"version":"DEMO","commit":"abc1234"}'
                        )
                    )
                    with patch(
                        "upgrade_test.urllib.request.urlopen",
                        return_value=response,
                    ) as request:
                        runner.verify_version("DEMO", "abc1234")
                        self.assertEqual(
                            request.call_args.kwargs["timeout"], 2
                        )
            finally:
                with contextlib.redirect_stdout(io.StringIO()):
                    runner.finish("PASS")

    def test_failed_migrate_keeps_before_and_logs(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            runner.owned = True
            config = runner.temp / "new.json"
            config.write_text("{}")
            runner.configs = [config]
            baseline = runner.output / "before.json"
            baseline.write_text(json.dumps(self.before))
            runner.stage = "在容器內明確同意後升級"
            with patch("upgrade_test.subprocess.run") as execute:
                execute.return_value = subprocess.CompletedProcess(
                    [], 1, "", "DEMO migration failure"
                )
                with self.assertRaises(RuntimeError):
                    runner.compose(config, "run", "migrate")
                execute.return_value = subprocess.CompletedProcess(
                    [], 0, "DEMO migration failure\n", ""
                )
                with contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(runner.finish("FAIL"), "FAIL")
            self.assertTrue(baseline.is_file())
            self.assertIn(
                "DEMO migration failure",
                (runner.output / "new-compose.log").read_text(),
            )
            self.assertTrue(
                (runner.output / "summary.md").read_text().startswith("FAIL")
            )


if __name__ == "__main__":
    unittest.main()
