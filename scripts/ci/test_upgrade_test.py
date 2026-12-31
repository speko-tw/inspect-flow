"""升級判定器的故障注入：資料遺失與失敗證據不可被誤判成通過。"""

import contextlib
import copy
import hashlib
import io
import json
import os
import runpy
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from upgrade_test import (
    DEPLOY_SCRIPT_NAMES,
    GATED_REVISION,
    PROBE,
    STARTUP_ROW_TABLE,
    Runner,
    compare,
    declarations,
    integrity_errors,
    main,
    needs_gate,
    previous_tag,
    require_baseline,
    verify_saved_deploy_scripts,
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

    def create_probe_database(self, directory):
        """探針使用真 SQLite 夾具；特殊字元驗證路徑不會變成 URI 參數。"""
        database = Path(directory) / "probe data #?.sqlite"
        with sqlite3.connect(database) as connection:
            connection.executescript("""
                CREATE TABLE projects (id TEXT);
                INSERT INTO projects VALUES ('demo-project');
                CREATE TABLE project_zones (
                    id TEXT, project_id TEXT, name TEXT, kind TEXT);
                INSERT INTO project_zones VALUES (
                    'demo-zone', 'demo-project', '跨區／整棟', 'WHOLE');
                CREATE TABLE report_template_versions (
                    id TEXT, template_id TEXT, version INTEGER,
                    content_sha256 TEXT, is_system INTEGER, removed_at TEXT);
                INSERT INTO report_template_versions VALUES (
                    'demo-version', 'demo-template', 1, 'demo-hash', 1, NULL);
                CREATE TABLE report_templates (
                    id TEXT, is_builtin INTEGER, active_version_id TEXT);
                INSERT INTO report_templates VALUES (
                    'demo-template', 1, 'demo-version');
                CREATE TABLE report_sequences (
                    project_id TEXT, scope_key TEXT, last_sequence INTEGER);
                INSERT INTO report_sequences VALUES ('demo-project', '', 4);
                CREATE TABLE report_series (
                    project_id TEXT, document_number TEXT);
                INSERT INTO report_series VALUES ('demo-project', 'DEMO-04');
            """)
        return database

    def test_probe_reads_selected_database_with_escaped_path(self):
        with tempfile.TemporaryDirectory() as directory:
            database = self.create_probe_database(directory)
            result = subprocess.run(
                [sys.executable, "-c", PROBE, str(database)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            data = json.loads(result.stdout)
            self.assertEqual(data["projects"], ["demo-project"])
            self.assertEqual(data["collisions"], 1)
            self.assertEqual(data["whole"], ["demo-project"])
            self.assertEqual(len(data["tables"]), 6)
            self.assertEqual(data["sequences"][0]["last_sequence"], 4)
            self.assertTrue(data["logical_sha256"])

    def test_probe_selected_database_remains_readonly(self):
        with tempfile.TemporaryDirectory() as directory:
            database = self.create_probe_database(directory)
            result = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    PROBE + "\nwith engine.begin() as c: "
                    "c.execute(text('DELETE FROM projects'))\n",
                    str(database),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("readonly", result.stderr.lower())
            with sqlite3.connect(database) as connection:
                self.assertEqual(
                    connection.execute(
                        "SELECT count(*) FROM projects"
                    ).fetchone()[0],
                    1,
                )
            missing = Path(directory) / "missing.sqlite"
            rejected = subprocess.run(
                [sys.executable, "-c", PROBE, str(missing)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(rejected.returncode, 0)
            self.assertFalse(missing.exists())

    def test_running_image_identity_checks_commit_and_image_id(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            config = runner.temp / "new.json"
            config.write_text("{}")
            revision = "a" * 40
            runner.expected_images[config] = "inspectflow:candidate"
            runner.expected_revisions[config] = revision
            replies = [
                subprocess.CompletedProcess([], 0, "sha256:image-id\n", ""),
                subprocess.CompletedProcess(
                    [], 0, "sha256:image-id|inspectflow:candidate", ""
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
            self.assertEqual(identity["container_image_id"], "sha256:image-id")
            with contextlib.redirect_stdout(io.StringIO()):
                runner.finish("PASS")

    def test_running_image_identity_rejects_other_image_id(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            config = runner.temp / "old.json"
            config.write_text("{}")
            runner.expected_images[config] = "inspectflow:previous"
            runner.expected_revisions[config] = "b" * 40
            replies = [
                subprocess.CompletedProcess([], 0, "sha256:expected\n", ""),
                subprocess.CompletedProcess(
                    [], 0, "sha256:other|inspectflow:previous|[]", ""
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

    def make_saved_deploy_fixture(self, directory: Path):
        source = directory / "source"
        save = directory / "save"
        scripts = save / "scripts/deploy"
        source.mkdir()
        scripts.mkdir(parents=True)
        entries = []
        for name in DEPLOY_SCRIPT_NAMES:
            content = f"synthetic {name}\n".encode()
            (source / name).write_bytes(content)
            saved = scripts / name
            saved.write_bytes(content)
            saved.chmod(0o600)
            entries.append(
                f"{hashlib.sha256(content).hexdigest()}  scripts/deploy/{name}"
            )
        (save / "SHA256SUMS").write_text("\n".join(entries) + "\n")
        return source, save, entries

    def test_saved_deploy_scripts_require_one_manifest_entry_each(self):
        with tempfile.TemporaryDirectory() as directory:
            source, save, entries = self.make_saved_deploy_fixture(
                Path(directory)
            )
            verify_saved_deploy_scripts(save, source)
            (save / "SHA256SUMS").write_text("\n".join(entries[:-1]) + "\n")
            with self.assertRaisesRegex(RuntimeError, "恰有一筆"):
                verify_saved_deploy_scripts(save, source)

    def test_saved_deploy_scripts_reject_duplicate_manifest_entry(self):
        with tempfile.TemporaryDirectory() as directory:
            source, save, entries = self.make_saved_deploy_fixture(
                Path(directory)
            )
            entries.append(entries[0])
            (save / "SHA256SUMS").write_text("\n".join(entries) + "\n")
            with self.assertRaisesRegex(RuntimeError, "恰有一筆"):
                verify_saved_deploy_scripts(save, source)

    def test_saved_deploy_scripts_match_source_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            source, save, _ = self.make_saved_deploy_fixture(Path(directory))
            saved = save / "scripts/deploy" / DEPLOY_SCRIPT_NAMES[0]
            saved.write_text("changed but manifest will match")
            saved.chmod(0o600)
            digest = hashlib.sha256(saved.read_bytes()).hexdigest()
            manifest = save / "SHA256SUMS"
            lines = manifest.read_text().splitlines()
            lines[0] = f"{digest}  scripts/deploy/{saved.name}"
            manifest.write_text("\n".join(lines) + "\n")
            with self.assertRaisesRegex(RuntimeError, "來源 bytes 不同"):
                verify_saved_deploy_scripts(save, source)

    def test_aux_container_registers_id_only_after_run_succeeds(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            container_id = "a" * 64

            def create_container(args, **kwargs):
                if args[1] == "run":
                    cidfile = Path(args[args.index("--cidfile") + 1])
                    cidfile.write_text(container_id + "\n")
                    return subprocess.CompletedProcess(args, 0, "", "")
                return subprocess.CompletedProcess(
                    args, 0, "/synthetic-owned|synthetic-prefix\n", ""
                )

            runner.project = "synthetic-prefix"
            with patch.object(runner, "run", side_effect=create_container):
                runner.start_aux_container("synthetic-owned", ["image"])
            self.assertEqual(runner.aux_containers, [container_id])
            with (
                patch.object(runner, "run") as execute,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                runner.finish("PASS")
            execute.assert_called_once_with(
                ["docker", "rm", "--force", container_id]
            )

    def test_aux_container_name_collision_never_registers_name_for_cleanup(
        self,
    ):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            with (
                patch.object(
                    runner, "run", side_effect=RuntimeError("name collision")
                ),
                self.assertRaisesRegex(RuntimeError, "name collision"),
            ):
                runner.start_aux_container("other-owner", ["image"])
            self.assertEqual(runner.aux_containers, [])

    def test_partial_aux_create_registers_only_verified_cid(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            runner.project = "synthetic-prefix"
            container_id = "b" * 64

            def create_then_fail(args, **kwargs):
                if args[1] == "run":
                    cidfile = Path(args[args.index("--cidfile") + 1])
                    cidfile.write_text(container_id + "\n")
                    raise RuntimeError("synthetic post-create failure")
                return subprocess.CompletedProcess(
                    args, 0, "/synthetic-owned|synthetic-prefix\n", ""
                )

            with (
                patch.object(runner, "run", side_effect=create_then_fail),
                self.assertRaisesRegex(
                    RuntimeError, "synthetic post-create failure"
                ),
            ):
                runner.start_aux_container("synthetic-owned", ["image"])
            self.assertEqual(runner.aux_containers, [container_id])
            with (
                patch.object(runner, "run") as execute,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                runner.finish("PASS")
            execute.assert_called_once_with(
                ["docker", "rm", "--force", container_id]
            )

    def test_partial_aux_create_ignores_unverified_cid(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            cidfile = runner.temp / "unowned.cid"
            cidfile.write_text("c" * 64 + "\n")
            with patch.object(
                runner,
                "run",
                return_value=subprocess.CompletedProcess(
                    [], 0, "/other-container|other-project\n", ""
                ),
            ):
                runner.register_partial_aux_container("ours", cidfile)
            self.assertEqual(runner.aux_containers, [])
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
                "revision='new'\ndown_revision='old'\n"
                "RESET_TABLES=['reports']\n"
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
                        [],
                        0,
                        '{"volumes":{},"services":{"app":{"volumes":[]}}}',
                        "",
                    )
                    config_path = runner.config(
                        Path(directory), "DEMO", "DEMO"
                    )
                    self.assertEqual(execute.call_args.kwargs["timeout"], 2)
                    config = json.loads(config_path.read_text())
                    backups = [
                        mount
                        for mount in config["services"]["app"]["volumes"]
                        if mount["target"] == "/backups"
                    ]
                    self.assertEqual(len(backups), 1)
                    response = contextlib.nullcontext(
                        io.StringIO('{"version":"DEMO","commit":"abc1234"}')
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

    def test_host_ready_waits_for_published_port_health(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory), host_port=18445)
            response = type("Response", (), {"status": 200})()
            with (
                patch("upgrade_test.time.sleep"),
                patch(
                    "upgrade_test.urllib.request.urlopen",
                    side_effect=[
                        ConnectionRefusedError(),
                        contextlib.nullcontext(response),
                    ],
                ) as request,
            ):
                base_url = "http://127.0.0.1:18445"
                runner.wait_host_ready(base_url)
            self.assertEqual(request.call_count, 2)
            self.assertEqual(
                [call.args[0] for call in request.call_args_list],
                [f"{base_url}/health", f"{base_url}/health"],
            )
            self.assertIn("HTTP 200", runner.summary[-1])
            with contextlib.redirect_stdout(io.StringIO()):
                runner.finish("PASS")

    def test_host_ready_deadline_reports_unreachable_endpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory), host_port=18446)
            runner.HOST_READY_TIMEOUT = 0.25
            runner.HOST_READY_POLL_INTERVAL = 0.1
            clock = [0.0]

            def advance(seconds):
                clock[0] += seconds

            with (
                patch(
                    "upgrade_test.time.monotonic",
                    side_effect=lambda: clock[0],
                ),
                patch("upgrade_test.time.sleep", side_effect=advance),
                patch(
                    "upgrade_test.urllib.request.urlopen",
                    side_effect=ConnectionRefusedError(),
                ) as request,
            ):
                with self.assertRaisesRegex(
                    RuntimeError,
                    r"127\.0\.0\.1:18446/health",
                ):
                    runner.wait_host_ready("http://127.0.0.1:18446")
            self.assertGreater(request.call_count, 0)
            self.assertLess(request.call_count, 5)
            with contextlib.redirect_stdout(io.StringIO()):
                runner.finish("PASS")

    def test_deploy_script_uses_public_bash_entry_and_keeps_stdin_private(
        self,
    ):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            runner.deploy_dir = Path(directory) / "deployment"
            input_text = "synthetic-save-name\nsynthetic-save-name\n"
            with patch("upgrade_test.subprocess.run") as execute:
                execute.return_value = subprocess.CompletedProcess(
                    [], 0, "selected\n", ""
                )
                result = runner.deploy_script(
                    "select-restore.sh",
                    "--new",
                    "--project-dir",
                    str(runner.deploy_dir),
                    input_text=input_text,
                )
            self.assertEqual(result.returncode, 0)
            command = execute.call_args.args[0]
            self.assertEqual(command[0], "bash")
            self.assertEqual(Path(command[1]).name, "select-restore.sh")
            self.assertEqual(execute.call_args.kwargs["input"], input_text)
            log = (Path(directory) / "commands.log").read_text()
            self.assertNotIn("synthetic-save-name", log)

    def test_deploy_environment_drops_inherited_project_overrides(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            runner.deploy_dir = Path(directory) / "deployment"
            with patch.dict(
                "os.environ",
                {
                    "INSPECTFLOW_UPGRADE_SAVE_ROOT": "/host/save",
                    "COMPOSE_PROJECT_NAME": "host-project",
                },
                clear=True,
            ):
                environment = runner.deploy_environment()
            self.assertNotIn("COMPOSE_PROJECT_NAME", environment)
            self.assertNotIn("INSPECTFLOW_UPGRADE_SAVE_ROOT", environment)
            self.assertNotIn("INSPECTFLOW_UPGRADE_SAVE_PATH_FILE", environment)
            self.assertEqual(
                environment["INSPECTFLOW_NGINX_CONTAINER"],
                runner.proxy_container,
            )

    def test_created_save_root_cleanup_uses_privilege_for_parent(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            parent = Path(directory) / "protected-parent"
            runner.save_root = parent / "saves"
            runner.save_root.mkdir(parents=True, mode=0o700)
            save = runner.save_root / "snapshot"
            save.mkdir(mode=0o700)
            runner.saved_deployments = [save]
            runner.save_pointer = Path(directory) / "pointer"
            runner.save_pointer.write_text(str(save))
            runner.save_root_created = True
            parent.chmod(0o500)

            def privileged_rmdir(arguments):
                self.assertEqual(
                    arguments, ["sudo", "-n", "rmdir", str(runner.save_root)]
                )
                parent.chmod(0o700)
                runner.save_root.rmdir()
                parent.chmod(0o500)
                return subprocess.CompletedProcess(arguments, 0, "", "")

            try:
                self.assertFalse(os.access(parent, os.W_OK))
                with patch.object(
                    runner, "run", side_effect=privileged_rmdir
                ) as execute:
                    runner.clean_deployment_saves()
                execute.assert_called_once()
                self.assertFalse(runner.save_root.exists())
                self.assertFalse(runner.save_pointer.exists())
            finally:
                parent.chmod(0o700)

    def test_failure_wrapper_preserves_unrelated_docker_commands(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            with patch("upgrade_test.shutil.which", return_value="/bin/echo"):
                for kind in (
                    "baseline",
                    "migration",
                    "verify",
                    "rollback-start",
                ):
                    wrapper = Path(
                        runner.failure_path(kind).split(os.pathsep)[0]
                    )
                    # 一般參數不會被 GNU／uutils echo 當成自身選項。
                    untouched = subprocess.run(
                        [str(wrapper / "docker"), "info"],
                        text=True,
                        capture_output=True,
                        check=False,
                    )
                    self.assertEqual(untouched.returncode, 0)
                    self.assertEqual(untouched.stdout.strip(), "info")
                injected = subprocess.run(
                    [
                        str(runner.temp / "fault-baseline/docker"),
                        "app.cli.integrity_report",
                    ],
                    text=True,
                    capture_output=True,
                    check=False,
                )
                self.assertEqual(injected.returncode, 73)
                self.assertIn("interrupted baseline", injected.stdout)
                injected = subprocess.run(
                    [
                        str(runner.temp / "fault-verify/docker"),
                        "compose",
                        "ps",
                        "-q",
                        "app",
                    ],
                    text=True,
                    capture_output=True,
                    check=False,
                )
                self.assertEqual(injected.returncode, 74)
                self.assertIn("injected verify exit", injected.stderr)
                injected = subprocess.run(
                    [
                        str(runner.temp / "fault-rollback-start/docker"),
                        "compose",
                        "up",
                        "-d",
                    ],
                    text=True,
                    capture_output=True,
                    check=False,
                )
                self.assertEqual(injected.returncode, 75)
                self.assertIn("injected rollback start", injected.stderr)

    def test_path_metadata_records_unsearchable_parent(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory) / "private"
            parent.mkdir()
            manifest = parent / "manifest.json"
            manifest.write_text("{}")
            parent.chmod(0o000)
            try:
                self.assertFalse(os.access(parent, os.X_OK))
                metadata = Runner.path_access_metadata(manifest)
                self.assertEqual(
                    metadata["stat_error_type"], "PermissionError"
                )
                self.assertFalse(metadata["caller_readable"])
                self.assertFalse(metadata["caller_traversable"])
            finally:
                parent.chmod(0o700)

    def test_selector_metadata_separates_config_save_from_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            backup_root = runner.temp / "backups"
            save_name = "inspectflow-backup-20261230T120002Z-keep"
            backup_dir = backup_root / save_name
            backup_dir.mkdir(parents=True)
            runner.save_root = runner.deploy_dir / "saves"
            config_save = runner.save_root / "settings"
            config_save.mkdir(parents=True)
            old_config = runner.temp / "old.json"
            compose = {
                "services": {
                    "app": {
                        "volumes": [
                            {
                                "type": "bind",
                                "source": str(backup_root),
                                "target": "/backups",
                            }
                        ]
                    }
                }
            }
            old_config.write_text(json.dumps(compose))
            candidate = "inspect-flow@sha256:" + "a" * 64
            with patch.object(
                runner,
                "run",
                return_value=subprocess.CompletedProcess([], 0, "{}", ""),
            ) as execute:
                runner.capture_selector_save_metadata(
                    old_config, config_save, save_name, candidate
                )
                args = execute.call_args.args[0]
                self.assertEqual(
                    args[-1], f"/backups/{save_name}/manifest.json"
                )
                self.assertIn(
                    f"src={backup_root},", args[args.index("--mount") + 1]
                )
                metadata = json.loads(
                    (runner.output / "selector-save-metadata.json").read_text()
                )
                self.assertEqual(
                    metadata["deployment_save_directory"], str(config_save)
                )
                self.assertEqual(metadata["save_directory"], str(backup_dir))

                for invalid_save, invalid_name in (
                    (runner.temp / "outside-save", save_name),
                    (runner.deploy_dir, save_name),
                    (config_save, "../outside-backup"),
                ):
                    with self.subTest(save=invalid_save, name=invalid_name):
                        execute.reset_mock()
                        with self.assertRaises(RuntimeError):
                            runner.capture_selector_save_metadata(
                                old_config,
                                invalid_save,
                                invalid_name,
                                candidate,
                            )
                        execute.assert_not_called()
                compose["services"]["app"]["volumes"][0]["source"] = str(
                    runner.temp / "outside-backups"
                )
                old_config.write_text(json.dumps(compose))
                execute.reset_mock()
                with self.assertRaises(RuntimeError):
                    runner.capture_selector_save_metadata(
                        old_config, config_save, save_name, candidate
                    )
                execute.assert_not_called()

    def test_selector_metadata_is_whitelisted_and_read_only(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            backup_root = runner.temp / "backups"
            save_name = "inspectflow-backup-20261230T120000Z-keep"
            backup_dir = backup_root / save_name
            backup_dir.mkdir(parents=True)
            runner.save_root = runner.deploy_dir / "saves"
            save_dir = runner.save_root / "settings"
            save_dir.mkdir(parents=True)
            manifest_path = backup_dir / "manifest.json"
            manifest_path.write_text(
                json.dumps(
                    {
                        "name": save_name,
                        "created_at": "2026-12-30T12:00:00Z",
                        "app": {"version": "0.7.7"},
                        "image": {
                            "name": "inspect-flow",
                            "digest": "sha256:" + "a" * 64,
                        },
                        "unlisted": "private-test-marker",
                    }
                )
            )
            old_config = runner.temp / "old.json"
            old_config.write_text(
                json.dumps(
                    {
                        "services": {
                            "app": {
                                "volumes": [
                                    {
                                        "type": "bind",
                                        "source": str(backup_root),
                                        "target": "/backups",
                                    }
                                ]
                            }
                        }
                    }
                )
            )
            candidate = "127.0.0.1:18447/inspect-flow@sha256:" + "b" * 64
            safe_manifest = {
                "name": save_name,
                "created_at": "2026-12-30T12:00:00Z",
                "version": "0.7.7",
                "image_name": "inspect-flow",
                "image_digest": "sha256:" + "a" * 64,
            }
            with patch.object(
                runner,
                "run",
                return_value=subprocess.CompletedProcess(
                    [], 0, json.dumps(safe_manifest), ""
                ),
            ) as execute:
                runner.capture_selector_save_metadata(
                    old_config, save_dir, save_name, candidate
                )
            metadata_path = runner.output / "selector-save-metadata.json"
            self.assertEqual(metadata_path.stat().st_mode & 0o777, 0o600)
            saved = json.loads(metadata_path.read_text())
            self.assertTrue(saved["save_parent_matches_bind"])
            self.assertEqual(
                saved["readonly_container_manifest"]["image_digest"],
                "sha256:" + "a" * 64,
            )
            self.assertNotIn("unlisted", saved["readonly_container_manifest"])
            args = execute.call_args.args[0]
            self.assertIn("readonly", args[args.index("--mount") + 1])
            self.assertEqual(args[args.index("--user") + 1], "0:0")

    def test_selector_metadata_marks_nonobject_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            backup_root = runner.temp / "backups"
            save_name = "inspectflow-backup-20261230T120001Z-keep"
            backup_dir = backup_root / save_name
            backup_dir.mkdir(parents=True)
            runner.save_root = runner.deploy_dir / "saves"
            save_dir = runner.save_root / "settings"
            save_dir.mkdir(parents=True)
            old_config = runner.temp / "old.json"
            old_config.write_text(
                json.dumps(
                    {
                        "services": {
                            "app": {
                                "volumes": [
                                    {
                                        "source": str(backup_root),
                                        "target": "/backups",
                                    }
                                ]
                            }
                        }
                    }
                )
            )

            def execute_projection(command, **kwargs):
                projection = command[command.index("-c") + 1]
                manifest = Path(directory) / "nonobject-manifest.json"
                manifest.write_text("[]\n")
                result = subprocess.run(
                    [sys.executable, "-c", projection, str(manifest)],
                    text=True,
                    capture_output=True,
                    check=False,
                )
                return subprocess.CompletedProcess(
                    command, result.returncode, result.stdout, result.stderr
                )

            with patch.object(runner, "run", side_effect=execute_projection):
                runner.capture_selector_save_metadata(
                    old_config,
                    save_dir,
                    save_name,
                    "127.0.0.1:18447/inspect-flow@sha256:" + "c" * 64,
                )
            saved = json.loads(
                (runner.output / "selector-save-metadata.json").read_text()
            )
            self.assertEqual(
                saved["readonly_container_manifest"]["manifest_type"], "list"
            )
            self.assertEqual(
                saved["readonly_container_manifest"]["read_error_type"],
                "ManifestNotObject",
            )

    def test_backup_reader_uses_exact_operand_access(self):
        if os.geteuid() == 0:
            self.skipTest("此回歸需以非 root 呼叫者驗證權限路由")
        library = (
            Path(__file__).resolve().parents[2]
            / "scripts/deploy/restore-functions.sh"
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            public = root / "public"
            public.mkdir(mode=0o755)
            readable = public / "manifest.json"
            readable.write_text("{}\n")
            readable.chmod(0o600)
            protected = root / "protected"
            protected.mkdir(mode=0o700)
            private_manifest = protected / "manifest.json"
            private_manifest.write_text("{}\n")
            private_manifest.chmod(0o600)
            protected.chmod(0o000)
            marker = root / "sudo-called"
            self.assertTrue(os.access(public, os.R_OK | os.X_OK))
            self.assertFalse(os.access(protected, os.X_OK))

            def run_check(access_path: Path, operand: Path, check: str):
                script = (
                    'source "$1"\n'
                    "sudo() {\n"
                    '  [ "$1" = -n ] || return 90\n'
                    '  printf "called\\n" >> "$BACKUP_SUDO_MARKER"\n'
                    "  return 0\n"
                    "}\n"
                    f'backup_run "$2" test {check} "$3"\n'
                )
                return subprocess.run(
                    [
                        "bash",
                        "-c",
                        script,
                        "backup-reader-test",
                        str(library),
                        str(access_path),
                        str(operand),
                    ],
                    text=True,
                    capture_output=True,
                    env={
                        **os.environ,
                        "BACKUP_SUDO_MARKER": str(marker),
                    },
                    check=False,
                )

            direct = run_check(readable, readable, "-f")
            self.assertEqual(direct.returncode, 0)
            self.assertFalse(marker.exists())

            try:
                privileged = run_check(
                    private_manifest, private_manifest, "-f"
                )
                self.assertEqual(privileged.returncode, 0)
                self.assertEqual(marker.read_text(), "called\n")
            finally:
                protected.chmod(0o700)
            marker.unlink()

            missing = public / "missing.json"
            rejected_missing = run_check(missing, missing, "-f")
            self.assertNotEqual(rejected_missing.returncode, 0)
            self.assertFalse(marker.exists())

            symlink = public / "manifest-link.json"
            symlink.symlink_to(readable)
            rejected_symlink = run_check(symlink, symlink, "! -L")
            self.assertNotEqual(rejected_symlink.returncode, 0)
            self.assertFalse(marker.exists())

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

    def test_failure_snapshot_precedes_cleanup_and_cleanup_continues(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            runner.owned = True
            runner.configs = [Path(directory) / "old-compose.json"]
            calls = []

            def failed_snapshot():
                calls.append("snapshot")
                raise OSError("fixture capture failure")

            def cleanup(*args, **kwargs):
                calls.append("cleanup")
                return subprocess.CompletedProcess(args, 0, "", "")

            runner.capture_failure_runtime_state = failed_snapshot
            runner.compose = cleanup
            temp_path = runner.temp
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(runner.finish("FAIL"), "FAIL")
            self.assertEqual(calls, ["snapshot", "cleanup"])
            self.assertFalse(temp_path.exists())
            summary = (Path(directory) / "summary.md").read_text()
            self.assertTrue(summary.startswith("FAIL"))
            self.assertIn("OSError", summary)

    def test_failure_logs_keep_initialize_code_private(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            runner.owned = True
            container_id = "a" * 64
            private_marker = "TEST-ONLY-" + "INITIALIZE-CODE"
            inspect_output = (
                "initialize\t"
                + container_id
                + "\tsha256:image\timage@sha256:config\texited\t1"
                + "\tfalse\t0\tnone\t0\t0\t{}\n"
            ).encode()
            responses = iter(
                [
                    subprocess.CompletedProcess(
                        [], 0, f"{container_id}\n".encode(), b""
                    ),
                    subprocess.CompletedProcess([], 0, inspect_output, b""),
                    subprocess.CompletedProcess(
                        [],
                        0,
                        f"First-login code: {private_marker}\n".encode(),
                        b"",
                    ),
                ]
            )
            with (
                patch(
                    "upgrade_test.subprocess.run", side_effect=responses
                ) as docker_run,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(runner.finish("FAIL"), "FAIL")
            self.assertIn("--no-trunc", docker_run.call_args_list[0].args[0])
            capture_dirs = list(
                runner.private_output.glob("runtime-failure-*")
            )
            self.assertEqual(len(capture_dirs), 1)
            self.assertEqual(capture_dirs[0].stat().st_mode & 0o777, 0o700)
            log = next(capture_dirs[0].glob("initialize.*.stdout.raw"))
            self.assertEqual(log.stat().st_mode & 0o777, 0o600)
            self.assertIn(private_marker, log.read_text())
            summary = (runner.output / "summary.md").read_text()
            self.assertNotIn(private_marker, summary)
            self.assertFalse((runner.output / "commands.log").exists())
            self.assertFalse(capture_dirs[0].is_relative_to(runner.output))
            public_manifest = next(
                runner.output.glob("runtime-failure-*.json")
            )
            self.assertNotIn(private_marker, public_manifest.read_text())

    def test_capture_keeps_created_and_inspect_failure_logs(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory) / "output")
            runner.project = "doc9-capture-unit"
            runner.owned = True
            app_id = "a" * 64
            init_id = "b" * 64
            migrate_id = "c" * 64
            shape_id = "d" * 64
            private_marker = "TEST-ONLY-" + "INITIALIZE-CODE"
            created = (
                "app\t"
                + app_id
                + "\tsha256:app\timage@app\tcreated\t0\tfalse\t0"
                + "\tnone\t0\t0\t{}\n"
            ).encode()
            migrated = (
                "migrate\t"
                + migrate_id
                + "\tsha256:migrate\timage@migrate\texited\t1"
                + "\tfalse\t0\tnone\t0\t0\t{}\n"
            ).encode()
            responses = iter(
                [
                    subprocess.CompletedProcess(
                        [],
                        0,
                        (
                            f"{app_id}\n{init_id}\n{migrate_id}\n"
                            f"{shape_id}\nshort-id\n"
                        ).encode(),
                        b"",
                    ),
                    subprocess.CompletedProcess([], 0, created, b""),
                    subprocess.CompletedProcess([], 0, b"app-log\n", b""),
                    subprocess.CompletedProcess(
                        [], 1, b"", b"inspect unavailable"
                    ),
                    subprocess.CompletedProcess(
                        [],
                        0,
                        f"First-login code: {private_marker}\n".encode(),
                        b"",
                    ),
                    subprocess.CompletedProcess([], 0, migrated, b""),
                    subprocess.CompletedProcess([], 0, b"migrate-log\n", b""),
                    subprocess.CompletedProcess(
                        [], 0, b"invalid inspect shape\n", b""
                    ),
                    subprocess.CompletedProcess([], 0, b"shape-log\n", b""),
                ]
            )
            with (
                patch(
                    "upgrade_test.subprocess.run", side_effect=responses
                ) as docker_run,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(runner.finish("FAIL"), "FAIL")
            capture_dir = next(runner.private_output.glob("runtime-failure-*"))
            manifest = json.loads((capture_dir / "manifest.json").read_text())
            self.assertEqual(manifest["container_count"], 4)
            self.assertEqual(manifest["invalid_container_id_count"], 1)
            self.assertEqual(manifest["capture_errors"], 3)
            services = {entry.get("service") for entry in manifest["services"]}
            self.assertEqual(services, {"app", "migrate", None})
            app = next(
                entry
                for entry in manifest["services"]
                if entry.get("service") == "app"
            )
            self.assertEqual(app["state"], "created")
            self.assertEqual(app["health"], "none")
            self.assertIn("--no-trunc", docker_run.call_args_list[0].args[0])
            raw_logs = [
                capture_dir / f"app.{app_id[:12]}.stdout.raw",
                capture_dir / f"container.{init_id[:12]}.stdout.raw",
                capture_dir / f"migrate.{migrate_id[:12]}.stdout.raw",
                capture_dir / f"container.{shape_id[:12]}.stdout.raw",
            ]
            for path in capture_dir.glob("*.raw"):
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(
                len([path for path in raw_logs if path.is_file()]), 4
            )
            initialize_log = next(
                capture_dir.glob(f"container.{init_id[:12]}.stdout.raw")
            )
            self.assertIn(private_marker, initialize_log.read_text())
            summary = (runner.output / "summary.md").read_text()
            self.assertNotIn(private_marker, summary)
            self.assertFalse((runner.output / "commands.log").exists())
            self.assertFalse(capture_dir.is_relative_to(runner.output))
            public_manifest = next(
                runner.output.glob("runtime-failure-*.json")
            )
            self.assertEqual(public_manifest.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(private_marker, public_manifest.read_text())

    def test_copy_image_check_restores_existing_expectation(self):
        with tempfile.TemporaryDirectory() as directory:
            runner = Runner(Path(directory))
            config = Path(directory) / "new.json"
            original_ref = "registry.example/app@sha256:" + "a" * 64
            target_ref = "registry.example/app@sha256:" + "b" * 64
            runner.expected_images[config] = original_ref
            observed = []

            def verify(config_path):
                observed.append(runner.expected_images[config_path])

            with patch.object(
                runner, "verify_running_image", side_effect=verify
            ):
                runner.verify_copy_image(config, target_ref)

            self.assertEqual(observed, [target_ref])
            self.assertEqual(runner.expected_images[config], original_ref)
            with (
                patch.object(
                    runner,
                    "verify_running_image",
                    side_effect=RuntimeError("synthetic image mismatch"),
                ),
                self.assertRaisesRegex(
                    RuntimeError, "synthetic image mismatch"
                ),
            ):
                runner.verify_copy_image(config, target_ref)
            self.assertEqual(runner.expected_images[config], original_ref)


if __name__ == "__main__":
    unittest.main()
