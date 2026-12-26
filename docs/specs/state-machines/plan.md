# 狀態機：實作計畫

**規格**：[spec.md](spec.md)

查驗單的狀態行為依部分凍結規則於 spec 中凍結（v0.8.0 取消計畫層，查驗單直接屬於專案）；Evidence／Report 仍為草稿。資料模型與開單、作廢、刪除的操作契約由 [`inspection-sheet`](../inspection-sheet/spec.md) 負責，本規格負責狀態轉換與 KD-55 項目結果狀態。技術選擇均在 spec 中標為「規格設計（非負責人裁定）」，不增補業務規則。Evidence 照片流程與刪除／保留政策已依負責人裁定（#542，2026-10-13 確認），見 KD-61～KD-64。Report 狀態與快照已移至 [`report-delivery`](../report-delivery/spec.md)。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1（待依賴） | 實作凍結範圍內的查驗單後端狀態轉換、完成時伺服器覆核、KD-55 檢查表修改規則（已完成不動、未完成可選擇一起更新、舊結果標示）、實際查核人紀錄與 Service 層狀態驗證。結果欄位驗證與寫入由 `completion-validation` 負責，不納入。拆分前須有 `inspection-sheet` 的 API 與動作矩陣契約及 `domain-model` 查驗單實體凍結。 | `backend/app/services/`、`backend/app/models/`、`backend/app/api/`、對應測試與 Alembic migration | `inspection-sheet` 契約；`domain-model` 查驗單實體凍結；本規格凍結範圍 | STM-AC01、STM-AC03～STM-AC05、STM-AC08～STM-AC15 | 待開 |
| T2（待依賴） | 實作凍結範圍內查驗單動作之前端狀態顯示與互動，包含檢查表修改確認對話框（由功能規格定義）、作廢原因及「有缺失」標示。須待 T1 與 API 契約確認後拆分。 | `frontend/src/`、對應前端測試 | T1；API 契約；本規格凍結範圍 | STM-AC03～STM-AC05、STM-AC08～STM-AC15 | 待開 |
| T3（已移至 `field-evidence`） | Evidence 照片流程、刪除與保留、作廢連動；政策已由 KD-61～KD-64 決定，需求、API 與驗收改由 [`field-evidence`](../field-evidence/spec.md) 與其[計畫](../field-evidence/plan.md)拆任務，本規格不再另開 Evidence 任務。 | 見 `field-evidence` 計畫 | `field-evidence` 規格合併 | 見 `field-evidence` | 見 `field-evidence` |
| T4（已移至 `report-delivery`） | Report 欄位模型、完整狀態轉移、快照、版次、核發與產製失敗流程均由 report-delivery 定義並拆任務；本規格只保留交接錨點。 | `report-delivery` 規格與計畫 | Report 狀態依 KD-75；RPT-R12 草稿更新方案待團隊審查 | RPT-AC01～AC24（依 report-delivery AC 對應表） | 見 `report-delivery/plan.md` |
| T9 | 專案結案／封存與報告生命週期接點：只新增結案鎖查核資料、封存凍結全部寫入與 Report 允許操作的邊界，不改查驗單既有轉換；移出系統（申請後 30 天冷靜期）與正式銷毀的門檻、已核發報告不連帶銷毀及報告計數交由 report-delivery 與 DOM-R95（以 KD-88／KD-89 為準，見 DOM-R94） | state service contract、archive/API tests、規格對照 | P4 lifecycle、DOM-R94～R95 及 RPT-R25 | STM-R19、STM-AC16；Regression 確認其他查驗單轉換不變 | #1073 P4 |

- 規格凍結後，每個實作任務應能以一個 PR 完成並單獨驗收；任務須待其範圍凍結後拆分。
- 本規格查驗單範圍依標頭已凍結；T1、T2 只涵蓋列出的需求／AC，仍待 `domain-model` 凍結查驗單實體與 `inspection-sheet` 契約後拆分。T3 已移至 `field-evidence`；T4 已移至 `report-delivery`。
- 涉及資料模型的任務須等 `domain-model` 凍結相關實體；跨規格依賴由後續 issue 確認。
- 若任務檔案範圍重疊，依共用檔案規則重新分波；本計畫不預先授權同時修改共用 model、migration 或服務檔案。

## 並行分組

- 待依賴：T1、T2 僅涵蓋本規格已凍結範圍；拆分前須有 `inspection-sheet` 契約及 `domain-model` 查驗單實體凍結。
- 已移出：T3 至 `field-evidence`；T4 至 `report-delivery`，各依其計畫分波。

## 風險

- **把待決範圍當成凍結**：只實作 spec 標頭列出的查驗單凍結範圍；`inspection-sheet` 負責開單與動作矩陣，不負責本規格的狀態定義。`domain-model` 尚未凍結查驗單實體前，相關資料模型工作不可提前；Evidence 是否可凍結尚未由 #404 判定，Report 工作依 `report-delivery` 計畫管理。
- **混淆技術提案與決策**：英文狀態名稱及項目層級作廢資料表示等內容如標示為規格設計，仍不得視為額外業務規則。
- **舊結果範圍錯誤或追溯關聯遺失**：KD-55 只在使用者選擇一起更新未完成單時，把標準有變的檢查項目舊結果與照片標為「舊結果（標準已變更）」，保留同單其他項目；已完成單一律不動；追溯表示由 `domain-model` 與 `inspection-sheet` 定義，不得把整張單作廢。
- **Report 來源差異**：Report AC01～AC24、欄位模型及產製狀態均由 `report-delivery` 規格與計畫定義；本計畫 T4 只作交接索引，不另列 Report AC 或提前實作。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| STM-AC01 | 後端 Service/API 測試涵蓋查驗單允許及拒絕的轉換，確認用戶端無法任意指定狀態。 |
| STM-AC02 | 撤回（Plan 已取消）；狀態轉換驗證改由 SHT-AC40～AC59 涵蓋。 |
| STM-AC03 | 整合測試：已完成單更正基本資料後仍為完成，並查得更正者、時間、原因與舊值；更正判定或嚴重度遭拒。 |
| STM-AC04 | 整合測試：檢查表修改且選擇一起更新、對標準有變的項目選「要」時，已完成單不動，進行中單只該項舊結果標示並需重填，其他項目保留；有待重填項目的單不得完成。 |
| STM-AC05 | 整合測試：不一起更新時所有單不動；選「不要」只更正快照文字，結果、照片及狀態不變，且更正可追溯；互動依 KD-55 功能規格。 |
| STM-AC07 | 規格審查確認未凍結的 Evidence 行為仍標記草稿；Report 欄位、狀態與 AC01～AC24 完全交由 `report-delivery` 規格與計畫，實作 issue 依該計畫拆分。 |
| STM-AC08 | 完成請求由伺服器覆核必要資料且沒有待重填項目；含「不符合」仍可完成並於查驗單清單標示「有缺失」。不驗證 Result 欄位寫入或改善追蹤。 |
| STM-AC09 | 整合測試：未指派及已指派 Task 均可由具權限的同專案成員開始／完成；實際操作者紀錄與稽核／報告使用的查核人一致。 |
| STM-AC10 | 整合測試：KD-87 矩陣逐列驗證刪除、作廢與恢復的角色與條件；已完成單不可刪除、由專案經理作廢；有紀錄的單不可刪除；作廢必填原因，恢復回到作廢前狀態。 |
| STM-AC11～STM-AC15 | 整合測試：作廢的來源狀態限制（草稿不可作廢）、恢復權限、被現行已核發報告收錄者不可作廢、草稿與無紀錄單的刪除，以及作廢單不受檢查表一起更新影響。 |

本輪只更新規格與計畫文件，以上測試未執行（NOT_RUN）。

## 考慮過但沒採用的做法

- 在本輪拆出 Report 的可執行實作任務：不採用，Report 由 report-delivery 規格及其實作計畫管理；Evidence 任務改由 `field-evidence` 計畫承接。
- 以通用 PATCH 讓前端直接設定任意狀態：不採用，違反 PR-16 的後端 Service 狀態轉換邊界。

## 變更紀錄

- 同步 Evidence 照片流程與刪除政策已決定狀態（KD-61～KD-64），保留 Evidence 凍結範圍待確認、Report 已移至 report-delivery — [#404](https://github.com/speko-tw/inspect-flow/issues/404)
- Evidence 任務（原 T3）移至 `field-evidence` 計畫，本規格不再另開 Evidence 實作任務 — [#105](https://github.com/speko-tw/inspect-flow/issues/105)

- 範圍變更（#1302，v0.8.0）：取消查核計畫層，T1、T2 與驗證改為查驗單範圍，STM-AC02、AC13 撤回 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)