# delay-mirror 專案規則

此為獨立的 GitHub Pages Web App。先讀全域指示指定的共用庫，或相鄰的 ../webapp-kit/AGENTS.md 及其共用章節。無法存取時，讀 [完整規則快照](docs/WEBAPP-RULES.md)。本專案的具體例外優先。用繁體中文溝通。

- 每次施工先依共用開工流程檢查規範更新。再按固定順序查本專案的 `README.md`、`docs/HANDOFF.md`、`docs/KNOWLEDGE.md`（必先讀完第一、二層且絕不擅改真人原話與憲法）、`docs/RIGHTS.md` 和 Git 工作區；預設嚴格隔離不讀其他專案。
- 保留 `version.js` 格式為 `const RELEASE = 'v001';`（`Beta` 僅顯示於頁首 UI 與公開目錄標籤，不寫入 `version.js`）。
- 嚴守 `app.js` 記憶體護欄：Canvas Ring Buffer 鎖定上限 `640×480`（480p）、`15 fps`、預設 `5s`／上限 `10s`（`165` 格含 1 秒餘裕）、硬上限 `10 MB`（壓縮 JPEG Blob＋動態品質調整），絕不保存原始 RGBA 幀列、不寫入相簿、零上傳。
- 儲存鍵限 `delay-mirror.language` 與 `delay-mirror.prefs`（`schemaVersion: 1`），且僅使用 `localStorage.getItem/setItem/removeItem`（相容 `tools/history.mjs` 隔離正則）。
- 分享按鈕依 R053 置於「？」說明視窗頂端（純個人即時工具）。
- 發布前必跑：`node --test tools/verify.mjs`、共用庫 `node tools/stability-lint.mjs delay-mirror` 與 `node tools/stability-smoke.mjs delay-mirror`。
