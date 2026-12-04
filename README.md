# iep-form-kit

把 IEP（個別化教育計畫）內容**就地填進各縣市的空白 Word 表**，以及**離線把 docx 去識別化**的工具組。

- 不重畫表格：只改原表格子裡的文字，表格、框線、字型、版面一律沿用原檔，Word 打開不跑版。
- 不上傳學生資料：所有處理都在使用者自己的電腦或瀏覽器完成。
- 同一套讀寫 docx 的程式，給三種入口用：分享版網頁、agent skill、命令列。

計畫與進度：[docs/plans/2026-12-05-iep-form-kit.md](docs/plans/2026-12-05-iep-form-kit.md)，進度帳本在本 repo 的 Master issue。

## 狀態

開發中。第一刀是填表引擎（偵測欄位、就地填寫）。

## 測試

```sh
pnpm install
pnpm test
```
