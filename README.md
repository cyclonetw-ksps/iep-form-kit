# iep-form-kit

把 IEP（個別化教育計畫）內容**就地填進各縣市的空白 Word 表**，以及**離線把 docx 去識別化**的工具組。

- 不重畫表格：只改原表格子裡的文字，表格、框線、字型、版面一律沿用原檔，Word 打開不跑版。
- 不上傳學生資料：所有處理都在使用者自己的電腦或瀏覽器完成；只有老師選擇貼上自己的 AI 金鑰時，去識別化後的內容才會從瀏覽器直接送到那一家 AI。
- 同一套讀寫 docx 的程式，給三種入口用：分享版網頁、agent skill、命令列。

計畫與進度：[docs/plans/2026-12-05-iep-form-kit.md](docs/plans/2026-12-05-iep-form-kit.md)，進度帳本在本 repo 的 Master issue。

## 狀態

開發中。第一刀填表引擎已可用：偵測欄位、就地填寫學年／學期目標表與學生現況欄位。

## 填表引擎用法

```sh
# 看這份空白表找得到哪些欄位（表格、列、欄）
node bin/iep-form.mjs detect 空白表.docx

# 把資料填進去
node bin/iep-form.mjs fill 空白表.docx --data 資料.json --out 輸出.docx --report 報告.json
```

- 資料格式見 `fixtures/sample-fill.json`（全部虛構代號）。
- 資料指到表上找不到的欄位時不輸出檔案，結束碼 1，並列出對不上的項目；加 `--partial` 才允許部分輸出。用法錯誤結束碼 2。
- 目標比空白表的列多時，複製第一組目標列；少時刪掉多的列組，表尾框線保留。
- 勾選只把選項前的 □ 改成 ■、○ 改成 ●；文字寫在題幹後的新段落，原題幹一字不動。
- 舊版 .doc 請先用 Word「另存新檔 → Word 文件 (*.docx)」。

程式寫法：`src/` 只用 DOM 標準 API、JSZip 與 @xmldom/xmldom，瀏覽器與 Node 都能直接用。

## 填表網頁（給各縣市老師）

`pnpm build` 產出 `dist/iep-fill.html`（Releases 也有）。丟資料，一次產出整份：

1. 上傳自己縣市的 IEP 空白表（.docx），網頁找出目標表與現況欄位、每個現況項目可勾選的選項。
2. 丟資料：學生資料（.docx／.odt）在瀏覽器裡先去識別化再抽文字；課程計畫、教科書素材的 Word／文字檔直接放進提示詞，PDF、圖片列為「請附在 AI 對話」。
3. 基本設定：學期起訖日、要寫的領域與教學者。學生姓名、班級、教學者只寫進檔案，不放進提示詞；提示詞裡若出現學生姓名會擋下不複製。
4. 按「複製提示詞」貼到自己慣用的 AI，把整段回覆貼回來按「讀入回覆」。回覆被截斷時，網頁給一句「請接著寫」，接續內容貼在後面即可。
   - 或改用「用我的金鑰直接產生」：貼上自己的 Gemini（預設）、OpenAI 或 Claude 金鑰，網頁每個領域送一次、現況送一次，串流顯示進度；PDF、圖片教材自動附上。金鑰只放在分頁記憶體裡，CSP 的 connect-src 只開這三家的 API 網址。Gemini 免費方案的內容可能被 Google 使用，頁面會提醒。
5. 檢查與修改：不滿意的領域可以「請 AI 重寫這個領域」（有金鑰直接重寫，沒有就複製重寫用的提示詞）。每條目標、起訖、代碼與現況勾選都能直接改，網頁即時依規則檢查（一個目標多個行為、正確率寫進目標句、標準低於 4、代碼不在表上、起訖過長、缺特需目標等）。
6. 填進空白表下載；只有 PDF 的話下載「內容稿」自行複製。可存成資料檔（JSON）下次接著做。

## 共用資料包 v1

`data/v1/rules.json`（目標寫法、日期、評量、一致性規則）與 `data/v1/codes/<縣市-學年>.json`（評量代碼）。`pnpm build` 會複製到 `dist/v1/`，部署後路徑就是 `/v1/rules.json`，agent 與其他工具可以直接讀。版本號放在路徑裡，規則改版時另開 `/v2/`，舊版不動。

```sh
node bin/iep-form.mjs lint 資料.json --codes nantou-115   # 有 error 時結束碼 1
```

## 給 agent 用（Claude Code、Codex 等）

`skills/iep-form/SKILL.md` 是 agent 的工作流程：先去識別化、讀規則、偵測欄位與選項、擬資料、檢查到沒有 error，再填表或產內容稿。命令列可以從 Releases 下載單一檔案 `iep-form.mjs`（依賴與資料包都在裡面，需要 Node 22 以上），或在 repo 裡用 `node bin/iep-form.mjs`。

```sh
node iep-form.mjs deid 學生資料.docx --out-dir 去識別   # 重掃有殘留時結束碼 1
node iep-form.mjs rules --codes nantou-115              # 規則與評量代碼
node iep-form.mjs options 空白表.docx                    # 現況欄可勾選的選項
node iep-form.mjs lint 資料.json --codes nantou-115
node iep-form.mjs fill 空白表.docx --data 資料.json --out 輸出.docx --report 報告.json
node iep-form.mjs draft 資料.json --out 內容稿.docx --codes nantou-115
```

`deid` 只印替換數量與殘留位置，不印對照表，避免原始姓名出現在 agent 的對話紀錄裡。

## 去識別化工具（離線單一網頁）

`pnpm build` 會產出 `dist/deid.html`，也可以到 GitHub Releases 直接下載。用法：

1. 用瀏覽器打開 `deid.html`（直接雙擊就好，不用網路）。
2. 拖入一份或多份 .docx／.odt。
3. 確認自動找到的姓名與個資，誤判的取消勾選，沒找到的自己補。
4. 按「開始去識別化」，再按「全部下載（zip）」。

會處理：本文、表格、頁首頁尾、註腳、註解（含作者）、追蹤修訂裡刪除的文字、文件摘要（作者、最後修改者、標題、公司）、超連結的 mailto、customXml。姓名預設換成「王〇明」，也可選「人物A」。只換文字，不動 run 與格式，Word 打開版面不變；處理完會重掃一次，列出還沒換到的數量。

做不到：圖片裡的文字（會提醒有幾張圖）、沒有標籤又沒被列進名單的自由敘寫個資。網頁設了 CSP（`connect-src 'none'`），即使放在網站上也不能把檔案送出去。

程式介面：`deidentify(bytes, options)`、`findPersonalData(bytes)`、`scan(bytes, ...)`，見 `src/deid.js`。

## 學生資料

真實學生的 IEP 不進這個 repo。本機驗證時放在 repo 外的資料夾：

```sh
IEP_PRIVATE_DIR=/path/to/private pnpm validate:private
```

這支腳本只印代號與表格結構，不印任何內文。

## 測試

```sh
pnpm install
pnpm test
```

## 授權

MIT，見 [LICENSE](LICENSE)。`fixtures/` 的南投縣 IEP 空白表是縣府公告的表格，只作測試用，不在 MIT 授權範圍內。
