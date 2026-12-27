# delay-mirror 專案交接

## 目標與使用情境
三面鏡／後腦勺延遲鏡子：開啟鏡頭即時延遲 3 / 5 / 10 秒播放，轉身照後腦勺、綁頭髮、試衣或練動作後轉回即可看見剛才的自己。同時提供無鏡頭環境的「離線測試畫面」（掃描時鐘＋正背面朝向人偶）。

## 使用者已確認的偏好、專案例外及原因
- 版本標記：`v002 · Beta`（`version.js` 維持標準 `const RELEASE = 'v002';`，`· Beta` 僅呈現於 UI 與公開目錄標籤）。
- R053 分享歸類：屬純個人即時工具，分享按鈕置於「？」說明頁頂端，只分享正式網址 `https://peterkuo.github.io/delay-mirror/`，不含任何影像或個人參數。
- R042 署名：`v001 · Beta by TaiOne` 為頁首可選取、不可點擊之純文字；說明底部附「查看 TaiOne 的其他應用程式 ↗」外開連結（`offline.html` 轉為純文字以維持零 `href=` 靜態約束）。
- 裝置定位：全裝置工具（行動裝置優先，桌面保留完整滑鼠＋鍵盤快捷鍵）。無 Siri 捷徑、無多份安裝需求（本機僅記語言與預設延遲／鏡像偏好）。
- 無聲音訊：不使用 Web Audio 或 `<audio>`，`getUserMedia` 明確指定 `audio: false`。

## 檔案分工、資料保存、版本與快取機制
- `index.html` / `style.css` / `app.js`：極簡無印風格介面與 Canvas Ring Buffer 引擎。
- `locales.js`：完整 18 語系（預設自動偵測首選語言，不支援時回退英文）。
- `site.js` / `sw.js` / `download.js` / `versions.js` / `version.js`：沿用 `webapp-kit` 範本架構（瀏覽器自動查版、安裝版手動更新、歷史版本按需讀取、GoatCounter `/delay-mirror/` 固定路徑統計）。
- 資料保存：影像僅存本機 RAM JPEG Blob 環狀緩衝（`MAX_WIDTH=640`, `MAX_HEIGHT=480`, `15 fps`, 上限 `10s / 165 格`含 1 秒緩衝餘裕, 硬上限 `10 MB`）；偏好存 `delay-mirror.prefs`（`schemaVersion: 1`）與 `delay-mirror.language`。

## 單檔離線版產生與驗收、授權和素材來源
- 由 `node tools/offline.mjs` 產生 `offline.html`（內嵌 CSS、JS、MIT 授權全文，移除外部 `href`/`src` 與統計腳本）。
- 圖示由 `node tools/icons.mjs` 以純 Node SVG-like SDF 演算法原創繪製（180 / 192 / 512 PNG）。
- 授權：MIT License（© 2026 TaiOne）。零外部執行期 CDN。

## 本次更新的通用偏好與範本同步狀態
- 2026-12-25：開工前已讀取 `C:\projects\webApp\AGENTS.md`、`webapp-kit\AGENTS.md`、`START.md`、`docs\TASTE.md`、`design.md`、`languages.md`、`legal.md`、`publishing.md`。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- 待完成驗收與發布後更新。

## 本機預覽、測試、建置及發布指令
```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```
從 `C:\projects\webApp\webapp-kit` 執行：
```sh
node tools/stability-lint.mjs delay-mirror
node tools/stability-smoke.mjs delay-mirror
node tools/publish-app.mjs delay-mirror --publish --queue
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 預期目的地：`peterkuo/delay-mirror`（public、`main` 根目錄、`https://peterkuo.github.io/delay-mirror/`）。
- 狀態：實作與驗收完成後依 `gh-throttle.mjs` 節流狀態辦理建倉與發布。

## 已測項目與結果、實機待測項目
- 2026-12-26（`v002` 依 `docs/REVIEW.md` 修繕完成）：
  - 修復 `10s` 延遲模式「150 格僅 149 間隔（9.93s < 10.0s）」數學死結，將 `MAX_FRAMES` 擴充至 `165`（給足 1 秒餘裕，仍嚴守 10 MB 硬上限）並改用精準 `FRAME_INTERVAL_MS` 節流。
  - 修復暫停狀態 rAF 60/120Hz 空轉耗電（`pauseAt()` 停止迴圈、`togglePause()` 與 `visibilitychange` 恢復時重啟）。
  - 修正縮放拖曳在 `object-fit: contain` 非 4:3 視窗下 X/Y 軸不等速與播放中拖曳頓挫，並補齊測試模式暫停切換鏡頭即時重繪與外接鏡頭熱插拔重檢。
  - 強化行動端人體工學與基準：`.hud-btn`（`#stopCam`、`#zoomBadge`）升格為 `44×44px`、`#stopCam` 改為防誤觸雙擊確認（R099）、下修手機直向 `--top-gap` 釋放鏡面空間、`#toast` 升格為 Top Layer `popover="manual"`（R098）、待機態將「開啟鏡頭」與「離線測試畫面」移至底部拇指熱區（固定高度零跳動，待機並支援 `Enter`/`Space` 啟動）、全 18 語系去除工程師腔改為生活安心文案。
  - 驗證結果：`node tools/offline.mjs` 重建離線單檔、`node --test tools/verify.mjs` 19/19 PASS、`stability-lint.mjs delay-mirror` 0 error / 0 warn、`stability-smoke.mjs delay-mirror` 5/5 gates PASS。
- 歷史紀錄（`v001`）：深度無頭 Edge CDP 互動驗證與視覺檢查 PASS，詳見先前交接紀錄。
- 待實機驗證：iOS Safari / Android Chrome 前後鏡頭切換、長時 10 秒緩衝記憶體表現與主畫面獨立安裝模式。

## 已知限制與下一步
- 區網 HTTP（如 `http://192.168.x.x`）與 `file://` 環境瀏覽器通常限制 `getUserMedia` 即時鏡頭，可改用「離線測試畫面」驗證延遲、逐格與縮放。
- 建倉前偵測到 `gh-throttle`（`createRepository`）處於 GitHub 次要速率限制冷卻至 `2026-12-25T07:52:24.046Z`，將於冷卻結束後取得節流許可並完成 `peterkuo/delay-mirror` 建倉、推送、Pages 啟用與 `webApps` 投遞箱同步。

- 2026-12-27 (v003): 依 R105/R154 補齊 `[hidden] { display: none !important; }` / `#toast:not(:popover-open):not(.show)` 防護，`stability-lint` 0 錯誤與 `stability-smoke` 8/8 通過。
