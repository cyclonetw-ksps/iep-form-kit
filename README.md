# iep-form-kit

把 IEP（個別化教育計畫）內容**就地填進各縣市的空白 Word 表**，以及**離線把 docx 去識別化**的工具組。

- 不重畫表格：只改原表格子裡的文字，表格、框線、字型、版面一律沿用原檔，Word 打開不跑版。
- 不上傳學生資料：所有處理都在使用者自己的電腦或瀏覽器完成。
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
