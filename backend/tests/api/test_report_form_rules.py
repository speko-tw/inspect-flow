"""#907 審查必修 6 與可延後項目：表單鍵、輸入驗證與樣板取值。"""

import pytest
from sqlalchemy import event

from app.services.report_numbering import has_control_text, has_invisible_text
from tests.api.test_report_r3 import _context
from tests.api.test_report_source_drift import (  # noqa: F401
    _all_selections,
    _preview_facts,
)
from tests.api.test_report_source_drift import env as env


def _save_selection(db, client, base, world):
    detail = client.get(f"{base}/{world['report'].id}").json()
    response = client.put(
        f"{base}/{world['report'].id}/selections",
        json={
            "expected_form_revision": detail["form_revision"],
            "selections": [
                {
                    "selection_type": row["selection_type"],
                    "source_record_id": str(row["source_record_id"]),
                    "selected": True,
                }
                for row in _all_selections(world)
            ],
        },
    )
    assert response.status_code == 200, response.text


def _use_custom_mvp(env):
    """共用資料原本是內建；自訂情境明確改身分，不能靠檔案外觀猜測。"""
    from app.models import ReportTemplate, ReportTemplateVersion

    db = env["db"]
    version = db.get(ReportTemplateVersion, env["report"].template_version_id)
    assert version is not None
    template = db.get(ReportTemplate, version.template_id)
    assert template is not None
    template.is_builtin = False
    db.commit()


def test_workflow_field_key_is_read_by_the_template(env):  # noqa: F811
    """自訂樣板的欄位鍵存入後，值必須印在它自己的流程儲存格。"""
    _use_custom_mvp(env)
    detail = env["client"].get(env["base"]).json()
    fields = {f["key"]: f for f in detail["editable_fields"]}
    assert "form.report.workflow" in fields
    assert fields["form.report.workflow"]["choices"] == [
        "施工前",
        "施工中",
        "施工完成",
    ]
    # 待接（合併 1172-report-print-v2 時要改）：格式 2 內建版面會印業主與
    # 地點（_BUILTIN_PRINTED 含 company.client、project.location），
    # 屆時這一欄的說法是「印在報告抬頭」，下面這句會失敗，那是提醒不是
    # 誤報：把預期改成 startswith("印在")。畫面不寫死這句，見前端
    # ReportConfirmData.test.tsx「業主、地點欄的『印在哪裡』說明」。
    assert fields["header.company.client"]["where"] == (
        "目前的樣板不會印出這一欄"
    )
    assert fields["header.project.name"]["where"].startswith("印在")
    saved = env["client"].patch(
        f"{env['base']}/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "text_fields": {"form.report.workflow": "施工中"},
        },
    )
    assert saved.status_code == 200, saved.text
    assert env["client"].post(f"{env['base']}:generate").status_code == 200
    # RPT-R38：自訂 MVP 依自己的 {{流程}} 文字欄，不套內建核取樣式。
    text = _preview_facts(env)["text"]
    assert "\n施工流程\n施工中\n" in text


@pytest.mark.parametrize(
    "value",
    ["DEMO-​RPT-001", "DEMO-RPT-001‮", "DEMO-RPT\n-001", "DEMO\x00-1"],
)
def test_document_number_rejects_invisible_and_control_text(db_session, value):
    world, client, base = _context(db_session)
    response = client.patch(
        f"{base}/{world['report'].id}/document-number",
        json={"document_number": value},
    )
    assert response.status_code == 422, response.text
    created = client.post(
        base,
        json={
            "template_version_id": str(world["report"].template_version_id),
            "document_number": value,
        },
    )
    assert created.status_code == 422, created.text


def test_name_and_text_reject_nul_but_keep_line_breaks(db_session):
    world, client, base = _context(db_session)
    url = f"{base}/{world['report'].id}/form"
    revision = world["report"].form_revision
    nul = client.patch(
        url, json={"expected_form_revision": revision, "name": "A\x00B"}
    )
    assert nul.status_code == 422, nul.text
    nul_text = client.patch(
        url,
        json={
            "expected_form_revision": revision,
            "text_fields": {"header.project.name": "A\x00B"},
        },
    )
    assert nul_text.status_code == 422, nul_text.text
    multiline = client.patch(
        url,
        json={
            "expected_form_revision": revision,
            "text_fields": {"header.project.name": "第一行\n第二行"},
        },
    )
    assert multiline.status_code == 200, multiline.text
    assert has_control_text("a\x00") and not has_control_text(
        "a\nb", allow_whitespace=True
    )
    assert has_invisible_text("a​b") and not has_invisible_text("ab")


@pytest.mark.parametrize(
    "value", ["明天", "2026-13-40", "2026/12/23", "20261223"]
)
def test_report_date_must_be_a_real_iso_date(db_session, value):
    world, client, base = _context(db_session)
    response = client.patch(
        f"{base}/{world['report'].id}/form",
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {"header.report.date": value},
        },
    )
    assert response.status_code == 422, response.text
    ok = client.patch(
        f"{base}/{world['report'].id}/form",
        json={
            "expected_form_revision": world["report"].form_revision,
            "text_fields": {"header.report.date": "2026-12-23"},
        },
    )
    assert ok.status_code == 200, ok.text


def test_custom_template_client_defaults_to_project_client():
    """自訂樣板的 {{業主}} 沒改過時，印專案業主而不是空白。"""
    from app.services.report_docx_values import RenderContext, field_value

    model = {
        "project": {"client_name": "示範業主"},
        "company_roles": [],
        "report": {"text_fields": {}},
    }
    context = RenderContext(model)
    assert field_value("company.client", context, preview=True) == "示範業主"
    model["report"]["text_fields"] = {"header.company.client": "改過的業主"}
    assert (
        field_value("company.client", RenderContext(model), preview=True)
        == "改過的業主"
    )


def test_list_has_content_and_updated_and_fixed_query_count(db_session):
    """列表含內容與最後更新；查詢數不隨報告筆數增加。"""
    world, client, base = _context(db_session)
    _save_selection(db_session, client, base, world)

    def count_queries(extra: int) -> int:
        for _ in range(extra):
            created = client.post(
                base,
                json={
                    "template_version_id": str(
                        world["report"].template_version_id
                    ),
                    "selections": [
                        {
                            **row,
                            "source_record_id": str(row["source_record_id"]),
                        }
                        for row in _all_selections(world)
                    ],
                },
            )
            assert created.status_code == 201, created.text
        statements: list[str] = []

        def record(conn, cursor, statement, *args):
            statements.append(statement)

        engine = db_session.get_bind()
        event.listen(engine, "before_cursor_execute", record)
        try:
            response = client.get(base)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        assert response.status_code == 200
        return len(statements)

    few = count_queries(1)
    many = count_queries(6)
    assert many == few
    items = client.get(base).json()["items"]
    assert all(row["updated_at"] for row in items)
    assert {tuple(row["content"].values()) for row in items} >= {(1, 2)}


def test_builtin_form_hints_and_source_phase_are_printed(env):
    """內建版面按快照來源階段列印；表單不可假稱覆寫會印出。"""
    from app.models import ReportTemplate, ReportTemplateVersion

    db = env["db"]
    version = db.get(ReportTemplateVersion, env["report"].template_version_id)
    assert version is not None
    template = db.get(ReportTemplate, version.template_id)
    assert template is not None
    template.is_builtin = True
    env["world"]["task"].inspection_type = "BUILD"
    env["world"]["task"].phase = "DURING"
    env["world"]["project"].client_name = "DEMO 業主"
    db.commit()
    detail = env["client"].get(env["base"]).json()
    options = env["client"].patch(
        env["base"] + "/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "optional_pages": ["cover", "application"],
        },
    )
    assert options.status_code == 200, options.text
    detail = env["client"].get(env["base"]).json()
    fields = {field["key"]: field for field in detail["editable_fields"]}
    assert fields["header.report.review_note"]["where"] == "印在送審面單"
    assert (
        fields["header.report.application_date"]["where"] == "印在查驗申請單"
    )
    assert fields["header.company.client"]["where"].startswith("印在")
    assert (
        fields["form.report.workflow"]["where"] == "目前的樣板不會印出這一欄"
    )
    saved = env["client"].patch(
        env["base"] + "/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "text_fields": {
                "form.report.workflow": "施工前",
                "header.report.review_note": "DEMO 會簽意見",
                "header.report.application_date": "2026-12-26",
            },
        },
    )
    assert saved.status_code == 200, saved.text
    generated = env["client"].post(env["base"] + ":generate")
    assert generated.status_code == 200, generated.text
    text = _preview_facts(env)["text"]
    assert "施工中" in text and "■施工前" not in text
    assert "DEMO 業主" in text
    assert "DEMO 會簽意見" in text and "2026/12/26" in text


def test_custom_mvp_page_options_preserve_its_own_body(env):
    """真 HTTP 產製也不能只因自訂檔內容像 MVP 就套用內建選配頁。"""
    _use_custom_mvp(env)
    first = env["client"].post(env["base"] + ":generate")
    assert first.status_code == 200, first.text
    before = _preview_facts(env)["text"]
    detail = env["client"].get(env["base"]).json()
    assert detail["optional_pages_hint"] == "目前的報告樣板不會因這些選項增頁"
    patched = env["client"].patch(
        env["base"] + "/form",
        json={
            "expected_form_revision": detail["form_revision"],
            "optional_pages": ["cover", "owner_form", "application"],
        },
    )
    assert patched.status_code == 200, patched.text
    second = env["client"].post(env["base"] + ":generate")
    assert second.status_code == 200, second.text
    after = _preview_facts(env)["text"]
    assert before == after
    assert all(
        title not in after
        for title in ("送審面單", "空白業主查驗表", "查驗申請單")
    )
