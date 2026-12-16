"""SUP-AC25：模型欄位與規格欄位表一致（SUP-R29「測試比對」）。"""

import re
from pathlib import Path

import pytest

from app.deployment_config.models import (
    Branding,
    Identity,
    PublicContact,
    PublicIdentity,
    PublicLogo,
    SupportContact,
)

SPEC = (
    Path(__file__).resolve().parents[3]
    / "docs"
    / "specs"
    / "support-center"
    / "spec.md"
)
ROW = re.compile(
    r"^\| `(?P<path>[a-z_.\[\]]+)` \| (?P<type>[^|]*) \| (?P<required>[^|]*) "
    r"\| (?P<public>[^|]*) \|",
    re.M,
)


def model_paths() -> dict[str, bool]:
    """程式端的欄位路徑與是否公開（公開與否以公開模型為準）。"""
    public_identity = set(PublicIdentity.model_fields)
    public_contact = set(PublicContact.model_fields)
    # 三個 branding 欄位都經由 branding.logo 公開（alt、light、dark）。
    assert set(PublicLogo.model_fields) == {"alt", "light", "dark"}
    paths = {"schema_version": False}
    paths.update(
        {f"identity.{n}": n in public_identity for n in Identity.model_fields}
    )
    paths.update({f"branding.{n}": True for n in Branding.model_fields})
    paths.update(
        {
            f"support.contacts[].{n}": n in public_contact
            for n in SupportContact.model_fields
        }
    )
    return paths


def test_every_contact_field_is_public_and_site_code_is_not() -> None:
    paths = model_paths()

    assert paths["identity.site_code"] is False
    assert all(
        v for k, v in paths.items() if k.startswith("support.contacts[]")
    )


@pytest.mark.skipif(not SPEC.exists(), reason="規格（#980）尚未合併到這個分支")
def test_sup_ac25_models_match_the_documented_field_table() -> None:
    rows = {
        m["path"]: m
        for m in ROW.finditer(SPEC.read_text(encoding="utf-8"))
        if m["path"] != "path"
    }

    assert set(rows) == set(model_paths())
    for path, public in model_paths().items():
        documented = "否" not in rows[path]["public"]
        assert documented is public, path
