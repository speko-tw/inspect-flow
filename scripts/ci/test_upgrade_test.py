"""升級判定器的故障注入：資料遺失與失敗證據不可被誤判成通過。"""

import contextlib
import copy
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from upgrade_test import Runner, compare, declarations, previous_tag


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
            "projects": ["a", "b"],
            "collisions": 1,
            "whole": [],
            "sequences": [
                {"project_id": "a", "scope_key": "", "last_sequence": 4}
            ],
        }
        self.new = copy.deepcopy(self.old)
        self.new["whole"] = ["a", "b"]
        self.allowed = {"project_zones": "WHOLE", "audit_logs": "改名"}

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
        self.allowed["inspection_tasks"] = "0.8.0 查驗域重置"
        self.assertEqual(self.problems(), [])

    def test_retained_declaration_cannot_hide_row_loss(self):
        self.allowed["users"] = "欄位回填"
        self.after["tables"]["users"] = 2
        self.assertIn("users: 3 → 2", self.problems()[0])

    def test_reset_must_be_empty(self):
        self.allowed["inspection_tasks"] = "重置"
        self.assertTrue(self.problems())

    def test_whole_and_audit_are_exact(self):
        self.after["tables"]["audit_logs"] += 1
        self.new["whole"] = ["a", "a"]
        self.assertEqual(len(self.problems()), 2)

    def test_missing_table_fails_even_if_declared(self):
        del self.after["tables"]["users"]
        self.allowed["users"] = "重建"
        self.assertIn("users: 資料表消失", self.problems())

    def test_foreign_key_and_file_errors_fail(self):
        self.after["foreign_key_check"]["ok"] = False
        self.after["summary"]["errors"] = 1
        self.assertEqual(len(self.problems()), 2)

    def test_sequence_cannot_regress(self):
        self.new["sequences"][0]["last_sequence"] = 3
        self.assertIn("高水位倒退", self.problems()[0])

    def test_released_and_manual_number_floor(self):
        self.allowed["report_series"] = "查驗域重置"
        self.old["numbers"] = [
            {
                "project_id": "a",
                "document_number": "RPT-00999",
                "released_at": "DEMO",
            }
        ]
        self.assertTrue(self.problems())
        self.new["sequences"].append(
            {
                "project_id": "a",
                "scope_key": '["","rpt"]',
                "last_sequence": 999,
            }
        )
        self.assertEqual(self.problems(), [])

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
                declarations(root, "old", "new"), {"inspection_tasks": "reset"}
            )
            with self.assertRaises(ValueError):
                declarations(root, "missing", "new")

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
