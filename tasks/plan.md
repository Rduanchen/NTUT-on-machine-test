# 題目識別碼統一：完整修改規劃

狀態：實作及自動化測試已完成，使用者修正表頭後原表線上 dry run 已通過，考場驗收待執行，詳見 [驗證紀錄](actual-question-id-verification.md)。採各端同步更新，正式環境使用同一組配對版本。

## 1. 目標與範圍

同一題以完整考試設定檔的 `puzzles.id` 識別。學生端評測結果、程式碼提交、教師機後端、助教重新評測及 Google 試算表同步都沿用此識別碼。畫面題號及試算表欄位順序由設定檔順序決定。

- 保留「上傳本次結果／最高分結果」、分區配分、特殊規則、系統錯誤與離線重送行為。
- 學生端、後端、助教畫面與同步程式一併更新。移除依題目位置推測識別碼的相容路徑。
- 請求與回應直接使用設定檔識別碼，省去 `questionIdFormat` 欄位、格式狀態及版本判斷。
- 使用現行分區考試設定。實作時盤點平面結構及數字索引路徑，確認其用途後移除專供舊格式使用的分支及測試。
- 識別碼在所有分區中唯一，接受文字、數字、點號、底線與連字號。空白、路徑分隔符號、單獨的 `.`／`..` 及物件保留鍵在設定驗證時回報具體原因。
- 本機程式碼檔名使用獨立編碼，完整保存識別碼中的點號與大小寫。
- 目前 `Q1`～`Q11` 可繼續作為實際識別碼使用，後續也可採其他穩定識別碼。

學生再次上傳與助教重新評測的覆寫順序沿用目前流程。若要助教結果固定優先，另行規劃逐題來源與更新規則。

## 2. 實作前基底與行為

| 專案 | 基底 | 目前行為 |
| --- | --- | --- |
| `NTUT-on-machine-test` | `develop`，`a12e58f` | 分區與舊式平面題目結構都在上傳時產生 `Q${index + 1}`。程式碼提交、本機評測儲存及檔案名稱主要使用設定檔識別碼。 |
| `ntut-exam-v2` | `develop`，`93c0ddb` | 學生分數上傳直接保存 `puzzleResults`。助教重新評測以 `Submission.questionId` 寫入，與既有結果合併。助教畫面也保留依題目順序查找 `Q1…QN` 的路徑。 |
| `ntut-exam-score-gsheet-syncer` | `main`，`74b967d` | 同時辨識實際識別碼與 `Q1…QN`。同一題出現兩個對應項目時會拒絕同步。 |

學生端目前有尚未提交的 `electron.vite.config.ts` 變更。後續實作須保留此變更。

### 主要程式位置

- 學生端結果上傳：`src/main/services/judge-manager.service.ts`。
- 學生端上傳型別與傳輸：`src/main/services/api.service.ts`、`src/common/types.ts`。
- 學生端離線佇列：`src/main/services/connection.service.ts`。
- 學生端設定驗證：`src/main/schemas/examConfig.schema.ts`、`src/main/utilities/configFormatChecker.ts`。
- 後端結果接收：`../ntut-exam-v2/backend/src/controllers/user/user-submission.controller.ts`。
- 後端助教重新評測：`../ntut-exam-v2/backend/src/services/judger.service.ts`。
- 後端成績輸出：`../ntut-exam-v2/backend/src/controllers/admin/score.controller.ts`。
- 助教畫面結果查找：`../ntut-exam-v2/frontend/src/views/score/components/ScoreTable.vue`、`../ntut-exam-v2/frontend/src/components/SubmissionDetails.vue`。
- Google 試算表題目對應：`../ntut-exam-score-gsheet-syncer/exam_config.py`。

## 3. 資料契約

第一題識別碼為 `loop-basic`、第二題為 `array-basic` 時，結果使用：

```json
{
  "puzzleResults": {
    "loop-basic": { "subtasks": [], "specialRuleResults": [] },
    "array-basic": { "subtasks": [], "specialRuleResults": [] }
  }
}
```

此例展示題目鍵。實際請求保留既有分數、統計與完整子題內容。

- `puzzleResults` 為以設定檔識別碼作為鍵的物件。所有端點及讀取端採用同一規則。
- 識別碼精確比對並區分大小寫。`Q2`、`Q999`、`0` 都只查找同名設定項目。
- 後端在寫入前驗證整份請求的鍵與資料結構。未知識別碼或結構錯誤時回報具體原因並保留原有資料。
- 缺少某題結果時沿用既有未評測顯示與上傳規則，實作前由契約測試固定空結果及部分結果的預期行為。
- 題目重新排序後，同一個識別碼繼續引用原題，畫面依新順序顯示。替換成另一題時應使用新的識別碼。既有 Google 試算表保留建表時的欄位與配分公式，重排時使用依新設定建立的試算表，或明確設定欄位對應並核對配分公式。
- 保存及回傳均使用既有資料結構，省去額外資料表與格式設定狀態。

## 4. 各專案修改

### 4.1 學生端

1. 組合結果時使用 `puzzle.id`，移除產生 `Q${index + 1}`、數字索引及預設第一題的替代行為。
2. 為上傳資料建立明確型別，保留本次／最高分、可見／隱藏測資及特殊規則內容。
3. 離線佇列保存完整請求，重連後原樣重送，考試重設時清除。
4. 程式碼提交、記憶體結果與上傳結果均使用同一識別碼。設定或查找錯誤時保留本機結果並顯示原因。
5. 修正本機讀檔以第一個點號截斷識別碼的問題。檔名採安全且可逆的編碼，例如文字位元組轉小寫十六進位，另設明確的本次／最高分後綴。寫入前驗證檔名與路徑長度，失敗時保留原檔及結果。
6. 新版啟動使用現有暫存生命週期，移除專供舊版暫存格式使用的讀取分支。

### 4.2 教師機後端

1. 依目前考試設定驗證學生結果，全部驗證成功後才更新成績。
2. 助教重新評測、初始化及通過子題統計都直接以設定檔識別碼查找，移除順序題號替代查找。
3. 每題保存一個結果項目，保留既有分數、權限、通知與系統錯誤處理。
4. 成績端點直接回傳此結構。整組資料更新失敗時保留更新前內容。

### 4.3 助教畫面

成績表與結果詳細畫面直接以 `puzzle.id` 查找。題號及標題依設定檔順序顯示，缺少結果時呈現明確的未評測狀態。移除 `Q${index + 1}` 替代查找。

### 4.4 Google 試算表同步程式

- 分數同步指定完整考試設定檔，以實際識別碼對應，再依設定順序決定欄位。Google Drive 備份與授權功能維持各自的設定需求。
- 移除順序 `Q1…QN`、零起算數字鍵及陣列結果的推測轉換。
- 盤點 `exam_config.py`、`utils.py`、`question_errors.py` 等共用解析路徑，讓系統錯誤也保留原始識別碼。
- 保留明確的題目欄位對應檔功能、寫入前檢查、逐題系統錯誤略過與警告。
- 未知識別碼及資料結構錯誤在寫入前回報，保留試算表資料。

## 5. 既有考試資料

各端同步更新後，日常執行只處理上述資料契約。既有資料的處理取決於是否沿用該場考試：

- 新考試直接依設定檔初始化。
- 若需沿用含順序題號的既有資料庫，另排一次性離線轉換任務，使用原始考卷順序建立明確對應。這項工作獨立於下列核心任務。
- 轉換先預覽、備份，再於交易中套用。只有單一明確結果或完整內容相同的重複結果可直接換鍵／合併。
- 同一題兩份結果內容不同時，先核對逐題結果、提交評分、總分及統計，建立有依據的修復計畫。缺少一致依據時保留資料並停止該資料庫切換。
- 驗證學生筆數、結果內容及分數統計，並演練交易回滾、備份復原與重複執行。

目前尚未指定需要轉換的正式資料庫，本次先完成新版完整流程。

## 6. 任務順序與提交

| 任務 | 交付內容 | 主要驗收 | 相依 |
| --- | --- | --- | --- |
| T0 | 測試與覆蓋率基準 | 列出既有失敗、統計範圍及補測缺口 | 無 |
| T1 | 跨專案契約及合成資料 | 精確識別碼、空／部分結果與錯誤結構預期一致 | T0 |
| T2 | 設定檔識別碼驗證 | 空白、非法字元、保留鍵及跨分區重複有明確錯誤 | T1 |
| T3 | 本機程式碼檔名對應 | 點號、大小寫及本次／最高分版本完整保存 | T2 |
| T4 | 學生端結果上傳 | 結果與程式碼均使用設定檔識別碼 | T3 |
| T5 | 離線重送 | 原樣重送、重試與重設清除通過 | T4 |
| T6 | 後端學生結果接收 | 精確驗證後寫入，錯誤保留原資料 | T2 |
| T7 | 後端重新評測、初始化及輸出 | 每題一個識別碼，統計與結果對應一致 | T6 |
| T8 | 助教畫面 | 直接查找識別碼，題目重排仍對應正確 | T7 |
| T9 | Google 試算表同步 | 精確對應，保留欄位設定及逐題錯誤處理 | T7 |
| T10 | 跨專案驗證 | 上傳、重新評測、離線恢復與試算表流程通過 | T5、T8、T9 |
| T11 | 文件與部署演練 | 同步切換各端，記錄配對版本並完成走查 | T10 |

每項任務先補測試，再修改程式，通過相關測試及獨立審查後提交。跨專案各自提交，交付時列出配對版本。單項超過約五個檔案時拆成較小提交。

檢查點：T2 完成後核對契約與設定驗證，T5／T7 完成後走查學生端與後端，T10 完成後核對完整流程。開發期間可分次提交，正式部署使用通過整合驗證的整組版本。

## 7. 驗證要求

### 7.1 測試情境

- 文字、數字字串、`Q1`／`Q999` 實際識別碼，及 `Q2` 排第一題、`Q1` 排第二題。
- 點號、`highest`、大小寫不同的識別碼，以及檔名與路徑長度邊界。
- 空白、路徑字元、物件保留鍵、跨分區重複、未知識別碼與錯誤結構。
- 多分區、題目重排、空結果及部分結果。
- 本次／最高分、可見／隱藏測資、特殊規則通過／失敗／引擎錯誤與系統歸因錯誤。
- 上傳失敗、重連、連續重試及重設後清除佇列。
- 學生評測、助教重新評測、學生再次上傳，確認每次都引用同一題並保留既有覆寫規則。
- 同步程式精確識別碼、明確欄位對應與逐題系統錯誤略過。
- 兩題子題數相同但配分不同，既有試算表與新設定順序不同時，驗證新建表或明確欄位對應及公式後，成績仍寫入正確欄位。現有版面形狀檢查須配合此操作條件驗證。
- 合成資料從學生端請求經後端保存、助教畫面到 Google 試算表的完整流程。

### 7.2 覆蓋率與既有問題

沿用每項任務測試與審查通過後提交，以及 100% 分支覆蓋率要求。T0 量測完整基準，確認所有異動程式納入報告。現有後端與學生端的覆蓋率統計範圍有限，先列出既有缺口並拆分補測任務。

報告分列異動模組及全專案結果，完整驗收以實際達標報告為依據。既有失敗與本次引入的失敗分開記錄。

### 7.3 預定工程檢查命令

從 `NTUT-on-machine-test` 專案根目錄執行。以下為實作階段檢查命令，實際執行方式及結果見驗證紀錄。

PowerShell：

```powershell
npm run test -- --run --coverage
npm run typecheck
npm run build
pnpm --dir "../ntut-exam-v2/backend" test:coverage
pnpm --dir "../ntut-exam-v2/backend" build
pnpm --dir "../ntut-exam-v2/frontend" test:coverage
pnpm --dir "../ntut-exam-v2/frontend" typecheck
pnpm --dir "../ntut-exam-v2/frontend" build
pnpm --dir "../ntut-exam-v2" test:contract-fixture
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage run --branch -m pytest tests -q
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage json -o coverage.json
uv --directory "../ntut-exam-score-gsheet-syncer" run python scripts/check_coverage.py coverage.json
```

Bash：

```bash
npm run test -- --run --coverage
npm run typecheck
npm run build
pnpm --dir "../ntut-exam-v2/backend" test:coverage
pnpm --dir "../ntut-exam-v2/backend" build
pnpm --dir "../ntut-exam-v2/frontend" test:coverage
pnpm --dir "../ntut-exam-v2/frontend" typecheck
pnpm --dir "../ntut-exam-v2/frontend" build
pnpm --dir "../ntut-exam-v2" test:contract-fixture
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage run --branch -m pytest tests -q
uv --directory "../ntut-exam-score-gsheet-syncer" run python -m coverage json -o coverage.json
uv --directory "../ntut-exam-score-gsheet-syncer" run python scripts/check_coverage.py coverage.json
```

識別碼契約測試的專用命令，會在對應任務加入後補入此清單。檢查命令逐項執行並確認結果，避免後續成功掩蓋前面的失敗。

## 8. 部署順序

1. 以合成資料與測試副本驗證新版完整流程，記錄各專案提交版本。
2. 準備學生端安裝檔、新版後端、助教畫面及同步程式。
3. 正式切換安排在考試開始前。若沿用既有資料庫，先完成第 5 節的離線轉換與驗證。
4. 停止現有寫入與同步，保存資料庫備份，切換整組版本。
5. 啟動後端與助教畫面，分發新版學生端，確認所有端使用同一份考試設定。
6. 同步程式先執行 dry run，再啟動持續同步。
7. 走查學生評測、重新連線、助教重新評測及 Google 試算表更新，通過後開始考試。

部署失敗時停止寫入並保留資料庫、提交及錯誤紀錄，修正後重新驗證新版。資料復原演練以備份與新版程式進行。

本次交付為實作及自動化測試結果，正式資料與考場部署維持現況。

## 10. 實作提交規劃（2026-12-09）

使用設定檔 `../exam-config.json`，不提交其中的考試內容。三個專案均使用 `fix/use-actual-puzzles-id` 分支。遠端已取得最新狀態，基底與第 2 節一致。

以下訊息沿用各專案既有的 `docs:`／`fix:`／`test:` 風格。每筆程式提交均先通過對應測試及獨立審查，跨專案完整通過後再考慮合併。

| 順序 | 專案 | 提交訊息 | 範圍與驗證 |
| --- | --- | --- | --- |
| 1 | 學生端 | `docs: record coordinated question ID implementation commits` | 固定此次提交範圍、指定設定檔與驗收方式 |
| 2 | 學生端 | `fix: preserve actual puzzle IDs in stored program files` | 安全檔名、點號與大小寫、本次／最高分、壓縮與重新評測的檔案對應測試 |
| 3 | 學生端 | `fix: upload score results with configured puzzle IDs` | 設定驗證、精確ID、選定版本、配分、特殊規則、程式碼提交與離線重送測試 |
| 4 | 後端 | `fix: validate score submissions against configured puzzle IDs` | 精確ID及結果結構驗證、未知題目拒絕、保存內容與錯誤時原資料保留 |
| 5 | 後端與助教畫面 | `fix: resolve judged results by actual puzzle IDs` | 移除順序替代查找，重新評測合併、統計及畫面結果測試 |
| 6 | 同步程式 | `fix: map score uploads by actual configured question IDs` | 精確ID查表，保留題號欄位與明確對應檔、逐題錯誤警告、上傳值與dry run零寫入測試 |
| 7 | 各專案 | `test: verify coordinated actual question ID workflow` | 視整合補測需求各自提交，核對三端相同合成結果，指定設定檔dry run與完整回歸 |
| 8 | 各專案 | `docs: document actual question ID deployment and verification` | 各端配對版本、檢查命令與實際結果，依所需文件各自提交 |

舊測試保留至新預期行為測試全部通過。隨後移除只驗證已淘汰行為的案例，其餘回歸測試持續保留。涉及行為改變的既有斷言，在新測試通過後才調整。

同步程式保留現有試算表版面檢查，建表與同步使用同一份設定檔。題目重排或配分改變時重新建立試算表，或明確設定欄位對應並核對公式。本次省略額外的試算表識別碼儲存功能。

上傳驗證同時比較請求內容及最終儲存／待寫入值：題目鍵之外的分數、配分上限、統計、可見／隱藏測資、特殊規則、本次／最高分版本及錯誤題目保留行為均需符合原有規則。同步dry run須證明未呼叫任何試算表寫入方法，正式寫入路徑以假外部邊界驗證完全相同的預計儲存值。

### 實作中補充的必要提交

`fix: require an exam configuration before uploading results`：移除舊平面題目上傳後，未載入考卷時須在任何分數、程式碼與佇列更新前停止，避免送出空結果與零分。新增未載卷、空分區及舊平面設定三項重現測試，再補有效的上傳判斷測試設定，核心上傳與連線模組保持 100% 分支覆蓋率。這項防呆在跨專案共同測試資料提交之前獨立提交。


補測提交 `test: cover transient database backup lock retries`：完整後端覆蓋率檢查發現既有 SQLite 暫時鎖定重試有兩行未覆蓋，補 SQLITE_BUSY／SQLITE_LOCKED 各一個可重現的案例，保持正式程式與覆蓋率門檻，並驗證重試後快照內容與來源資料庫仍可寫。


線上驗證補充提交 `fix: validate only writable score columns`：將版面比較限制為實際寫入範圍，保留範圍內所有欄位的嚴格檢查，並先回報缺少學號標頭。三項測試先重現再修正，通過完整測試與審查後提交。實際工作表 A1 被改為 `zaaaa`，本次只在記憶體中修正作唯讀驗證，原表留待確認後處理。
