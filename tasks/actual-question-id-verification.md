# 題目識別碼統一：實作與驗證紀錄

日期：2026-12-09。三個專案均在 `fix/use-actual-puzzles-id` 分支，採整組新版部署。實際考試設定來源為 `../exam-config.json`，共 3 個分區、11 題，識別碼均唯一。設定檔內容與原有 `electron.vite.config.ts` 變更保留。

## 交付行為

- 學生端以 `puzzles.id` 提交分數及程式碼。題目重排後仍引用同一識別碼。本次／最高分、可見／隱藏測資、特殊規則、分區上限與四捨五入沿用原規則。
- 本機程式碼檔名將識別碼編碼，明確區分本次／最高分，保留點號與大小寫。重新評測以已儲存的路徑保存最高分程式碼。
- 設定驗證拒絕非法識別碼、物件保留鍵及跨分區重複。未載入分區考卷時，保留 RAM 結果並停止成績與程式碼上傳。
- 後端在任何成績寫入前驗證原始題目鍵與結果結構。錯誤請求保留整筆既有成績。後端保存學生端提供的分數與統計，最高分判定仍由學生端負責。
- 助教重新評測及畫面直接引用實際識別碼，移除依順序猜測題號的查找。
- 同步程式由實際識別碼查設定順序，再寫入既有題號欄位。保留明確欄位對應檔、只更新有變化的格子、逐題系統錯誤略過與警告。
- 無效 JSON、錯誤根結構與未知識別碼於寫入前拒絕。`status` 與 `statusCode` 採相同通過判定。
- 所有 `--dry-run` 完成一輪後退出，分數同步須指定 `--config`。Google Drive 授權與獨立備份維持既有流程。

題目順序、子題或配分改變時，使用依新設定建立的試算表，或明確指定欄位對應並核對配分公式。依已確認範圍，試算表沿用原有版面檢查。

## 提交與版本

| 專案 | 程式及契約提交 |
| --- | --- |
| 學生端 | `3babbc5` 檔名、`dbb0cd8` 結果識別碼、`b8a76af` 未載卷防呆、`fe63e94` 共同成績契約 |
| 後端與助教畫面 | `f50a584` 接收驗證、`0b7ce6d` 重新評測與畫面查找、`7ac717d` 共同成績契約 |
| 同步程式 | `e23a0a8` 精確對應及預覽、`d21e4c6` 共同成績契約、`b3ffa3c` 寫入範圍與缺學號檢查 |

另以 `d2b9a5f` 補兩項可重現的 SQLite 暫時鎖定測試，確保既有備份重試成功後的資料完整性，並通過原有行覆蓋率門檻。

測試基準修正另以 `f9fdc6a`（學生端）與 `8d56657`（後端與助教畫面）提交：修正舊目錄引用、Windows 路徑斷言、非同步清理等待及受本機網址設定影響的測試。維持原本的行為斷言。

## 驗證內容

三專案保存逐位元組相同的 `actual-question-ids.fixture.json`，使用合成資料。學生端從 RAM 產生完整請求，後端經加密工作階段提交並由 SQLite 讀回，同步程式再驗證最終格子值。案例刻意將 `Q2` 排在第一題、`Q1` 排在第二題，並驗證分數 40、完整統計及 `[1, "", "", 1]` 欄位值。

各端另測試 `Q999`、數字字串、點號、大小寫、題目重排、非法／重複識別碼、部分結果、本次／最高分、離線重試、考試重設、重新評測合併、系統錯誤與規則引擎錯誤。重要修正均先重現失敗，再驗證修正後行為。

同步程式以指定的實際設定檔和一筆合成成績做完整資料投影，核對全部 11 題、51 個格子值。dry run 零寫入，假外部邊界的正式寫入值逐格相同。這項檢查保留原試算表與正式成績。

### 完整測試與覆蓋率

| 範圍 | 實際結果 |
| --- | --- |
| 學生端 | 761 項通過，5 項既有的編譯器／執行環境矩陣測試依 `RUN_ENVIRONMENT_CHECK_INTEGRATION` 設定略過；建置通過 |
| 後端 | 862 項通過，預設 100% 行覆蓋率門檻通過；建置及測試型別檢查通過 |
| 助教畫面 | 136 項通過，型別檢查及建置通過 |
| 同步程式 | 260 項通過，全部正式模組 1084 行敘述、352 個分支皆覆蓋，嚴格檢查通過 |
| 新增／核心模組 | 學生端分數上傳及連線服務、檔案儲存及識別碼驗證、後端新增成績與識別碼驗證分別達 100% 分支覆蓋率 |
| 既有整體覆蓋範圍 | 學生端報告為 94.69% 分支；後端預設部分模組報告為 90.26%；助教畫面預設部分模組報告為 83.8% |

覆蓋率分開呈現：同步程式要求所有正式 Python 模組的敘述與分支均為 100%；學生端分數上傳與連線服務、檔案儲存與識別碼驗證，以及後端新增成績驗證與識別碼驗證已分別執行目標覆蓋率檢查。既有整體專案仍有其他模組覆蓋缺口，完整專案 100% 分支覆蓋率須另行補測。

### 實際線上預覽

依使用者授權，以現有資料庫快照啟動新版後端，管理介面 3001 健康檢查成功，讀到 94 筆既有成績。原始資料庫的檔案雜湊在前後一致。

實際工作表 A1 為 `zaaaa`，沒有「學號」標頭。題目與子題配置皆符合指定設定，但原表 dry run 會先回報缺少學號欄並以非零狀態退出。試算表保持原狀。

只在讀取結果的記憶體副本中將 A1 視為「學號」，使用同一個實際 CLI 流程完成 dry run：狀態 0、預計更新 1109 格、1 筆學生不在目標名冊的警告。另以寫入攔截確認 `Worksheet.batch_update` 呼叫次數為 0，並重新讀取 A1 確認仍為 `zaaaa`。

每次啟動的後端均在 finally 中結束，3000／3001 已無監聽程序。測試快照已刪除，正式資料庫、Google 試算表及 Google Drive 保持原狀。使用者修正表頭後，已再次暫時啟動快照後端，直接對原表執行未覆寫表頭的 dry run：狀態 0、1109 格預計變更、1 筆學生不在名冊的警告、零次試算表寫入。後端已關閉，原資料庫雜湊不變。

線上驗證同時補出兩項檢查修正：版面驗證只比較學號後、第一個總分前的實際寫入範圍，範圍內未知欄位仍拒絕；缺學號的明確錯誤先於通用版面錯誤。三個新增重現案例、完整 260 項測試及 100% 覆蓋率均通過，並經獨立審查後提交 `b3ffa3c`。

## 重跑方式

從學生端專案根目錄執行。每行分別確認成功後再執行下一行。

PowerShell：

```powershell
npm run test -- --run --maxWorkers=2 --coverage
npm run build
pnpm --dir "../ntut-exam-v2/backend" test:coverage
pnpm --dir "../ntut-exam-v2/backend" build
pnpm --dir "../ntut-exam-v2/frontend" test:coverage
pnpm --dir "../ntut-exam-v2/frontend" build
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage run --branch -m pytest tests -q
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage json -o coverage.json
uv --directory "../ntut-exam-score-gsheet-syncer" run python scripts/check_coverage.py coverage.json
```

Bash：

```bash
npm run test -- --run --maxWorkers=2 --coverage
npm run build
pnpm --dir "../ntut-exam-v2/backend" test:coverage
pnpm --dir "../ntut-exam-v2/backend" build
pnpm --dir "../ntut-exam-v2/frontend" test:coverage
pnpm --dir "../ntut-exam-v2/frontend" build
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage run --branch -m pytest tests -q
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage json -o coverage.json
uv --directory "../ntut-exam-score-gsheet-syncer" run python scripts/check_coverage.py coverage.json
```

從同步程式專案根目錄重跑線上預覽，先確認後端已啟動。

PowerShell：

```powershell
uv run python main.py --config "../exam-config.json" --dry-run
```

Bash：

```bash
uv run python main.py --config "../exam-config.json" --dry-run
```

## 部署與剩餘事項

1. 考試開始前一併更新學生端、後端、助教畫面與同步程式，全部使用同一份考試設定檔。
2. 同步前確認試算表由該設定建立，先執行 dry run，再恢復持續同步。
3. 正式切換及真機斷線恢復、助教重新評測與試算表連動仍需在考場環境驗收。
4. 若沿用舊考試資料庫，另外安排離線轉換及備份復原驗證。
5. 補測既有整體覆蓋缺口：學生端其他服務及 IPC、後端原有控制器與評測服務、助教畫面原有呈現分支。維持既有報告範圍，按模組逐項補測。

本次只提交修正分支，正式資料與考場部署維持現況。
