# API 共用慣例（api-conventions）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

本規格沒有自己的業務端點，任務都是「共用工具程式 + 契約測試」，證明慣例本身可行；測試路由只存在於測試模組中，不掛進 `app/main.py` 的正式路由表，避免污染骨架的路由清單。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | 共用錯誤處理模組：`ErrorCode`（dot-namespace 字串列舉，依 [KD-15](../../intents/03-decisions-and-stack.md#kd-15)，共用錯誤原因分屬 `request.*`／`resource.*`／`server.*` 三個 namespace）與由單一生成函式 `build_error_code_descriptions(enum_cls)` 產生的描述對照表 `ERROR_CODE_DESCRIPTIONS`（該函式是對照表的唯一來源，不手寫維護）；`APIError` 例外類別（`code`／`status_code`／`message`）；`register_error_handlers(app)` 註冊函式，為 `APIError`、`RequestValidationError`、`StarletteHTTPException`（涵蓋框架自動產生的 404）、未攔截 `Exception` 各註冊一個 FastAPI exception handler，統一轉成 `{"error": {"code": ...}}` | `backend/app/api/errors.py`（新增）、`backend/app/main.py`（`create_app()` 內呼叫 `register_error_handlers(app)`，只加一行）、`backend/tests/contract/test_error_envelope.py`（新增；測試 app 與正式 app 一樣呼叫 `register_error_handlers`；500 測試使用 `TestClient(app, raise_server_exceptions=False)`） | — | API-AC02、API-AC03、API-AC07、API-AC09、API-AC10 | #31 |
| T2 | 路由與內容型別契約測試：走訪 `create_app().routes`，只挑 `isinstance(route, fastapi.routing.APIRoute)` 的業務路由斷言有效路徑的前綴（排除框架自動產生的文件路由）。目前鎖定的 FastAPI 版本不會把 `include_router` 掛上的路由攤平到 `app.routes`，而是包在內部分組節點裡，因此要透過節點的 `effective_candidates()` 展開，取得原始 `APIRoute` 與含前綴的有效路徑，再以 `app.openapi()["paths"]` 交叉核對；對 `GET /api/v1/health` 斷言 `Content-Type`；新增請求側內容型別測試：對一個測試用 JSON 端點以非 JSON `Content-Type` 送出請求本體，斷言回應為 4xx 且符合共用錯誤 envelope；依 #769，預設關閉 API 文件路由，明確設為 `true` 才開啟，並驗證靜態 SPA fallback 不會遮蔽文件路由 404 | `backend/app/main.py`（API 文件路由環境開關）、`backend/app/static_files.py`（靜態 fallback 排除文件路由）、`backend/tests/contract/test_route_conventions.py`、`backend/tests/test_static_files.py`、`docs/specs/api-conventions/spec.md`、`docs/specs/api-conventions/plan.md` | T1（請求側情境要靠 `register_error_handlers` 已註冊在 `create_app()`，才能拿到統一 envelope） | API-AC01、API-AC04、API-AC05 | #34、#769 |
| T3 | multipart 慣例契約測試：測試模組內建立一個臨時 `APIRouter`，掛一個只接受 `UploadFile` 的路由；分別以 multipart 與 JSON base64 送出同一檔案。JSON base64 因缺少必要的 multipart 欄位，由 FastAPI 產生 `RequestValidationError`，經 T1 的 handler 轉成統一 envelope（4xx），不需要另外實作特定狀態碼的處理邏輯 | `backend/tests/contract/test_multipart_conventions.py`（新增）、`backend/pyproject.toml`（新增 `python-multipart` 依賴）、`backend/uv.lock` | T1（統一錯誤 envelope 與 handler） | API-AC06 | #35 |
| T4 | ID 格式契約測試與共用型別：一個回傳 UUID 字串 ID 的最小 Pydantic model／輔助函式，供其他規格之後引用 | `backend/app/api/schemas.py`（新增）、`backend/tests/contract/test_id_format.py`（新增） | — | API-AC08 | #32 |
| T5 | 時間格式與 cursor 分頁共用機制：共用的 UTC ISO-8601 秒精度時間序列化輔助函式（依 [KD-14](../../intents/03-decisions-and-stack.md#kd-14)）；一個不透明的 cursor 編碼／解碼輔助函式，排序鍵為「時間＋UUID」且保留微秒（依 [KD-13](../../intents/03-decisions-and-stack.md#kd-13)）；時間格式以測試模組內的測試路由驗證，測試先以 regex 檢查原始字串形狀（不得含小數秒），再以實際解析器（非只驗字形）確認 UTC 秒精度，並列兩個無效範例反例（含小數秒與日期時間本身無效各一）；cursor 分頁改以真實列表端點（`/api/v1/template-categories`，原為已移除的角色 API）驗證：取得第一頁後，在已讀範圍前新增或移除資料，驗證 cursor 綁定「時間＋UUID」而非位移，並以共用解析函式的嚴格性測試涵蓋格式錯誤的 cursor。這些輔助函式只證明機制可行，不代表任何清單端點的正式頁大小或回應 envelope 形狀——那些留給各清單端點的功能規格決定 | `backend/app/api/time_format.py`（新增）、`backend/app/api/pagination.py`（新增）、`backend/tests/contract/test_time_format.py`（新增）、`backend/tests/contract/test_page_cursor.py`（新增）、`backend/tests/api/test_roles_api.py` | — | API-AC11、API-AC12 | #33 |
| T6 | 未攔截 API 例外診斷（#41）：產生 request ID 並同時回傳 `X-Request-ID`、記錄不含 exception 文字、source line、locals 或 request 資料的 traceback frame metadata；以機密 sentinel 測試 RG-M17 | `backend/app/api/errors.py`、`backend/tests/contract/test_error_envelope.py`、`docs/specs/api-conventions/plan.md` | — | #41 診斷範圍 | #41 |
| T7 | 欄位層級錯誤（`error.fields`，[#432](https://github.com/speko-tw/inspect-flow/issues/432)）的後端共用機制：與 `ErrorCode` 分開的欄位錯誤碼列舉 `FieldErrorCode`（`field.*` 最小集合，並由同一個生成函式產生對照表）；Pydantic `loc` 轉 JSON Pointer（去掉開頭的 `body`、`~`／`/` 轉義、動態鍵停在容器、非 `body` 來源不產生）；`APIError` 可選的 `fields`（只允許 422、最多 100 筆、順序固定、只含 `path`／`code`）；`RequestValidationError` handler 對所有端點可定位的 JSON 本文驗證錯誤填入 `fields`（依〈介面〉的 Pydantic 對照，`loc` 中非請求模型定義的片段停在上一層並回 `field.invalid`），無法解析的本文與不支援的 `Content-Type` 不回；契約測試與 sentinel 測試；全域 handler 會讓既有端點的 422 多出 `fields`，實作時盤點並調整整份 422 本文逐字相等的既有斷言（已知如 `test_roles_api`、`test_projects`、`test_request_limits`、`test_template_library` 等，以盤點結果為準），改為只斷言 `error.code` 或容許 `fields` | `backend/app/api/errors.py`、`backend/tests/contract/test_error_envelope.py`（既有測試不改）、`backend/tests/contract/test_field_errors.py`（新增）、既有 API 測試中斷言整份 422 本文相等者（實作時盤點，只改斷言）、`docs/specs/api-conventions/plan.md` | T1 | API-AC13～API-AC18 | #432 |
| T8 | 前端共用的欄位錯誤處理：`HttpError` 新增可選的 `fields` 屬性（形狀錯誤時忽略），由 `request()` 建立錯誤後以屬性指定，不改建構子簽章，因此 `ManagementApiError`（`admin/api.ts`）、`FieldApiError`（`field/api.ts`）、`ProjectTemplatesApiError`（`projectTemplatesApi.ts`）等子類別不需修改，在 `http.test.ts` 補測試確認三個子類別實例帶得到 `fields`；共用的對應工具把 `path` 轉成表單欄位識別、回傳可聚焦的第一個錯誤與對不到欄位的錯誤；各表單沿用既有的 `aria-invalid`、錯誤摘要與聚焦慣例；沒有 `fields` 時維持一般提示並保留草稿。本任務只做共用部分，不改個別畫面 | `frontend/src/http.ts`、`frontend/src/http.test.ts`、`frontend/src/ui/fieldErrors.ts`（新增）、`frontend/src/ui/fieldErrors.test.ts`（新增） | T7（契約定案後；單元測試可先以固定回應撰寫，但完成前須對真實後端驗證） | API-AC19 | #432 |
| T9 | 公開端點共用契約（API-R16）：由 `support-center` 的部署設定公開端點（T1、T2）落地；補契約測試，證明回應鍵集合等於白名單、新增內部欄位不外洩、無 Cookie、明確快取標頭不被 `NoStoreMiddleware` 覆蓋，而 `/api/` 其他路由仍為 `no-store` | `backend/tests/contract/`（新增公開端點契約測試，暫定）、`backend/app/api/no_store.py`（預期不改，只在行為與 API-R16 不符時調整） | `support-center` T1（#969） | API-AC20 | #969 |

- 每個任務一個 PR 就能完成，並能單獨驗收。
- 每個任務至少對應一條 AC；每條 AC 至少被一個任務涵蓋。
- T1～T5 完成、且規格所有需求都有對應驗證後，依 [docs/specs/README.md](../README.md#狀態) 由最後一個任務的 PR 把本規格改為「已完成」並更新索引。#432 新增 API-R10～API-R15 後狀態改為已凍結，T7、T8 完成後再改回已完成（#968 新增 API-R16、API-AC20 後再次改為已凍結，T9 完成後改回已完成）；範本 API 與範本管理畫面採用 `error.fields` 的任務在 [`template-system` 計畫](../template-system/plan.md) 的 T11、T12。
- 依 plan 開 task issue 時才建立上表的 issue 編號；本 PR 只寫文件，不開 task issue。

## 並行分組

依「改動的檔案」與「依賴」分波；同一波內的任務檔案不重疊，也互不依賴。

- 第 1 波：T1、T4、T5（`backend/app/api/errors.py`／`backend/app/main.py`、`backend/app/api/schemas.py`、`backend/app/api/time_format.py`／`backend/app/api/pagination.py` 互不重疊；三者彼此不依賴）。
- 第 2 波：T2（依賴 T1 的 `register_error_handlers`；改 `backend/tests/contract/test_route_conventions.py`，另因計畫調整同步本檔的 T2 列與 API-AC01 驗證方式，與其他任務的程式檔不重疊）。
- 第 3 波：T3（依賴 T1；新增 `backend/pyproject.toml`／`backend/uv.lock` 依賴，與其他任務同波容易撞共用檔案，故獨立一波）。

- 第 4 波：T7（後端共用機制，只動 `backend/app/api/errors.py` 與新增測試）；T8（前端共用，只動 `frontend/src/http.ts` 與新增檔案）與 T7 檔案不重疊，可同波，T8 完成前需對真實後端驗證。T7、T8 的最後合併者在同一個 PR 把本規格改回已完成。
- 第 5 波：T9（隨 `support-center` T1 的 PR 落地，不獨立開 PR；改 `backend/tests/contract/` 新檔，與其他任務不重疊）。

碰到[共用檔案](../README.md#parallel)的地方：

- `backend/uv.lock`：只有 T3 改，且獨立一波，降低與其他 in-flight PR 撞 lockfile 的機率；若當時有其他 PR 也在改 lockfile，依共用檔案規則先合併的一方優先，T3 再 rebase 重新產生。
- `backend/app/main.py`：只有 T1 加 `register_error_handlers(app)` 這一行註冊，符合「入口只加一行註冊」的共用檔案規則。

## 風險

- **測試路由若不小心掛進正式 app，會污染 `skeleton` 的路由表**：T1～T5 一律在測試模組內用獨立的 `FastAPI()`／`APIRouter()` 實例掛測試路由，不 import 或修改 `create_app()` 之外的正式路由；T2 的路由前綴檢查另外針對「正式 app 的業務路由」斷言，避免把測試路由或框架文件路由算進去。
- **`error.code` 命名法與跨資源共用錯誤的 namespace 分類已依 [KD-15](../../intents/03-decisions-and-stack.md#kd-15) 定案**：dot-namespace 為基本命名法；不特定於單一資源的錯誤原因依性質分屬 `request.*`（請求本身的問題）、`resource.*`（不特定於某資源的通用資源錯誤）、`server.*`（伺服器端錯誤）三個共用 namespace。T1 的三個碼 `request.validation_failed`、`resource.not_found`、`server.internal_error` 分別對應這三類，是 api-conventions 共用錯誤處理器實際使用、非佔位的正式碼；個別資源自己的碼（例如 `task.not_found`）由各功能規格依同一套命名法自行決定，不在本計畫範圍。
- **`python-multipart` 是新依賴**：T3 要先確認版本與授權，並在 PR 說明寫清楚新增理由；與其他同時新增後端依賴的 PR 衝突時，依共用檔案規則先合併者優先。
- **第一個真正的 multipart 上傳端點還沒實作**：API-AC06 目前只證明慣例可行，不是端到端驗證；日後 `field-evidence` 等規格加入真實端點時，**應**在自己的 `plan.md` 補一份對照驗證，本計畫不代管。
- **`error.fields` 洩漏原始輸入值**：框架的驗證錯誤預設帶 `input`、`msg`、`ctx`；T7 只取 `loc` 與錯誤類型，以測試用 sentinel 驗證回應與日誌都不含請求值（RG-M17）。
- **`error.details` 物件擴充**：`completion-validation` T3（#878）定義 `problems`（完成缺項）與 `reason`（FEV 固定原因碼）；其他既有端點保持字串陣列（含 TPL-R14）。所有讀取者須接受兩種形狀；欄位錯誤仍使用 API-R10～R15 的頂層 `error.fields`。
- **欄位路徑與前端表單欄位識別對不上**：JSON Pointer 的陣列索引是送出當下的順序；前端若在送出後重排項次，路徑會指錯欄位。T8 的對應工具以送出時的順序為準，對不到時併入一般錯誤，不推測。
- **只做可定位的 422**：資料庫約束等錯誤仍只有 `error.code`；不要為了讓畫面好看而把它們硬對應到欄位（API-R10）。
- **分頁與時間格式的驗證範例不代表正式清單端點的頁大小或回應 envelope 形狀**：[KD-13](../../intents/03-decisions-and-stack.md#kd-13)／[KD-14](../../intents/03-decisions-and-stack.md#kd-14) 只定案分頁機制與時間格式本身；時間格式以測試路由、cursor 排序以真實角色清單端點（受控初始資料＋已讀範圍前新增或移除資料）證明可行，實際頁大小、上限與清單回應形狀留給各清單端點的功能規格決定。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| API-AC01 | `backend/tests/contract/test_route_conventions.py`：走訪 `create_app().routes`，直接掛載的 `APIRoute` 取 `route.path`，`include_router` 產生的分組節點則以 `effective_candidates()` 展開成原始 `APIRoute` 與含前綴的有效路徑；斷言至少有一條業務路由，且每條有效路徑都以 `/api/v1/` 開頭，並以 `app.openapi()["paths"]` 交叉核對同一條件；未設定 `INSPECTFLOW_ENABLE_API_DOCS` 時斷言文件路由不存在且回 404，設為 `true` 時斷言文件路由已掛載 |
| API-AC02 | `backend/tests/contract/test_error_envelope.py`：`TestClient` 對不存在路徑發 `GET`，斷言狀態碼 404 |
| API-AC03 | `backend/tests/contract/test_error_envelope.py`：測試模組內掛一個刻意 `raise Exception(...)` 的路由，使用 `TestClient(app, raise_server_exceptions=False)`，斷言狀態碼 500 且回應非純文字 |
| API-AC04 | `backend/tests/contract/test_route_conventions.py`：`TestClient` 呼叫 `GET /api/v1/health`，斷言 `response.headers["content-type"]` 為 `application/json` |
| API-AC05 | `backend/tests/contract/test_route_conventions.py`：對一個測試用 JSON 端點分別以 `Content-Type: text/plain` 與 `application/json` 送出同一請求本體，斷言前者為 4xx 且回應符合共用錯誤 envelope，後者成功處理 |
| API-AC06 | `backend/tests/contract/test_multipart_conventions.py`：同一個測試路由分別以 `files=...`（multipart）與 JSON base64 呼叫，斷言前者成功（2xx）、後者因驗證失敗回應 4xx 且符合共用錯誤 envelope |
| API-AC07 | `backend/tests/contract/test_error_envelope.py`：三個測試路由（422／404／500）分別呼叫，斷言 `response.json()["error"]["code"]` 為非空字串，且三次取得的值互不相同 |
| API-AC08 | `backend/tests/contract/test_id_format.py`：對回傳 ID 的測試 model 呼叫，斷言 `uuid.UUID(value)` 不拋例外 |
| API-AC09 | `backend/tests/contract/test_error_envelope.py`：對 API-AC07 觸發的三個 `error.code` 值，斷言每個都符合 regex `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$` |
| API-AC10 | `backend/tests/contract/test_error_envelope.py`（或獨立檔案）：對正式 `ErrorCode` 與一個臨時擴充／替換成員的測試專用列舉，分別呼叫生成函式 `build_error_code_descriptions(enum_cls)`，斷言兩次輸出的鍵集合各自與對應列舉成員一一對應（新增成員即出現、移除即消失）；另掃描 repo 確認不存在獨立維護、與生成函式輸出不同步的手寫對照表檔 |
| API-AC11 | `backend/tests/contract/test_time_format.py`：呼叫測試路由，先以 regex `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$` 斷言回應時間欄位原始字串形狀（不得含小數秒），再以 `datetime.fromisoformat`（或等效 RFC 3339 解析器）解析該字串，斷言解析成功、`tzinfo` 為 UTC（offset 0）、`microsecond == 0`、字串以 `Z` 結尾；並對兩個無效範例（`2026-99-99T99:99:99Z` 與含小數秒的 `2026-09-26T08:30:00.000Z`）分別斷言被判定為不合法（regex 不符，或解析失敗，或未通過上述任一斷言） |
| API-AC12 | `backend/tests/api/test_template_library.py`：透過真實 `/api/v1/template-categories` 建立同秒資料並取得第一頁（原用已移除的角色 API，P3 改用此端點）；`test_category_cursor_breaks_same_timestamp_ties_by_id` 在已讀範圍內插入新資料後使用第一頁的 cursor 繼續查詢，斷言原始資料不重複也不遺漏，且新資料不改變下一頁起點；`test_category_cursor_ignores_rows_removed_before_the_cursor` 移除已讀範圍之前的資料後，下一頁起點不變。`backend/tests/contract/test_page_cursor.py` 以共用的 `page_cursor_key` 驗證格式錯誤 cursor 一律回 422 |
| API-AC13 | `backend/tests/contract/test_field_errors.py`：測試路由接受巢狀 JSON；斷言 `error.fields` 的 `path`、`code`（含必填、過長、數值範圍）、順序為請求本文中的出現順序且固定、超過 100 筆截斷、本文層級錯誤為空字串路徑，`error.code` 不變 |
| API-AC14 | `test_field_errors.py`：無法解析的 JSON、不支援的 `Content-Type`、共用錯誤型別拋出的 422、404、409、500 都沒有 `fields` 鍵；可定位與不可定位混合時只列可定位者 |
| API-AC15 | `test_field_errors.py`：路徑轉換單元測試（轉義、空路徑、動態鍵、多送未定義的鍵與 union 分支停在容器並回 `field.invalid`、非 `body` 來源不產生） |
| API-AC16 | `test_field_errors.py`：`fields[].code` 的 regex、欄位錯誤碼對照表由列舉生成（含臨時擴充列舉）、repo 內無手寫對照表、框架錯誤類型（缺漏、過長、過短、數值上下限）依對照得到 `field.*`、未知類型回 `field.invalid` |
| API-AC17 | `test_field_errors.py`：sentinel 測試（含多送的未定義鍵名），檢查原始回應文字與日誌不含請求值，每筆只有 `path`、`code` 兩個鍵 |
| API-AC18 | `test_error_envelope.py` 與盤點後調整的既有 API 測試：沒有 `fields` 的 422 逐字相同，帶 `fields` 的 422 除 `fields` 以外的鍵不變；以 `details` 拋出共用錯誤型別的路由，`details` 與先前相同；既有端點的 JSON 本文驗證錯誤由共用 handler 填入 `fields` |
| API-AC19 | `frontend/src/http.test.ts`、`frontend/src/ui/fieldErrors.test.ts`：帶 `fields`、沒有 `fields`、形狀錯誤、路徑對不到欄位四種回應；對真實後端驗證 T7 的回應被前端正確解析 |
| API-AC20 | `backend/tests/contract/` 的公開端點契約測試（暫定檔名）：測試路由比對鍵集合與標頭、帶與不帶 Cookie、暫時替內部物件加欄位；另以 `support-center` 的真實端點驗證（SUP-AC28、SUP-AC30） |

## 考慮過但沒採用的做法

- **在 `field-evidence` 等第一個真正需要上傳端點的規格裡才驗證 multipart 慣例**：會讓 api-conventions 凍結後很長一段時間都沒有任何自動化證據，且 `field-evidence` 本身還被 [KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-61](../../intents/03-decisions-and-stack.md#kd-61) 等擋著；改用測試專用路由先行證明慣例本身可行，之後有真實端點時再補對照驗證（見〈風險〉）。
- **在正式 `app/main.py` 掛一個永久的「診斷用」失敗端點**：會讓正式 API 多一個非業務用途的公開路徑，且需要額外的權限與環境判斷（正式環境不該存在）；改用只存在於測試模組的臨時路由。
- **讓每份功能規格各自決定 `error.code` 的命名法**：會導致格式各自發明、無法用單一 regex 驗證是否符合共用慣例；已依 [KD-15](../../intents/03-decisions-and-stack.md#kd-15) 統一為 dot-namespace，各功能規格只需依此決定自己資源的 `<reason>` 部分。
