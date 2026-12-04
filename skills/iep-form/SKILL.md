---
name: iep-form
description: 幫特教老師把 IEP 學年／學期目標與學生現況，就地填進各縣市的空白 Word 表（docx），或在只有 PDF 時產出內容稿；處理前先把學生文件去識別化。使用者給 IEP 空白表、學生現況或課程計畫，說要擬 IEP 目標、填 IEP、把目標填進縣市表格、IEP 去識別化時使用。
---

# IEP 填表（iep-form-kit）

用 `iep-form` 命令列把內容填進縣市空白表的原格子，不重畫表格，Word 打開版面不變。規則來自共用資料包，目標由你擬、老師確認。

## 準備

- 命令列：從 GitHub cyclonetw-ksps/iep-form-kit 的 Releases 下載 `iep-form.mjs`（單一檔案，需要 Node 22 以上），以下寫成 `node iep-form.mjs`。也可以 clone repo 後 `pnpm install`，改用 `node bin/iep-form.mjs`。
- 規則：`node iep-form.mjs rules --codes nantou-115` 印出資料包（目標寫法、日期、評量、一致性規則與評量代碼）。擬目標前一定要讀。

## 隱私紅線

- 學生、家長、教師的真實姓名、身分證、地址、電話不放進任何提示詞、對話摘要或要送到雲端的內容。擬目標時一律用代號（例：A生）。
- fill 資料的 `student` 欄也放代號（例：A生）。真實姓名由老師用 Word 打開輸出檔後自己補上，不要請老師在對話裡提供。
- 原檔名含學生姓名時（例：王小明IEP.docx），請老師先改成代號檔名再交給你，檔名同樣會出現在對話與指令裡。
- 使用者給的學生文件先跑 `deid` 再讀：`node iep-form.mjs deid <檔案...> --out-dir <資料夾>`。結束碼 1 代表重掃還有殘留，先回報給老師，不要繼續讀原檔。
- 不把學生資料送到中國大陸的雲端模型（DeepSeek、Qwen、Kimi、GLM、MiniMax、Doubao、ERNIE、Baichuan）。

## 流程

1. **去識別化**：學生現況、舊 IEP、評量報告等先 `deid`，之後只讀去識別化後的檔案。圖片裡的文字工具處理不到，報告的 warnings 有 `images:N` 時提醒老師。
2. **看空白表**：`node iep-form.mjs detect <空白表.docx>` 看目標表、現況欄位位置；`node iep-form.mjs options <空白表.docx>` 取得每個現況項目可勾選的選項（勾選只能用這裡的原字，重複的選項寫成「前文>選項」）。
   - 舊版 .doc：請老師用 Word 另存成 .docx。
   - 只有 PDF：跳過這一步，最後用 `draft` 產內容稿。
3. **讀規則**：`node iep-form.mjs rules --codes <代碼表>`。目前代碼表有 `nantou-115`；其他縣市請依空白表說明欄的代碼，沒有對應代碼表時不帶 `--codes`。
4. **擬資料**：寫成 `iep-form-kit/fill@1` JSON（格式見 repo 的 `fixtures/sample-fill.json`）。
   - 每個領域一個 `goalTables` 項目：`annualGoals` 不加編號；`semesterGoals` 每筆有 `annual`（學年目標序號）、`goal`、`span`（例：115.09.01｜115.10.20）、`method`、`support`、`standard`，方式與支持各一個代碼。
   - 依規則：一個目標一個行為、百分比不寫進目標句、起訖依單元切 2 到 4 週、標準 4 或 5、特需目標另立一條並在學年與學期目標句末加註（例：（學習策略））、不捏造課本沒有的詞表或數量。
   - 現況 `profile`：`items` 以表上的項目名稱為鍵，`check`／`needsCheck` 只能用 `options` 列出的選項；`supplement` 寫補充說明；另有 `strengths`、`weaknesses`、`strengthsNote`、`weaknessesNote`、`impact`（對普通班適應的影響，不可空白）。只寫有根據的內容，資訊不足的列給老師確認。
5. **檢查**：`node iep-form.mjs lint <資料.json> --codes <代碼表>`，有 error（結束碼 1）就修到沒有；warn 逐條判斷，留下的要在回報裡說明。
6. **輸出**：
   - 有空白表：`node iep-form.mjs fill <空白表.docx> --data <資料.json> --out <輸出.docx> --report <報告.json>`。結束碼 1 代表有欄位對不上、沒有輸出；看報告的 `unmatched` 修正資料，或加 `--partial` 先輸出其餘部分。
   - 只有 PDF：`node iep-form.mjs draft <資料.json> --out <內容稿.docx> --codes <代碼表>`。
7. **回報老師**：輸出檔位置、學生姓名欄要老師自己補上、填了幾項、對不上的欄位、lint 留下的 warn、需要老師確認的事項（例如教材詞表、評量區間日期）。提醒老師用 Word 打開檢查，AI 擬的內容要老師確認後才能用。

## 結束碼

0 成功；1 有欄位對不上、檢查有 error、去識別化有殘留或檔案不是 docx；2 用法錯誤。
