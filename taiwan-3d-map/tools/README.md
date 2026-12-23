# 台灣 3D 地景：資料烘製工具

子站延遲載入的資料與地形更正表都由這裡的腳本產生：

| 檔案 | 內容 | 來源與授權 |
| --- | --- | --- |
| `quakes.json` | 1973 年起規模 4 以上地震、PB2002 板塊邊界 | USGS ComCat（公有領域）；PB2002（ODC-BY 1.0） |
| `cycling.json` | 環島 1 號線每 100 m 取樣、高程、補給點 | OpenStreetMap 關係 5752808 與 Overpass（ODbL 1.0）；Terrarium 高程 |
| `trails.json` | 林業保育署 117 條自然步道與軌跡 | data.moa.gov.tw 步道基本資料、data.gov.tw「自然步道軌跡圖」KMZ（政府資料開放授權條款第 1 版） |
| `peaks.json` | 百岳名單、測高、座標 | 中文維基百科「台灣百岳」（CC BY-SA 4.0）、Wikidata（CC0）、OSM（ODbL） |
| `dawn.json`、`dusk.json` | 導覽點、百岳與署方登山預報點東側、西側 260 km 內的稜線仰角與看得到海平線的方位，換算「幾點見光」「幾點隱入山後」用 | Terrarium 高程（AWS Terrain Tiles）；登山預報點座標取自中央氣象署開放資料 |
| `dem-fix.json` | zoom 8–12 地形圖磚的壞值更正表：格子序號與正確高程 | Terrarium 高程，以 zoom 13 為真值 |
| `sky.png` | 觀星圖的光害格網，0.02 度一格：全天人造光與自然夜空亮度的比值，值 = 56 × log10(比值) + 113 | VIIRS DNB 每月無雲合成（Earth Observation Group／NOAA NCEI），世界銀行 Light Every Night（CC BY 4.0）；模型為 Duriscoe 等人 2018 |

## 重建步驟

在 repo 根目錄執行。需要 Node.js 20 以上；`elevate.mjs` 另需 Playwright 與 Chromium（`npm install` 後 `npx playwright install chromium`，或以 `--playwright=<playwright 套件目錄>` 指定既有安裝）。

```bash
node taiwan-3d-map/tools/fetch.mjs
node taiwan-3d-map/tools/bake-quakes.mjs --out=.cache/out
node taiwan-3d-map/tools/prepare-travel.mjs
node taiwan-3d-map/tools/elevate.mjs
node taiwan-3d-map/tools/bake-travel.mjs --out=.cache/out
node taiwan-3d-map/tools/bake-dawn.mjs --out=.cache/out
node taiwan-3d-map/tools/bake-sky.mjs
```

- `scan-dem.mjs` 找出縮小圖磚的壞值，約 100 秒、下載約 4,000 張圖磚。來源圖磚自 2017 年起沒有更新，平常不必重跑；重跑後要接著重跑 `bake-dawn.mjs`，稜線才會用到新的更正表。
- `bake-dawn.mjs` 不需要前面幾步的快取，約 1 分鐘。導覽點座標或海拔、百岳名單有變動時要重跑；`weather` 測試組會檢查是否對得上。
- `bake-sky.mjs` 只讀十二個月檔案裡涵蓋臺灣的圖塊，第一次約 1 分鐘、約 100 MB，之後用系統暫存資料夾裡的副本。要換年度時改檔頭的月份清單；格網範圍與換算式同時寫在 `即時天氣.js`，兩邊要一致。

- `fetch.mjs` 可只更新部分來源，例如 `node taiwan-3d-map/tools/fetch.mjs quakes`。每個來源的擷取日期與版本（OSM 關係版本、維基 revid）記在快取的 `meta.json`，烘製時寫進輸出檔的 `retrieved` 欄位。
- 快取預設在 `.cache/taiwan-3d-map/`（不納入版本控制），可用 `--cache=<目錄>` 改位置。
- 不加 `--out` 時直接覆寫 `taiwan-3d-map/` 的上線資料。建議先輸出到暫存目錄，比對筆數與統計後再覆寫，並同步更新子站「關於」的資料說明與 `修訂紀錄.md`。
- `bake-travel.mjs` 寫檔前會和輸出目錄現有的檔案比對。以下情況一律停下、不寫任何檔案：軌跡下載失敗、步道或有軌跡的步道變少、補給點少一成以上、百岳缺座標、高程缺值超過 1%。確認是預期的變化（例如官方下架步道）後，再加 `--allow-missing` 重跑。

## 已知的資料處理

- **Overpass 常滿載**：`fetch.mjs` 依序換三個端點（overpass-api.de、maps.mail.ru 鏡像、private.coffee），查詢回應帶 `remark` 也視為失敗。各來源互不影響：某個來源失敗時，它的快取檔與 `meta.json` 紀錄維持舊的，其餘照常下載，最後以結束碼 1 列出未完成的來源。
- **隧道與橋樑**：地形面量到的是山頂與谷底，環島路線改以兩端路面內插；隧道錨點取洞口外 1 km 內最低點。不處理會多算約 1,500 m 爬升。
- **Terrarium 資料空洞**：z14–z15 偶有單點掉到 −1,998 m，環島取 z13；步道取 z14 後以前後 3 點中位數去尖刺（門檻 60 m）。
  - 2.4.0 起，子站解碼 z12 以上圖磚時會把比 8 鄰點中位數低 400 m 以上的像素補成中位數（`app.js` 的 `despike`）；`elevate.mjs` 透過子站的 `elevationAt` 取高程，也一起套用。
  - 以 2026-11-03 的原始輸入重跑：`cycling.json`、`peaks.json` 逐位元相同；`trails.json` 只有 049（主線爬升 238→241 m、下降 302→305 m）與 139（下降 529→530 m）不同。上線的 `trails.json` 仍是 2.3.0 烘製版，下次重建時會換成新值。
- **步道主線**：軌跡分段端點相距 80 m 內視為同一節點，取最長簡單路徑為主線，自海拔最低的入口出發。
- **百岳座標**：Wikidata 與 OSM 兩個候選點各在 ±120 m 內找地形最高點；都在公告測高 ±40 m 內時採 OSM 山頂節點，否則選最接近公告測高者。
- **軌跡下載失敗**：個別資料集偶爾連線失敗（例如 2.2.0 擷取時的 023）。`meta.json` 的 `trails.failed` 會列出代碼，`bake-travel.mjs` 也會因此停下；重跑 `fetch.mjs trails` 即可。
- **步道入口沒有高度**：主線方向取「最低的入口」，入口高度空白時比較結果不可靠（例如 067、152），沿用 2.2.0 的作法，尚未修正。
