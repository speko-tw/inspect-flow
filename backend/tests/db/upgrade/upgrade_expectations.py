"""各支 migration 在「有資料的 v0.7.7 資料庫」上被允許造成的差異。

每支 v0.7.7 之後的 migration 都要在這裡登記一筆，key 是該 migration
的 revision id；沒登記的 migration 一律視為「不得改變任何資料與結構」，
升級測試會在它第一次出現時失敗，提醒作者補上宣告。

登記時請對照 ``upgrade_audit.UpgradeExpectation`` 的欄位說明，並注意：

- 精確：``row_delta`` 與 ``changed_rows.count`` 是精確列數，不是上限；
  新增欄位必須在 ``added_column_values`` 宣告內容，結構項目鍵
  （``column:x``、``constraint:x``、``index:x``、``trigger:x``）要與
  實際差異完全一致。
- 保留表不得清空：``cleared`` 只能列 0.8.0「查驗域重置」的 24 張表。
- 資料變體：同一份宣告會套在每個資料變體上；變體中本來就空的表會
  自動從 ``cleared`` 剔除。
"""

from tests.db.upgrade.upgrade_audit import UpgradeExpectation

# revision id -> 該支 migration 的預期差異。
EXPECTATIONS: dict[str, UpgradeExpectation] = {}
