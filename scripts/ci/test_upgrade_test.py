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
                        io.StringIO('{"version":"DEMO"}')
                    )
                    with patch(
                        "upgrade_test.urllib.request.urlopen",
                        return_value=response,
                    ) as request:
                        runner.verify_version("DEMO")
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
