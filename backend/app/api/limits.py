"""Transport-level caps for request bodies (SEC-004, #462).

These caps only stop absurdly large payloads before they reach the
database. Where a domain limit already exists (plan and zone names 128
characters, task location 256) the cap sits above it so the domain check
still answers near-misses with its own error code. Caps for fields the
models leave unbounded are spec design decisions recorded in the
inspection-planning and template-system specs.
"""

# Names and titles: plan/zone names (domain limit 128) get 4x headroom.
PLANNING_NAME_MAX = 512
LOCATION_TEXT_MAX = 1024
# Template names, item and point titles, measurement field names.
TITLE_MAX = 256
# Instructions, cancellation reasons, text standards.
LONG_TEXT_MAX = 2000
UNIT_MAX = 32
# Decimal text such as value, tolerance and bounds.
NUMBER_TEXT_MAX = 64
MIN_PHOTO_COUNT_MAX = 1000

# List fields.
ITEM_IDS_MAX = 200
TEMPLATES_MAX = 200
POINTS_MAX = 200
MEASUREMENT_FIELDS_MAX = 50

# 照片 multipart 除二進位上限外，另限制標頭與表單的額外用量。
EVIDENCE_MULTIPART_OVERHEAD_MAX = 64 * 1024
EVIDENCE_MULTIPART_FIELD_MAX = 8 * 1024
# 二進位 file 由 max_files 管理；項次以重複表單欄位傳入。
EVIDENCE_MULTIPART_FIXED_FIELDS = frozenset(
    {
        "sha256",
        "item_id",
        "is_overview",
        "caption",
        "captured_at",
        "field_edit",
        "layer",
        "capture_source",
    }
)
EVIDENCE_MULTIPART_FIELDS_MAX = (
    len(EVIDENCE_MULTIPART_FIXED_FIELDS) + POINTS_MAX
)

# CMV-D4：業務上限由 service 依快照與欄位型別覆核。
RESULT_COMMENT_MAX = 1000
RESULT_NA_REASON_MAX = 500
RESULT_TEXT_MAX = 500
RESULT_NUMBER_MAX = 32

# CMV-R22：實際檢查人業務上限；傳輸結構保留四倍驗證空間。
ACTUAL_INSPECTOR_MAX = 100

# CMV-R11：更正原因與照片註記的業務上限。
CORRECTION_REASON_MAX = 200
PHOTO_CAPTION_MAX = 500
