"""維護入口的故障注入：失敗不得停錯站、留空報告或掩蓋錯誤。"""

import ast
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "deploy"
LIBRARY = SCRIPTS / "restore-functions.sh"


class DeployScriptTests(unittest.TestCase):
    """以 child Bash 與隔離檔案驗證公開入口，不接觸 Docker daemon。"""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.project = self.root / "deployment"
        self.project.mkdir()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.calls = self.root / "calls"
        docker = self.bin / "docker"
        docker.write_text(
            '#!/bin/sh\nprintf "%s\\n" "$*" >> "$DEMO_COMMAND_LOG"\n'
            'printf "injected docker failure\\n" >&2\nexit 41\n'
        )
        docker.chmod(0o700)
        self.env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("INSPECTFLOW_", "COMPOSE_"))
        }
        self.env.update(
            PATH=str(self.bin) + os.pathsep + os.environ["PATH"],
            DEMO_COMMAND_LOG=str(self.calls),
        )

    def run_bash(self, body, *args):
        """所有故障限於本測試擁有的 child process。"""
        return subprocess.run(
            ["bash", "-c", body, "maintenance-test", str(LIBRARY), *args],
            cwd=self.project,
            env=self.env,
            text=True,
            capture_output=True,
            check=False,
        )

    def run_script(self, name, *args):
        return subprocess.run(
            [
                "bash",
                str(SCRIPTS / name),
                *args,
                "--project-dir",
                str(self.project),
            ],
            env=self.env,
            text=True,
            capture_output=True,
            check=False,
        )

    def fake_expired_sudo(self, success):
        """時間戳記只可由互動驗證建立，不能直接以 -n 偷跑。"""
        sudo = self.bin / "sudo"
        sudo.write_text(
            '#!/bin/sh\nprintf "sudo %s\\n" "$*" >> "$DEMO_COMMAND_LOG"\n'
            + 'if [ "$1" = -v ]; then exit '
            + ("0" if success else "77")
            + "; fi\nexit 78\n"
        )
        sudo.chmod(0o700)

    def test_authentication_is_requested_once_only_when_required(self):
        target = self.root / "proxy.conf"
        target.write_text("original")
        body = (
            'set -Eeuo pipefail; source "$1"; '
            'authenticate_maintenance_paths "" "$2"; '
            'authenticate_maintenance_paths "" "$2"'
        )
        self.fake_expired_sudo(False)
        direct = self.run_bash(body, str(target))
        self.assertEqual(direct.returncode, 0, direct.stderr)
        self.assertFalse(self.calls.exists())
        target.chmod(0o400)
        try:
            self.assertFalse(os.access(target, os.W_OK))
            failed = self.run_bash(body, str(target))
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn("需要 sudo", failed.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
            self.calls.unlink()
            self.fake_expired_sudo(True)
            passed = self.run_bash(body, str(target))
            self.assertEqual(passed.returncode, 0, passed.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
        finally:
            target.chmod(0o600)

    def test_backup_authentication_failure_precedes_any_stop(self):
        (self.project / ".env").write_text("")
        (self.project / "compose.yaml").write_text("services: {}")
        (self.project / "config").mkdir()
        save_root = self.root / "saves"
        save_root.mkdir()
        proxy = self.root / "proxy.conf"
        proxy.write_text("original")
        proxy.chmod(0o400)
        self.env.update(
            INSPECTFLOW_UPGRADE_SAVE_ROOT=str(save_root),
            INSPECTFLOW_UPGRADE_SAVE_PATH_FILE=str(self.root / "pointer"),
            INSPECTFLOW_NGINX_CONFIG_PATH=str(proxy),
        )
        self.fake_expired_sudo(False)
        try:
            result = self.run_script(
                "backup-before-upgrade.sh", "--ack-no-session"
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("需要 sudo", result.stderr)
            self.assertNotIn("不存在", result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
            self.assertEqual(list(save_root.iterdir()), [])
        finally:
            proxy.chmod(0o600)

    def test_protected_manifest_requires_authentication_before_reading(self):
        backup = self.root / "backups" / "selected"
        backup.mkdir(parents=True)
        manifest = backup / "manifest.json"
        manifest.write_text("{}")
        manifest.chmod(0)
        self.fake_expired_sudo(False)
        try:
            result = self.run_bash(
                'set -Eeuo pipefail; source "$1"; '
                'authenticate_maintenance_paths "$2"',
                str(backup),
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("需要 sudo", result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
        finally:
            manifest.chmod(0o600)

    def resume_fixture(self):
        """SAVE 使用自己的 Compose/.env；部署檔刻意無法解析。"""
        image = "demo@sha256:" + "a" * 64
        save = self.root / "save"
        save.mkdir()
        (save / "config").mkdir()
        (self.project / "config").mkdir()
        proxy = self.project / "proxy.conf"
        proxy.write_text("original")
        mount = {"type": "volume", "source": "original-data"}
        plan = {
            key: [mount]
            for key in (
                "app_data",
                "migrate_data",
                "initialize_data",
                "app_uploads",
            )
        }
        actual = [
            {"type": "volume", "target": "/data", "source": "original-data"}
        ]
        files = {
            ".env": "COMPOSE_FILE=compose.yaml\n",
            "compose.yaml": "services: {}\n",
            "upgrade-compose-files": "compose.yaml\tcompose.yaml\n",
            "upgrade-image-ref": image,
            "upgrade-proxy-config-path": str(proxy),
            "proxy.conf": "original",
            "upgrade-mount-plan": json.dumps(
                plan, sort_keys=True, separators=(",", ":")
            ),
            "upgrade-app-mounts": json.dumps(
                actual, sort_keys=True, separators=(",", ":")
            ),
        }
        for filename, value in files.items():
            (save / filename).write_text(value)
        (save / "SHA256SUMS").write_text(
            "".join(
                hashlib.sha256((save / filename).read_bytes()).hexdigest()
                + "  "
                + filename
                + "\n"
                for filename in files
            )
        )
        recovery = self.root / "recovery"
        recovery.mkdir()
        override = recovery / "image.yaml"
        override.write_text("original digest override")
        state = {
            "RECOVERY_PROJECT": str(self.project),
            "RECOVERY_OVERRIDE": str(override),
            "RECOVERY_IMAGE_REF": image,
            "RECOVERY_OVERRIDE_SHA": hashlib.sha256(
                override.read_bytes()
            ).hexdigest(),
            "RECOVERY_COMPOSE_FILES": "compose.yaml",
            "RECOVERY_SAVE": str(save),
            "RECOVERY_MIGRATION_STARTED": "0",
        }
        (self.project / ".inspectflow-upgrade-recovery.env").write_text(
            "".join(
                key + "=" + shlex.quote(value) + "\n"
                for key, value in state.items()
            )
        )
        (self.project / "compose.yaml").write_text("services: [broken\n")
        (self.project / ".env").write_text("COMPOSE_FILE=missing.yaml\n")
        config = {
            "services": {
                name: {
                    "volumes": [
                        dict(mount, target="/data"),
                        dict(mount, target="/uploads"),
                    ]
                }
                for name in ("app", "migrate", "initialize")
            }
        }
        config_path = self.root / "config.json"
        config_path.write_text(json.dumps(config))
        self.env.update(DEMO_IMAGE=image, DEMO_CONFIG=str(config_path))
        docker = self.bin / "docker"
        docker.write_text(
            "#!" + sys.executable + "\n"
            "import json, os, sys\n"
            "a=sys.argv[1:]\n"
            "with open(os.environ['DEMO_COMMAND_LOG'],'a') as f:\n"
            "    f.write(' '.join(a)+'\\n')\n"
            "if a[0]=='info': print('isolated daemon')\n"
            "elif a[0]=='inspect':\n"
            "    print(json.dumps([{'Type':'volume','Destination':'/data',"
            "'Name':os.environ.get('DEMO_RUNTIME_VOLUME','original-data')}]))"
            "\n"
            "elif '--images' in a: print(os.environ['DEMO_IMAGE'])\n"
            "elif 'config' in a: print(open(os.environ['DEMO_CONFIG']).read())"
            "\n"
            "elif 'ps' in a: print('original-app')\n"
        )
        docker.chmod(0o700)
        return save, config_path

    def test_resume_uses_saved_files_and_checks_configured_mounts(self):
        save, config_path = self.resume_fixture()
        config = json.loads(config_path.read_text())
        for service in config["services"].values():
            service["volumes"][0]["source"] = "wrong-data"
        config_path.write_text(json.dumps(config))
        failed = self.run_script("backup-before-upgrade.sh", "--resume")
        self.assertEqual(failed.returncode, 2, failed.stderr)
        self.assertIn("資料掛載與停站前不同", failed.stderr)
        self.assertNotIn(" up ", self.calls.read_text())
        self.assertNotIn("已恢復", failed.stdout)
        for service in config["services"].values():
            service["volumes"][0]["source"] = "original-data"
        config_path.write_text(json.dumps(config))
        passed = self.run_script("backup-before-upgrade.sh", "--resume")
        self.assertEqual(passed.returncode, 0, passed.stderr)
        self.assertIn(str(save / "compose.yaml"), self.calls.read_text())
        self.assertIn(".inspectflow-saved-env.", self.calls.read_text())
        for filename in (".env", "compose.yaml"):
            self.assertEqual(
                (self.project / filename).read_bytes(),
                (save / filename).read_bytes(),
            )
        self.assertIn("已恢復", passed.stdout)

    def test_resume_runtime_mount_mismatch_never_reports_restored(self):
        self.resume_fixture()
        self.env["DEMO_RUNTIME_VOLUME"] = "wrong-runtime-data"
        failed = self.run_script("backup-before-upgrade.sh", "--resume")
        self.assertEqual(failed.returncode, 2, failed.stderr)
        self.assertIn("執行中資料掛載與停站前不同", failed.stderr)
        self.assertNotIn("已恢復", failed.stdout)
        self.assertTrue(
            (self.project / ".inspectflow-upgrade-recovery.env").exists()
        )

    def activation_fixture(self):
        """一般還原已完成但沒有 SAVE；Docker 回應限定於隔離夾具。"""
        target = self.project / "restore-target"
        for directory in (
            target / "data",
            target / "uploads",
            self.project / "restore-tmp",
            self.root / "backups",
        ):
            directory.mkdir(parents=True)
        image = "demo@sha256:" + "a" * 64
        name = "inspectflow-backup-20261231T040000Z"
        state = {
            "RESTORE_SELECTION_FORMAT": "1",
            "RESTORE_PURPOSE": "other",
            "RESTORE_STAGE": "complete",
            "RESTORE_ACTIVE": "0",
            "INSPECTFLOW_RESTORE_TARGET": str(target),
            "INSPECTFLOW_RESTORE_TEMP": str(self.project / "restore-tmp"),
            "INSPECTFLOW_RESTORE_BACKUPS": str(self.root / "backups"),
            "INSPECTFLOW_RESTORE_TOOL_IMAGE": image,
            "INSPECTFLOW_UPGRADE_SAVE_PATH_FILE": str(self.root / "absent"),
            "SAVE": "",
            "SAVED_IMAGE_REF": "",
            "NAME": name,
            "BACKUP_DIR": str(self.root / "backups" / name),
            "BACKUP_VERSION": "0.8.0",
            "BACKUP_CREATED_AT": "fixture",
            "RESTORE_ALLOW": "",
        }
        state_path = self.project / ".inspectflow-restore-state.env"
        state_path.write_text(
            "".join(
                key + "=" + shlex.quote(value) + "\n"
                for key, value in state.items()
            )
        )
        (self.project / ".env").write_text("DEMO_VALUE=preserved\n")
        for file in ("compose.yaml", "compose.restore-layout.yaml"):
            (self.project / file).write_text("services: {}\n")
        mounts = [
            {
                "type": "bind",
                "source": str(target / path),
                "target": "/" + path,
            }
            for path in ("data", "uploads")
        ]
        config = {
            "name": "demo",
            "services": {
                service: {"image": image, "volumes": mounts}
                for service in ("app", "migrate", "initialize")
            },
        }
        config_path = self.root / "activation.json"
        config_path.write_text(json.dumps(config))
        self.env["DEMO_ACTIVATION_CONFIG"] = str(config_path)
        docker = self.bin / "docker"
        docker.write_text(
            "#!" + sys.executable + "\n"
            "import json, os, pathlib, sys\n"
            "a=sys.argv[1:]\n"
            "with open(os.environ['DEMO_COMMAND_LOG'],'a') as f:\n"
            "    f.write(json.dumps(a)+'\\n')\n"
            "c=json.loads(pathlib.Path(os.environ['DEMO_ACTIVATION_CONFIG'])"
            ".read_text())\n"
            "fault=os.environ.get('DEMO_FAIL_VALIDATION_ONCE')\n"
            "if fault and 'app.cli.validate_deployment_config' in a "
            "and not pathlib.Path(fault).exists():\n"
            "    pathlib.Path(fault).touch(); sys.exit(43)\n"
            "if a[:2]==['image','inspect']: print('demo-image-id')\n"
            "elif a[0]=='info': print('isolated daemon')\n"
            "elif a[0]=='inspect':\n"
            "    if '{{.Image}}' in a: print('demo-image-id')\n"
            "    else: print(json.dumps([{'Type':m['type'],"
            "'Destination':m['target'],'Source':m['source']} "
            "for m in c['services']['app']['volumes']]))\n"
            "elif 'config' in a: print(json.dumps(c))\n"
            "elif 'ps' in a: print('demo-app')\n"
            "elif 'app.cli.integrity_report' in a: "
            'print(\'{"tables":{"demo":1}}\')\n'
        )
        docker.chmod(0o700)
        return state_path

    def test_other_activation_without_save_succeeds_and_verifies(self):
        state = self.activation_fixture()
        result = self.run_script("upgrade-site.sh", "activate-target")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("RESTORE_ACTIVE=1", state.read_text())
        self.assertEqual(
            json.loads((self.project / "after-restore.json").read_text()),
            {"tables": {"demo": 1}},
        )
        verified = self.run_script("upgrade-site.sh", "verify")
        self.assertEqual(verified.returncode, 0, verified.stderr)

    def test_other_activation_preserves_custom_compose_priority(self):
        self.activation_fixture()
        (self.project / ".env").write_text("COMPOSE_FILE=from-dotenv.yaml\n")
        self.env["COMPOSE_FILE"] = "custom.yaml:network.yaml"
        result = self.run_script("upgrade-site.sh", "activate-target")
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = (
            "COMPOSE_FILE=custom.yaml:network.yaml:"
            "compose.restore-layout.yaml:compose.target-image.yaml"
        )
        self.assertIn(expected, (self.project / ".env").read_text())
        self.assertNotIn("from-dotenv", self.calls.read_text())

    def test_other_activation_reentry_deduplicates_dotenv_overlays(self):
        self.activation_fixture()
        (self.project / ".env").write_text(
            "COMPOSE_FILE=site.yaml:proxy.yaml\n"
        )
        for _ in range(2):
            result = self.run_script("upgrade-site.sh", "activate-target")
            self.assertEqual(result.returncode, 0, result.stderr)
            text = (self.project / ".env").read_text()
            self.assertIn("COMPOSE_FILE=site.yaml:proxy.yaml:", text)
            for name in (
                "compose.restore-layout.yaml",
                "compose.target-image.yaml",
            ):
                self.assertEqual(text.count(name), 1)

    def test_other_activation_failure_prints_reentry_and_can_retry(self):
        state = self.activation_fixture()
        self.env["DEMO_FAIL_VALIDATION_ONCE"] = str(self.root / "failed-once")
        failed = self.run_script("upgrade-site.sh", "activate-target")
        self.assertEqual(failed.returncode, 43, failed.stderr)
        self.assertIn("activate-target --project-dir", failed.stderr)
        self.assertNotIn("--resume", failed.stderr)
        self.assertIn("RESTORE_ACTIVE=0", state.read_text())
        retry = self.run_script("upgrade-site.sh", "activate-target")
        self.assertEqual(retry.returncode, 0, retry.stderr)
        self.assertIn("RESTORE_ACTIVE=1", state.read_text())
        for name in (
            "compose.restore-layout.yaml",
            "compose.target-image.yaml",
        ):
            self.assertEqual(
                (self.project / ".env").read_text().count(name), 1
            )

    def test_persist_compose_default_and_upgrade_save_boundary(self):
        (self.project / ".env").write_text("")
        (self.project / "compose.override.yaml").write_text("services: {}")
        result = self.run_bash(
            'set -Eeuo pipefail; source "$1"; RESTORE_PURPOSE=other; '
            "SAVE=; persist_compose_files compose.restore-layout.yaml"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(
            "COMPOSE_FILE=compose.yaml:compose.override.yaml:"
            "compose.restore-layout.yaml",
            (self.project / ".env").read_text(),
        )
        before = (self.project / ".env").read_bytes()
        missing = self.run_bash(
            'set -Eeuo pipefail; source "$1"; '
            "RESTORE_PURPOSE=upgrade-copy; SAVE=; "
            "persist_compose_files compose.restore-layout.yaml"
        )
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("SAVE", missing.stderr)
        self.assertEqual((self.project / ".env").read_bytes(), before)
        save = self.root / "saved"
        save.mkdir()
        (save / "upgrade-compose-files").write_text(
            "saved-first.yaml\tfirst.yaml\nsaved-last.yaml\tlast.yaml\n"
        )
        kept = self.run_bash(
            'set -Eeuo pipefail; source "$1"; '
            'RESTORE_PURPOSE=upgrade-copy; SAVE="$2"; '
            "persist_compose_files compose.restore-layout.yaml",
            str(save),
        )
        self.assertEqual(kept.returncode, 0, kept.stderr)
        self.assertIn(
            "COMPOSE_FILE=saved-first.yaml:saved-last.yaml:"
            "compose.restore-layout.yaml",
            (self.project / ".env").read_text(),
        )

    def test_managed_overlay_transitions_keep_user_order(self):
        save = self.root / "transition-save"
        save.mkdir()
        cases = (
            (
                "upgrade-other",
                "other",
                "compose.yaml:compose.restore-layout.yaml:"
                "compose.upgrade-image.yaml:user.yaml",
                "compose.target-image.yaml",
            ),
            (
                "other-upgrade",
                "upgrade-copy",
                "compose.yaml:compose.target-image.yaml:user.yaml:"
                "compose.restore-layout.yaml",
                "compose.upgrade-image.yaml",
            ),
        )
        for label, purpose, original, image in cases:
            with self.subTest(label=label):
                mapping = "".join(
                    name + "\tcopy.yaml\n" for name in original.split(":")
                )
                (save / "upgrade-compose-files").write_text(mapping)
                (self.project / ".env").write_text("")
                result = self.run_bash(
                    'set -Eeuo pipefail; source "$1"; '
                    'RESTORE_PURPOSE="$2"; SAVE="$3"; COMPOSE_FILE="$4"; '
                    'persist_compose_files compose.restore-layout.yaml "$5"',
                    purpose,
                    str(save),
                    original,
                    image,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(
                    (self.project / ".env").read_text(),
                    "COMPOSE_FILE=compose.yaml:user.yaml:"
                    "compose.restore-layout.yaml:" + image + "\n",
                )
                self.assertEqual(
                    (save / "upgrade-compose-files").read_text(), mapping
                )
        result = self.run_bash(
            'set -Eeuo pipefail; source "$1"; '
            'RESTORE_PURPOSE=upgrade-copy; SAVE="$2"; '
            "persist_compose_files compose.restore-layout.yaml "
            "compose.upgrade-image.yaml; RESTORE_PURPOSE=other; "
            "persist_compose_files compose.restore-layout.yaml "
            "compose.target-image.yaml",
            str(save),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            (self.project / ".env").read_text(),
            "COMPOSE_FILE=compose.yaml:user.yaml:"
            "compose.restore-layout.yaml:compose.target-image.yaml\n",
        )

    def test_rollback_keeps_saved_target_overlay_and_exact_file_order(self):
        save, _ = self.resume_fixture()
        original = "COMPOSE_FILE=compose.yaml:compose.target-image.yaml\n"
        (save / ".env").write_text(original)
        (save / "target.yaml").write_text("services: {app: {image: original}}")
        mapping = (
            "compose.yaml\tcompose.yaml\n"
            "compose.target-image.yaml\ttarget.yaml\n"
        )
        (save / "upgrade-compose-files").write_text(mapping)
        files = [
            p for p in save.iterdir() if p.is_file() and p.name != "SHA256SUMS"
        ]
        (save / "SHA256SUMS").write_text(
            "".join(
                hashlib.sha256(p.read_bytes()).hexdigest()
                + "  "
                + p.name
                + "\n"
                for p in files
            )
        )
        result = self.run_bash(
            'set -Eeuo pipefail; source "$1"; SAVE="$2"; '
            "RESTORE_PURPOSE=upgrade-copy; "
            "persist_compose_files compose.restore-layout.yaml "
            "compose.upgrade-image.yaml; restore_saved_deployment_files",
            str(save),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.project / ".env").read_text(), original)
        self.assertEqual((save / "upgrade-compose-files").read_text(), mapping)
        self.assertEqual(
            (self.project / "compose.target-image.yaml").read_bytes(),
            (save / "target.yaml").read_bytes(),
        )

    def test_old_other_backup_requires_explicit_reset_in_retry_command(self):
        state = self.activation_fixture()
        state.write_text(
            state.read_text().replace(
                "BACKUP_VERSION=0.8.0", "BACKUP_VERSION=0.7.7"
            )
        )
        before = state.read_bytes()
        result = self.run_script("upgrade-site.sh", "activate-target")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(
            "activate-target --allow-domain-reset --project-dir", result.stderr
        )
        self.assertIn("會清空", result.stderr)
        self.assertEqual(state.read_bytes(), before)
        self.assertFalse(self.calls.exists())

    def test_other_verify_failure_never_suggests_backup_resume(self):
        self.activation_fixture()
        docker = self.bin / "docker"
        docker.write_text(
            docker.read_text().replace(
                "if '{{.Image}}' in a: print('demo-image-id')",
                "if '{{.Image}}' in a: print('wrong-image-id')",
            )
        )
        result = self.run_script("upgrade-site.sh", "verify")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("verify --project-dir", result.stderr)
        self.assertNotIn("--resume", result.stderr)
        self.assertNotIn("backup-before-upgrade.sh", result.stderr)

    def test_atomic_reports_preserve_previous_and_remove_temporary(self):
        body = (
            'set -Eeuo pipefail; source "$1"; atomic_report "$2" "$3" -c "$4"'
        )
        for name in (
            "baseline.json",
            "migrated.json",
            "after.json",
            "back.json",
        ):
            path = self.project / name
            previous = b'{"previous": true}\n'
            for code in (
                "print('{partial'); raise SystemExit(17)",
                "pass",
                "print('{invalid')",
            ):
                with self.subTest(name=name, failure=code):
                    path.write_bytes(previous)
                    result = self.run_bash(
                        body, str(path), sys.executable, code
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(path.read_bytes(), previous)
                    self.assertEqual(
                        list(self.project.glob(name + ".tmp.*")), []
                    )
            result = self.run_bash(
                body, str(path), sys.executable, "print('{\"ok\": true}')"
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(path.read_text()), {"ok": True})
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        absent = self.project / "new.json"
        failed = self.run_bash(
            body, str(absent), sys.executable, "raise SystemExit(17)"
        )
        self.assertNotEqual(failed.returncode, 0)
        self.assertFalse(absent.exists())

    def test_missing_backup_root_creates_no_restore_directories(self):
        result = self.run_script("select-restore.sh", "--new")
        self.assertEqual(result.returncode, 2)
        self.assertIn("export INSPECTFLOW_RESTORE_BACKUPS=", result.stderr)
        self.assertIn("--new", result.stderr)
        self.assertNotIn("--reuse", result.stderr)
        self.assertEqual(list(self.project.glob("restore-target.*")), [])
        self.assertEqual(list(self.project.glob("restore-tmp.*")), [])
        self.assertFalse(self.calls.exists())

    def test_existing_restore_state_keeps_reuse_recovery_hint(self):
        state = self.project / ".inspectflow-restore-state.env"
        state.write_text("RESTORE_SELECTION_FORMAT=1\n")
        result = self.run_script("select-restore.sh", "--reuse")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--reuse", result.stderr)
        self.assertIn("缺少必要欄位", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_removed_routes_and_unselected_rollback_never_stop_site(self):
        for script, args in (
            ("upgrade-site.sh", ("upgrade", "image@sha256:" + "a" * 64)),
            ("select-restore.sh", ("--new", "--upgrade-return", "unused")),
            ("upgrade-site.sh", ("rollback",)),
            ("return-to-old-site.sh", ()),
        ):
            with self.subTest(script=script, args=args):
                result = self.run_script(script, *args)
                self.assertEqual(result.returncode, 2)
                self.assertFalse(self.calls.exists())
                if not args or args == ("rollback",):
                    self.assertIn("尚未建立複本", result.stderr)
                    self.assertIn("--resume", result.stderr)

    def test_running_report_count_must_be_zero(self):
        for count, expected in (("0", 0), ("1", 2), ("invalid", 1)):
            result = self.run_bash(
                'set -Eeuo pipefail; source "$1"; '
                'DEMO_REPORT_COUNT="$2"; '
                'compose_base() { printf "%s\\n" "$DEMO_REPORT_COUNT"; }; '
                "require_no_running_reports",
                count,
            )
            self.assertEqual(result.returncode, expected, result.stderr)

    def test_unwritable_save_root_stops_with_owner_repair_command(self):
        root = self.root / "snapshots"
        root.mkdir(mode=0o500)
        try:
            self.assertFalse(os.access(root, os.W_OK))
            result = self.run_bash(
                'source "$1"; ensure_save_root "$2"', str(root)
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("sudo chown", result.stderr)
            self.assertIn("尚未停站", result.stderr)
            self.assertEqual(root.stat().st_mode & 0o777, 0o500)
        finally:
            root.chmod(0o700)

    def test_restricted_deployment_writes_use_noninteractive_sudo(self):
        source = self.root / "source"
        source.write_text("snapshot")
        parent = self.root / "restricted"
        parent.mkdir()
        target = parent / "target"
        target.write_text("existing")
        parent.chmod(0o500)
        try:
            self.assertFalse(os.access(parent, os.W_OK))
            for operation in (
                'operator_run "$3" true',
                'operator_install "$2" "$3"',
            ):
                result = self.run_bash(
                    'source "$1"; sudo() { printf "%s" "$1" >&2; '
                    "return 77; }; " + operation,
                    str(source),
                    str(target),
                )
                self.assertEqual(result.returncode, 77)
                self.assertEqual(result.stderr, "-n")
                self.assertEqual(target.read_text(), "existing")
        finally:
            parent.chmod(0o700)

    def test_repeat_restore_preserves_file_metadata_and_skips_equal(self):
        source = self.root / "snapshot"
        source.write_text("original")
        target = self.project / "proxy.conf"
        target.write_text("changed")
        target.chmod(0o644)
        before = target.stat()
        body = 'source "$1"; operator_install "$2" "$3"'
        first = self.run_bash(body, str(source), str(target))
        self.assertEqual(first.returncode, 0, first.stderr)
        current = target.stat()
        self.assertEqual(target.read_text(), "original")
        self.assertEqual(
            (current.st_uid, current.st_gid, current.st_mode & 0o7777),
            (before.st_uid, before.st_gid, 0o644),
        )
        second = self.run_bash(body, str(source), str(target))
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(target.stat().st_ino, current.st_ino)
        self.assertEqual(target.stat().st_mtime_ns, current.st_mtime_ns)

    def test_repeat_restore_env_and_missing_file_use_private_mode(self):
        source = self.root / "snapshot"
        source.write_text("DEMO=value\n")
        for name in (".env", "new-proxy.conf"):
            with self.subTest(name=name):
                target = self.project / name
                if name == ".env":
                    target.write_text("DEMO=old\n")
                    target.chmod(0o600)
                result = self.run_bash(
                    'source "$1"; operator_install "$2" "$3"',
                    str(source),
                    str(target),
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(target.stat().st_mode & 0o777, 0o600)

    def test_repeat_restore_parent_requires_authentication_and_sudo(self):
        parent = self.root / "restricted"
        parent.mkdir()
        target = parent / "proxy.conf"
        target.write_text("legacy owner mode")
        target.chmod(0o600)
        source = self.root / "snapshot"
        source.write_text("original")
        self.fake_expired_sudo(True)
        parent.chmod(0o500)
        try:
            self.assertTrue(os.access(target, os.W_OK))
            self.assertFalse(os.access(parent, os.W_OK))
            result = self.run_bash(
                'source "$1"; authenticate_maintenance_paths "" "$2"',
                str(target),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
            for action in (
                'operator_install "$2" "$3"',
                'operator_run "$3" true',
            ):
                result = self.run_bash(
                    'source "$1"; sudo() { printf "%s" "$1" >&2; '
                    "return 77; }; " + action,
                    str(source),
                    str(target),
                )
                self.assertEqual(result.returncode, 77, result.stderr)
                self.assertEqual(result.stderr, "-n")
                self.assertEqual(target.read_text(), "legacy owner mode")
        finally:
            parent.chmod(0o700)

    def test_repeat_restore_config_authenticates_before_stop(self):
        save, _ = self.resume_fixture()
        config = self.project / "config"
        secret = config / "unreadable"
        secret.write_text("original")
        secret.chmod(0o000)
        self.fake_expired_sudo(False)
        try:
            result = self.run_bash(
                'source "$1"; SAVE="$2"; '
                'authenticate_saved_deployment_files "$3"',
                str(save),
                str(self.project / "proxy.conf"),
            )
            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertIn("尚未執行停站", result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
        finally:
            secret.chmod(0o600)

    def test_repeat_restore_config_preserves_existing_metadata(self):
        source = self.root / "snapshot"
        source.mkdir(mode=0o700)
        (source / "config.toml").write_text("original")
        (source / "config.toml").chmod(0o600)
        target = self.project / "config"
        target.mkdir(mode=0o750)
        (target / "config.toml").write_text("changed")
        (target / "config.toml").chmod(0o644)
        before = (target / "config.toml").stat()
        body = 'source "$1"; operator_copy "$2" "$3"'
        first = self.run_bash(body, str(source), str(target))
        self.assertEqual(first.returncode, 0, first.stderr)
        restored = target / "config.toml"
        self.assertEqual(restored.read_text(), "original")
        self.assertEqual(target.stat().st_mode & 0o777, 0o750)
        self.assertEqual(
            (
                restored.stat().st_uid,
                restored.stat().st_gid,
                restored.stat().st_mode & 0o777,
            ),
            (before.st_uid, before.st_gid, 0o644),
        )
        inode = restored.stat().st_ino
        second = self.run_bash(body, str(source), str(target))
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(restored.stat().st_ino, inode)

    def test_repeat_restore_failed_rename_keeps_original_then_retries(self):
        wrapper = self.bin / "python3"
        wrapper.write_text(
            "#!" + sys.executable + "\n"
            "import os, pathlib, sys\n"
            "i=sys.argv.index('-c'); code=sys.argv[i+1]; "
            "sys.argv=['-c', *sys.argv[i+2:]]\n"
            "original=os.replace; failed=False\n"
            "def replace(source, target):\n"
            "    global failed\n"
            "    if str(target)==os.environ['DEMO_FAIL_REPLACE'] "
            "and not failed:\n"
            "        failed=True; raise OSError('injected rename failure')\n"
            "    return original(source, target)\n"
            "os.replace=replace\n"
            "exec(compile(code, '<restore-test>', 'exec'))\n"
        )
        wrapper.chmod(0o700)
        for directory in (False, True):
            with self.subTest(directory=directory):
                source = self.root / ("tree" if directory else "file")
                target = self.project / source.name
                if directory:
                    source.mkdir()
                    target.mkdir()
                    source_file = source / "config.toml"
                    target_file = target / "config.toml"
                else:
                    source_file, target_file = source, target
                source_file.write_text("snapshot")
                target_file.write_text("original")
                target_file.chmod(0o644)
                self.env["DEMO_FAIL_REPLACE"] = str(target.resolve())
                action = "operator_copy" if directory else "operator_install"
                body = 'source "$1"; ' + action + ' "$2" "$3"'
                result = self.run_bash(body, str(source), str(target))
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(target_file.read_text(), "original")
                self.assertEqual(target_file.stat().st_mode & 0o777, 0o644)
                self.assertFalse(list(self.project.glob(".*.restore.*")))
                wrapper.rename(self.bin / "disabled-python3")
                retried = self.run_bash(body, str(source), str(target))
                self.assertEqual(retried.returncode, 0, retried.stderr)
                self.assertEqual(target_file.read_text(), "snapshot")
                (self.bin / "disabled-python3").rename(wrapper)

    def complete_upgrade_fixture(self):
        """完整複本與 SAVE manifest，避免 verify 在缺前提時提早失敗。"""
        self.activation_fixture()
        save, _ = self.resume_fixture()
        image = self.env["DEMO_IMAGE"]
        name = "inspectflow-backup-20261231T040000Z-keep"
        backups = self.root / "backups"
        backup = backups / name
        backup.mkdir()
        (backup / "manifest.json").write_text(
            json.dumps(
                {
                    "name": name,
                    "created_at": "fixture",
                    "app": {"version": "0.7.7"},
                    "image": {"name": "demo", "digest": "sha256:" + "a" * 64},
                }
            )
        )
        for key, value in {
            "upgrade-backup-root": str(backups),
            "upgrade-backup-name": name,
            "upgrade-backup-version": "0.7.7",
        }.items():
            (save / key).write_text(value)
        (save / "SHA256SUMS").write_text(
            "".join(
                hashlib.sha256(path.read_bytes()).hexdigest()
                + "  "
                + path.name
                + "\n"
                for path in sorted(save.iterdir())
                if path.is_file() and path.name != "SHA256SUMS"
            )
        )
        pointer = self.root / "pointer"
        pointer.write_text(str(save))
        self.env["INSPECTFLOW_UPGRADE_SAVE_PATH_FILE"] = str(pointer)
        state_path = self.project / ".inspectflow-restore-state.env"
        state = {
            key: shlex.split(value)[0]
            for line in state_path.read_text().splitlines()
            for key, _, value in [line.partition("=")]
        }
        state.update(
            {
                "RESTORE_PURPOSE": "upgrade-copy",
                "SAVE": str(save),
                "SAVED_IMAGE_REF": image,
                "NAME": name,
                "BACKUP_DIR": str(backup),
                "BACKUP_VERSION": "0.7.7",
                "INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF": image,
                "INSPECTFLOW_UPGRADE_SAVE_PATH_FILE": str(pointer),
            }
        )
        state_path.write_text(
            "".join(
                key + "=" + shlex.quote(value) + "\n"
                for key, value in state.items()
            )
        )
        (self.project / "baseline.json").write_text("{}")

    def test_repeat_restore_verify_after_migration_prints_rollback(self):
        self.complete_upgrade_fixture()
        recovery = self.project / ".inspectflow-upgrade-recovery.env"
        recovery.write_text(
            recovery.read_text().replace(
                "RECOVERY_MIGRATION_STARTED=0", "RECOVERY_MIGRATION_STARTED=1"
            )
        )
        (self.bin / "docker").write_text(
            '#!/bin/sh\nprintf "%s\\n" "$*" > "$DEMO_COMMAND_LOG"\n'
            'echo "injected verify failure" >&2\nexit 41\n'
        )
        result = self.run_script("upgrade-site.sh", "verify")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("injected verify failure", result.stderr)
        self.assertIn("config --format json", self.calls.read_text())
        self.assertIn("rollback --project-dir", result.stderr)
        self.assertNotIn("--resume", result.stderr)

    def test_path_contract_prepare_authenticates_before_migration_marker(self):
        self.complete_upgrade_fixture()
        parent = self.root / "restricted-env"
        parent.mkdir()
        real = parent / "env"
        (self.project / ".env").rename(real)
        (self.project / ".env").symlink_to(real)
        parent.chmod(0o500)
        self.fake_expired_sudo(False)
        try:
            result = self.run_script(
                "upgrade-site.sh",
                "prepare-copy",
                self.env["DEMO_IMAGE"],
                "--allow-domain-reset",
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("需要 sudo", result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
            recovery = self.project / ".inspectflow-upgrade-recovery.env"
            self.assertIn("RECOVERY_MIGRATION_STARTED=0", recovery.read_text())
        finally:
            parent.chmod(0o700)

    def test_repeat_restore_other_rollback_points_to_general_restore(self):
        self.activation_fixture()
        result = self.run_script("upgrade-site.sh", "rollback")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn("一般還原", result.stderr)
        self.assertIn("activate-target", result.stderr)
        self.assertNotIn("--resume", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_missing_jq_stops_before_docker_or_save_creation(self):
        for command in ("bash", "dirname"):
            resolved = shutil.which(command)
            self.assertIsNotNone(resolved)
            (self.bin / command).symlink_to(resolved)
        self.env["PATH"] = str(self.bin)
        result = self.run_script(
            "backup-before-upgrade.sh", "--ack-no-session"
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("缺少 jq", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_baseline_function_failure_prints_resume_and_keeps_report(self):
        save = self.root / "save"
        save.mkdir()
        backups = self.root / "backups"
        name = "inspectflow-backup-20261230T120000Z-keep"
        backup = backups / name
        backup.mkdir(parents=True)
        image = "inspect-flow@sha256:" + "a" * 64
        (backup / "manifest.json").write_text(
            json.dumps(
                {
                    "name": name,
                    "created_at": "2026-12-30T12:00:00Z",
                    "app": {"version": "0.7.7"},
                    "image": {
                        "name": "inspect-flow",
                        "digest": "sha256:" + "a" * 64,
                    },
                }
            )
        )
        proxy = self.root / "proxy.conf"
        proxy.write_text("original")
        files = {
            "upgrade-proxy-config-path": str(proxy),
            ".env": "COMPOSE_FILE=compose.yaml\n",
            "compose.yaml": "services: {}\n",
            "upgrade-compose-files": "compose.yaml\tcompose.yaml\n",
            "upgrade-backup-name": name,
            "upgrade-backup-version": "0.7.7",
            "upgrade-image-ref": image,
            "upgrade-backup-root": str(backups),
        }
        for filename, value in files.items():
            (save / filename).write_text(value)
        (save / "SHA256SUMS").write_text(
            "".join(
                hashlib.sha256((save / filename).read_bytes()).hexdigest()
                + "  "
                + filename
                + "\n"
                for filename in files
            )
        )
        pointer = self.root / "pointer"
        pointer.write_text(str(save))
        self.env["INSPECTFLOW_UPGRADE_SAVE_PATH_FILE"] = str(pointer)
        previous = b'{"previous": true}\n'
        baseline = self.project / "baseline.json"
        baseline.write_bytes(previous)
        result = self.run_script("upgrade-site.sh", "baseline")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("維護操作 baseline 失敗", result.stderr)
        self.assertIn("backup-before-upgrade.sh", result.stderr)
        self.assertIn("--resume", result.stderr)
        self.assertEqual(baseline.read_bytes(), previous)
        self.assertIn("app.cli.integrity_report", self.calls.read_text())

    def test_path_contract_symlink_files_keep_links_and_real_metadata(self):
        snapshot = self.root / "snapshot"
        snapshot.write_bytes(b"saved\n")
        for name in (".env", "compose.yaml", "proxy.conf"):
            with self.subTest(name=name):
                real = self.root / ("real-" + name)
                real.write_bytes(b"changed\n")
                real.chmod(0o640)
                link = self.project / name
                link.symlink_to(real)
                inode = link.lstat().st_ino
                result = self.run_bash(
                    'source "$1"; operator_install "$2" "$3"',
                    str(snapshot),
                    str(link),
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(link.is_symlink())
                self.assertEqual(link.lstat().st_ino, inode)
                self.assertEqual(real.read_bytes(), b"saved\n")
                self.assertEqual(real.stat().st_mode & 0o777, 0o640)

    def test_path_contract_invalid_links_fail_during_probe(self):
        source = self.root / "snapshot"
        source.write_text("saved")
        for kind in ("broken", "directory", "loop"):
            with self.subTest(kind=kind):
                link = self.project / kind
                destination = self.root / ("destination-" + kind)
                if kind == "directory":
                    destination.mkdir()
                if kind == "loop":
                    destination.symlink_to(link)
                link.symlink_to(destination)
                result = self.run_bash(
                    'source "$1"; operator_restore "$2" "$3" file probe',
                    str(source),
                    str(link),
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertRegex(result.stderr, "捷徑|一般檔案")
                self.assertTrue(link.is_symlink())
                self.assertFalse(self.calls.exists())

    def test_path_contract_backup_blocks_config_link_before_docker(self):
        (self.project / ".env").write_text("fixture")
        (self.project / "compose.yaml").write_text("services: {}")
        real = self.root / "config"
        real.mkdir()
        (self.project / "config").symlink_to(real)
        result = self.run_script(
            "backup-before-upgrade.sh", "--ack-no-session"
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("config", result.stderr)
        self.assertIn("捷徑", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_path_contract_env_never_widens_owner_or_group(self):
        source = self.root / "snapshot"
        source.write_text("new")
        env = self.project / ".env"
        for mode in (0o400, 0o440, 0o640, 0o644):
            with self.subTest(mode=oct(mode)):
                if env.exists():
                    env.chmod(0o600)
                env.write_text("old")
                env.chmod(mode)
                result = self.run_bash(
                    'source "$1"; operator_install "$2" "$3"',
                    str(source),
                    str(env),
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(env.stat().st_mode & 0o777, mode & 0o770)
                self.assertEqual(env.read_text(), "new")

    def test_path_contract_env_bytes_and_newlines_are_unchanged(self):
        env = self.project / ".env"
        before = b"# \xff untouched\r\nOTHER = raw\nKEY=old\r\nTAIL=no-newline"
        env.write_bytes(before)
        env.chmod(0o400)
        result = self.run_bash('source "$1"; set_env_key KEY updated')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            env.read_bytes(), before.replace(b"KEY=old", b"KEY=updated")
        )
        self.assertEqual(env.stat().st_mode & 0o777, 0o400)

    def test_path_contract_read_does_not_require_parent_write(self):
        parent = self.root / "read-only"
        parent.mkdir()
        real = parent / "env"
        real.write_bytes(b"readable\xff\r\n")
        real.chmod(0o400)
        parent.chmod(0o500)
        try:
            result = subprocess.run(
                [
                    "bash",
                    "-c",
                    'source "$1"; operator_read "$2"',
                    "fixture",
                    str(LIBRARY),
                    str(real),
                ],
                env=self.env,
                capture_output=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, b"readable\xff\r\n")
            self.assertFalse(self.calls.exists())
        finally:
            parent.chmod(0o700)

    def test_path_contract_link_parent_can_be_readonly(self):
        parent = self.project / "enabled"
        parent.mkdir()
        real = self.root / "real"
        real.write_text("old")
        real.chmod(0o644)
        link = parent / "config"
        link.symlink_to(real)
        source = self.root / "snapshot"
        source.write_text("new")
        parent.chmod(0o500)
        try:
            result = self.run_bash(
                'source "$1"; operator_install "$2" "$3"',
                str(source),
                str(link),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(link.is_symlink())
            self.assertEqual(real.read_text(), "new")
            self.assertFalse(self.calls.exists())
        finally:
            parent.chmod(0o700)

    def test_path_contract_tree_parent_requires_noninteractive_sudo(self):
        source = self.root / "snapshot"
        source.mkdir()
        (source / "file").write_text("new")
        parent = self.project / "restricted"
        parent.mkdir()
        target = parent / "config"
        target.mkdir()
        (target / "file").write_text("old")
        parent.chmod(0o500)
        try:
            result = self.run_bash(
                'source "$1"; sudo() { printf "%s" "$1" >&2; '
                'return 77; }; operator_copy "$2" "$3"',
                str(source),
                str(target),
            )
            self.assertEqual(result.returncode, 77, result.stderr)
            self.assertEqual(result.stderr, "-n")
            self.assertEqual((target / "file").read_text(), "old")
        finally:
            parent.chmod(0o700)

    def test_path_contract_env_changes_only_effective_key_and_noop_inode(self):
        env = self.project / ".env"
        env.write_bytes(b"KEY=earlier\r\n# comment\r\nKEY=last")
        env.chmod(0o600)
        result = self.run_bash('source "$1"; set_env_key KEY changed')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            env.read_bytes(), b"KEY=earlier\r\n# comment\r\nKEY=changed"
        )
        before = env.stat()
        result = self.run_bash('source "$1"; set_env_key KEY changed')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            (env.stat().st_ino, env.stat().st_mtime_ns),
            (before.st_ino, before.st_mtime_ns),
        )

    def test_path_contract_new_operator_destination_does_not_need_sudo(self):
        target = self.project / "new-file"
        result = self.run_bash(
            'source "$1"; operator_run "$2" touch "$2"', str(target)
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(target.is_file())
        self.assertFalse(self.calls.exists())

    def test_path_contract_old_python_stops_before_docker(self):
        python = self.bin / "python3"
        python.write_text("#!/bin/sh\nexit 1\n")
        python.chmod(0o700)
        result = self.run_bash('source "$1"; require_maintenance_tools')
        self.assertEqual(result.returncode, 2)
        self.assertIn("3.6", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_path_contract_sudo_python_is_absolute_and_isolated(self):
        real_python = shlex.quote(sys.executable)
        python = self.bin / "python3"
        python.write_text(
            "#!/bin/sh\n"
            'for arg in "$@"; do [ "$arg" != probe ] || exit 10; done\n'
            f'exec {real_python} "$@"\n'
        )
        python.chmod(0o700)
        sudo = self.bin / "sudo"
        sudo.write_text(
            '#!/bin/sh\n[ "$1" != -v ] || exit 0\n'
            'printf "%s\\n" "$1" "$2" "$3" > "$DEMO_COMMAND_LOG"\n'
            'shift\nexec "$@"\n'
        )
        sudo.chmod(0o700)
        source = self.root / "snapshot"
        source.write_text("new")
        result = self.run_bash(
            'source "$1"; operator_install "$2" "$3"',
            str(source),
            str(self.project / "file"),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        args = self.calls.read_text().splitlines()
        self.assertEqual(args[0], "-n")
        self.assertTrue(Path(args[1]).is_absolute())
        self.assertEqual(args[2], "-I")

    def test_path_contract_readonly_tree_can_be_repeated(self):
        source = self.root / "source"
        child = source / "readonly"
        child.mkdir(parents=True)
        (child / "file").write_text("original")
        child.chmod(0o500)
        target = self.project / "config"
        try:
            for _ in range(2):
                result = self.run_bash(
                    'source "$1"; operator_copy "$2" "$3"',
                    str(source),
                    str(target),
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(
                    (target / "readonly/file").read_text(), "original"
                )
        finally:
            child.chmod(0o700)
            if (target / "readonly").exists():
                (target / "readonly").chmod(0o700)

    def test_path_contract_cleanup_warning_keeps_success(self):
        wrapper = self.bin / "python3"
        wrapper.write_text(
            "#!" + sys.executable + "\n"
            "import shutil, sys\n"
            "i=sys.argv.index('-c'); code=sys.argv[i+1]\n"
            "sys.argv=['-c', *sys.argv[i+2:]]\n"
            "def fail(*a, **k): raise OSError('injected cleanup failure')\n"
            "shutil.rmtree=fail\nexec(compile(code, '<fixture>', 'exec'))\n"
        )
        wrapper.chmod(0o700)
        source = self.root / "source"
        source.mkdir()
        (source / "file").write_text("saved")
        target = self.project / "config"
        result = self.run_bash(
            'source "$1"; operator_copy "$2" "$3"', str(source), str(target)
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((target / "file").read_text(), "saved")
        self.assertIn("暫存", result.stderr)

    def test_path_contract_resume_authenticates_config_before_restore(self):
        self.resume_fixture()
        config = self.project / "config"
        secret = config / "unreadable"
        secret.write_text("original")
        secret.chmod(0o000)
        self.fake_expired_sudo(False)
        try:
            result = self.run_script("backup-before-upgrade.sh", "--resume")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("需要 sudo", result.stderr)
            self.assertEqual(
                (self.project / ".env").read_text(),
                "COMPOSE_FILE=missing.yaml\n",
            )
            self.assertNotIn(" up ", self.calls.read_text())
        finally:
            secret.chmod(0o600)

    def test_path_contract_activate_authenticates_real_env_before_docker(self):
        self.activation_fixture()
        parent = self.root / "restricted-env"
        parent.mkdir()
        real = parent / "env"
        (self.project / ".env").rename(real)
        real.chmod(0o600)
        (self.project / ".env").symlink_to(real)
        parent.chmod(0o500)
        self.fake_expired_sudo(False)
        try:
            result = self.run_script("upgrade-site.sh", "activate-target")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("需要 sudo", result.stderr)
            self.assertEqual(self.calls.read_text(), "sudo -v\n")
            self.assertEqual(real.read_text(), "DEMO_VALUE=preserved\n")
        finally:
            parent.chmod(0o700)

    def test_path_contract_embedded_python36(self):
        programs = []
        for path in SCRIPTS.glob("*.sh"):
            text = path.read_text()
            programs.extend(re.findall(r"python3(?: -I)? -c '([^']*)'", text))
            programs.extend(
                re.findall(r"<<'?(PY[A-Z_]*)'?\n(.*?)\n\1", text, re.S)
            )
        codes = [p[1] if isinstance(p, tuple) else p for p in programs]
        self.assertGreaterEqual(len(codes), 4)
        for code in codes:
            tree = ast.parse(code, feature_version=(3, 6))
            self.assertFalse(
                any(
                    isinstance(n, ast.keyword) and n.arg == "missing_ok"
                    for n in ast.walk(tree)
                )
            )


if __name__ == "__main__":
    unittest.main()
