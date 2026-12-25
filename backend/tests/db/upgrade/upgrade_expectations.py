"""各支 migration 在「有資料的 v0.7.7 資料庫」上被允許造成的差異。

每支 v0.7.7 之後的 migration 都要在這裡登記一筆，key 是該 migration
的 revision id；沒登記的 migration 一律視為「不得改變任何資料與結構」，
升級測試會在它第一次出現時失敗，提醒作者補上宣告。
"""

from tests.db.upgrade.upgrade_audit import UpgradeExpectation

# revision id -> 該支 migration 的預期差異。
EXPECTATIONS: dict[str, UpgradeExpectation] = {}
