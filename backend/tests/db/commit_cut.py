"""測試用：在 PostgreSQL 的 COMMIT 執行中切斷客戶端連線。

``CommitCutProxy`` 轉送所有連線；只有送出過指定標記語句、接著送出
COMMIT 的那一條會在 COMMIT 轉送後被切斷，PostgreSQL 仍繼續完成它。
``delayed_commit`` 用延後觸發器把 COMMIT 拉長，代替磁碟變慢。
"""

import socket
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from sqlalchemy import Engine, text


class CommitCutProxy:
    """多連線 TCP proxy，切斷第一條寫過目標語句的連線的 COMMIT。"""

    def __init__(
        self, host: str, port: int, is_target: Callable[[bytes], bool]
    ) -> None:
        self.target = (host, port)
        self.is_target = is_target
        self.listener = socket.socket()
        self.listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(16)
        self.port = self.listener.getsockname()[1]
        self.cut = threading.Event()
        self.committed = threading.Event()
        self._sockets: list[socket.socket] = []
        self._thread = threading.Thread(target=self._accept, daemon=True)
        self._thread.start()

    def _accept(self) -> None:
        while True:
            try:
                client, _ = self.listener.accept()
            except OSError:
                return
            threading.Thread(
                target=self._connection, args=(client,), daemon=True
            ).start()

    def _connection(self, client: socket.socket) -> None:
        try:
            server = socket.create_connection(self.target)
        except OSError:
            client.close()
            return
        self._sockets.extend([client, server])
        victim = threading.Event()

        def requests() -> None:
            touched = False
            try:
                while data := client.recv(65536):
                    touched = touched or self.is_target(data)
                    server.sendall(data)
                    if (
                        touched
                        and not self.cut.is_set()
                        and b"COMMIT\x00" in data
                    ):
                        victim.set()
                        self.cut.set()
                        client.shutdown(socket.SHUT_RDWR)
                        return
            except OSError:
                return

        def replies() -> None:
            try:
                while data := server.recv(65536):
                    if victim.is_set():
                        if b"COMMIT\x00" in data:
                            self.committed.set()
                            return
                        continue
                    client.sendall(data)
            except OSError:
                return

        threading.Thread(target=replies, daemon=True).start()
        requests()

    def close(self) -> None:
        self.listener.close()
        for sock in self._sockets:
            sock.close()
        self._thread.join(timeout=5)


def proxied_url(engine: Engine, proxy: CommitCutProxy) -> str:
    """把引擎的連線網址改指向 proxy，保留帳密。"""
    return engine.url.set(port=proxy.port).render_as_string(
        hide_password=False
    )


@contextmanager
def delayed_commit(
    engine: Engine, name: str, table: str, seconds: float
) -> Iterator[None]:
    """讓寫入 ``table`` 的交易在 COMMIT 時多等 ``seconds`` 秒。"""
    function = f"{name}_commit_delay"
    trigger = f"{function}_trigger"
    with engine.begin() as connection:
        connection.execute(
            text(
                f"""CREATE FUNCTION {function}() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                    PERFORM pg_sleep({seconds});
                    RETURN NEW;
                END
                $$"""
            )
        )
        connection.execute(
            text(
                f"""CREATE CONSTRAINT TRIGGER {trigger}
                AFTER INSERT OR UPDATE ON {table} DEFERRABLE
                INITIALLY DEFERRED FOR EACH ROW
                EXECUTE FUNCTION {function}()"""
            )
        )
    try:
        yield
    finally:
        with engine.begin() as connection:
            connection.execute(
                text(f"DROP TRIGGER IF EXISTS {trigger} ON {table}")
            )
            connection.execute(text(f"DROP FUNCTION IF EXISTS {function}()"))
