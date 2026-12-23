"""AUT-AC52：用正式啟動入口驗證 stdout，而非測試框架攔截。"""

import json
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

from tests.auth.conftest import DEFAULT_TEST_PASSWORD, make_local_user
from tests.db.conftest import make_system_admin


@pytest.mark.parametrize("trusted", [True, False])
def test_uvicorn_auth_events(db_session, tmp_path, trusted, monkeypatch):
    if trusted:
        config = tmp_path / "deployment.toml"
        config.write_text("schema_version = 1\n[identity]\ndisplay_name = 7\n")
        monkeypatch.setenv("INSPECTFLOW_DEPLOYMENT_CONFIG", str(config))
    else:
        monkeypatch.delenv("INSPECTFLOW_DEPLOYMENT_CONFIG", raising=False)
    user = make_local_user(db_session, "RUNNING-LOG")
    make_system_admin(user)
    db_session.commit()
    user_id = str(user.id)
    # 綁定自己的臨時 socket，避免固定埠及選埠後的競爭。
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        output = tmp_path / "stdout.log"
        errors = tmp_path / "stderr.log"
        with output.open("w") as stdout, errors.open("w") as stderr:
            process = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "uvicorn",
                    "app.main:app",
                    "--fd",
                    str(listener.fileno()),
                    "--forwarded-allow-ips",
                    "127.0.0.1" if trusted else "",
                ],
                pass_fds=(listener.fileno(),),
                env=os.environ.copy(),
                stdout=stdout,
                stderr=stderr,
                cwd=Path(__file__).resolve().parents[2],
            )
            try:
                with httpx.Client(
                    base_url=f"http://127.0.0.1:{port}",
                    headers={"X-Forwarded-For": "192.0.2.45"},
                    trust_env=False,
                ) as client:
                    for _ in range(200):
                        assert process.poll() is None, errors.read_text()
                        try:
                            if client.get("/api/v1/health").status_code == 200:
                                break
                        except httpx.TransportError:
                            pass
                        time.sleep(0.05)
                    else:
                        pytest.fail("uvicorn 未完成啟動")
                    response = client.post(
                        "/api/v1/auth/login",
                        json={
                            "login": user.username,
                            "password": DEFAULT_TEST_PASSWORD,
                        },
                    )
                    assert response.status_code == 200, response.text
                    # 正式 Cookie 是 Secure；HTTP 測試明確傳回登入 Cookie。
                    cookie = response.headers["set-cookie"].split(";", 1)[0]
                    assert (
                        client.post(
                            "/api/v1/auth/logout", headers={"Cookie": cookie}
                        ).status_code
                        == 204
                    )
                    for _ in range(10):
                        assert (
                            client.post(
                                "/api/v1/auth/login",
                                json={
                                    "login": user.username,
                                    "password": "wrong-DEMO-password",
                                },
                            ).status_code
                            == 401
                        )
                    assert (
                        client.post(
                            "/api/v1/auth/login",
                            json={
                                "login": user.username,
                                "password": DEFAULT_TEST_PASSWORD,
                            },
                        ).status_code
                        == 401
                    )
            finally:
                process.terminate()
                process.wait(timeout=15)
        records = [
            json.loads(line)
            for line in output.read_text().splitlines()
            if line.startswith("{")
        ]
        events = [r for r in records if r["logger"] == "app.auth"]
        assert len(events) == 13
        assert events[0]["event"] == "auth.login_succeeded"
        assert events[1]["event"] == "auth.logout"
        assert all(e["event"] == "auth.login_failed" for e in events[2:])
        assert events[-1]["reason"] == "locked"
        for record in events:
            assert record["user_id"] == user_id
            assert record["source_ip"] == (
                "192.0.2.45" if trusted else "127.0.0.1"
            )
            assert record["timestamp"]
            assert record["level"] == "INFO"
        expected_deployment = (
            "部署設定檔 identity.display_name"
            if trusted
            else "未設定 INSPECTFLOW_DEPLOYMENT_CONFIG"
        )
        deployment = [
            r
            for r in records
            if r["logger"] == "app.deployment_config.loader"
            and expected_deployment in r["message"]
        ]
        assert len(deployment) == 1
        assert expected_deployment not in errors.read_text()
        combined = output.read_text() + errors.read_text()
        for secret in (
            DEFAULT_TEST_PASSWORD,
            user.username,
            "wrong-DEMO-password",
            cookie,
        ):
            assert secret not in combined
        # uvicorn 完成 lifespan 後重送 SIGTERM，保留作業系統退出語意。
        assert "Application shutdown complete." in errors.read_text()
        assert process.returncode == -signal.SIGTERM
