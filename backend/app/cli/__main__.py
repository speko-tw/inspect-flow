"""Backend command line interface."""

from __future__ import annotations

import sys

from app.version import release_identity


def main(arguments: list[str] | None = None) -> int:
    """Run a backend CLI subcommand."""
    args = sys.argv[1:] if arguments is None else arguments
    if args == ["version"]:
        print(release_identity())
        return 0
    if args and args[0] in {"mail-test", "mail-reset"}:
        from app.cli.mail_test import main as mail_test
        from app.cli.mail_test import reset

        return (mail_test if args[0] == "mail-test" else reset)(args[1:])
    if args and args[0] == "permission-preview":
        from app.cli.permission_preview import main as preview

        return preview(args[1:])
    if args and args[0] == "permission-apply":
        from app.cli.permission_apply import main as apply

        return apply(args[1:])
    print(
        "Usage: python -m app {version|permission-preview|permission-apply}",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
