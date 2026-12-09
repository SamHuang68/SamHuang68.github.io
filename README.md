# 原作分類微調首頁

版本 **3.5.15**，子站 `taiwan-3d-map/` 升級至 **2.10.0**：新增「山影與日照時數」（「圖層與模擬」→「日照時間」下方，程式在第一次用到時才載入的 `taiwan-3d-map/sunshade.js`）。打開「真實山影」，地形的影子會依日照時間滑桿的時刻與季節投在 3D 地形上：拖滑桿就看得到清晨中央山脈的影子蓋住西側山谷、傍晚換到東側。按「日照時數地圖」，以選定的日期（今天、春分、夏至、秋分、冬至）讓一天的山影約 2.4 秒掃過畫面中央，再畫成每一處一天直射陽光幾小時的色階；面板列出陸地平均直射時數、沒有山擋時的時數與不到 4 小時的陸地比例，游標移到地圖上可看海拔、直射時數、比沒有山擋少多少、第一道與最後一道陽光，以及一天中照得到的時段。計算含地球曲率與大氣折射；地形約 70–140 m 一格，不含建物、樹木與雲，只算直射。可視範圍的地形格網改為兩個模組共用。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.14** 說明：版本 **3.5.14**，子站 `taiwan-3d-map/` 升級至 **2.9.0**：新增「可視範圍」（工具列或快捷鍵 V，程式在第一次用到時才載入的 `taiwan-3d-map/viewshed.js`）。在地圖上點一下、選四個情境之一（玉山主峰、雪山主峰、合歡山武嶺、台北 101 觀景台），或在導覽點與百岳介紹卡按「視域」，就從觀測點朝四周每一格投射視線（含地球曲率與大氣折射），算出半徑 30／80／150 km 內看得到哪裡。結果以燈塔式掃描動畫鋪在 3D 地形上：看得到的陸地亮金、海面淡青、看不到的壓暗；面板附各方位最遠可見距離的雷達圖、看得到的百岳與導覽點，可改眼高與半徑；游標移到看不到的地方，會說明被哪道稜線擋住、要再高多少才看得到。地形約 70–280 m 一格，不含建物、樹木與天氣。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.13** 說明：版本 **3.5.13**，子站 `taiwan-3d-map/` 2.8.3 修正介紹卡底部按鈕列放不下：導覽點卡片 6 顆、百岳卡片 7 顆按鈕原本擠在同一列，「分享」「›」與 GPX 下載鈕超出卡片，要在卡片裡橫向捲動才看得到。現在放不下時換到第二列，所有按鈕與文字都保留、順序不變，「›」固定在最右。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.12** 說明：版本 **3.5.12**，子站 `taiwan-3d-map/` 2.8.2 修正地形圖磚讀取逾時後不會重抓：網路或電腦慢時，讀取超過 12 秒的地形圖磚原本會一直停在失敗狀態，地形暈渲缺一塊，要把鏡頭移開再回來才補上。現在逾時會用新的 12 秒再讀一次，第二次仍失敗才放棄，所以最多等 24 秒。地圖、游標高程、剖面、環景與海嘯走時共用的地形讀取都適用。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.10** 說明：版本 **3.5.10**，子站 `taiwan-3d-map/` 升級至 **2.8.0**：新增「海嘯走時模擬」（工具列或快捷鍵 T，程式在第一次用到時才載入的 `taiwan-3d-map/tsunami.js`）。在海上點一下、選四個情境之一，或在地震目錄的彈窗按「海嘯走時」，就以 Terrarium 水深格網（約 2.2 km 一格）和長波波速 √(g·h) 算出第一波到達台灣與鄰近 22 處港口的理論時間，3D 地圖上播放波前與等時線，游標可讀水深與波速。2024 年花蓮外海地震的情境附上與那國島實測對照。只算到達時間，不算浪高與溢淹。同版也修正 2.0.0 起的既有問題：WebKit（Safari）偶爾在樣式表套用前就建立地圖，畫布只畫在畫面上方、下方全黑。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.9** 說明：版本 **3.5.9**，子站 `taiwan-3d-map/` 升級至 **2.7.0**：整合三大地球物理、山地日照與生理大氣專業解算模組——（1）**山谷真實見光時窗與全年三節氣太陽軌跡儀（Topographic Insolation & Solar Envelope）**：耦合 360° Terrarium DEM 地形射線與 NOAA 天文太陽軌跡方程，於環景天際線疊繪夏至／春秋分／冬至全年日照包絡弧與今日直照時段（`☀↑` 東稜見光 → `☀↓` 西稜入影、全日直照時數與地形遮蔽損耗）；（2）**震源剖面地球物理定量解算（Seismogenic Physics Analyzer）**：即時計算地震剖面之 Aki–Utsu 最大概似法 Gutenberg–Richter $b$ 值、累積地震矩輻射能量（`PJ/TJ` 與等效規模 $M_w$）、淺層地殼地震佔比，並對隱沒帶自動擬合繪製 **Wadati–Benioff 板塊隱沒界面曲線**與隱沒傾角；（3）**高山標準大氣物理包絡線（ICAO 氣壓、有效含氧量 %、Clausius–Clapeyron 水沸點 °C）與路線「4 色坡度結構光譜 & Naismith–Scarf 體能等效平路里程」**。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.8** 說明：版本 **3.5.8**，子站 `taiwan-3d-map/` 升級至 **2.6.0**：新增 360° 真實山稜天際線與破稜日出指認儀（PeakFinder 模式）、A↔B 雙點通視分析（Line-of-Sight）、互動式「落雨順流追蹤（Raindrop Hydrology Trace）」、個人 GPX 軌跡拖曳／選檔匯入 3D 飛覽室、高山雲海逆溫層模擬器（500–3,500 m），並修復左上品牌標題與窄螢幕抽屜工具列疊字問題。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.7** 說明：版本 **3.5.7**，子站 `taiwan-3d-map/` 2.5.1 依 NVDA 2026.3 實測修正介紹卡的螢幕閱讀器播報：換卡片時依畫面順序念一次，不再拆成零碎片段亂序念出。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.6** 說明：版本 **3.5.6**，子站 `taiwan-3d-map/` 2.5.0 把旅遊專項的程式拆成第一次用到時才載入的 `taiwan-3d-map/travel.js`（首屏 `app.js` gzip 55.8 → 41.2 KB），百岳卡片的日出時間會隨時間自動更新，並依 axe-core 檢測修正三處無障礙問題。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.5** 說明：版本 **3.5.5**，子站 `taiwan-3d-map/` 2.4.0 百岳卡片新增日出時間與方位、剖面可用鍵盤操作並附螢幕閱讀器摘要、修補 Terrarium 高縮放地形壞值，夜光圖磚改為需要時才載入（首屏少約兩成流量）；首頁卡片文案補上地震與旅遊專項。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.4** 說明：版本 **3.5.4**，子站 `taiwan-3d-map/` 2.3.0 新增 GPX 匯出（環島全程含每日終點、單日、爬坡、步道與百岳），並把資料重建腳本收進 `taiwan-3d-map/tools/`（見該目錄 README）、子站定向回歸收進 `scripts/qa-taiwan-3d.mjs`（`--browser=chromium|webkit|firefox`）。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.3** 說明：版本 **3.5.3**，子站 `taiwan-3d-map/` 2.2.0 新增「旅遊專項」分頁：自行車環島（環島 1 號線全線距離、爬坡、每日行程、補給間距與虛擬騎乘，`cycling.json`）、健行步道（林業保育署 117 條步道與軌跡，`trails.json`）與百岳（100 座名單、登頂紀錄，`peaks.json`），可用 `#bike`、`#trail=<代碼>`、`#peak=<排名>` 分享。詳見[修訂紀錄](修訂紀錄.md)。

以下保留 **3.5.2** 說明：版本 **3.5.2**，子站 `taiwan-3d-map/` 2.1.0 新增「地震與板塊」：USGS 地震目錄（1973 年起規模 4 以上，`taiwan-3d-map/quakes.json` 快照＋即時補抓）、逐年播放、PB2002 板塊邊界，以及琉球／馬尼拉隱沒帶與花東碰撞帶的震源剖面（`#section=ryukyu|manila|collision`）。

以下保留 **3.5.1** 說明：版本 **3.5.1**，子站 `taiwan-3d-map/` 改版為 2.0.0「台灣 3D 地景」（MapLibre 全螢幕 3D 地球、即時衛星與實測地形）；舊版保留於 `taiwan-3d-map/classic.html`，首頁卡片縮圖同步更新。

以下保留 **3.5.0** 說明：版本 **3.5.0**，新增公開子站「3D 台灣數位孿生導覽」（Taiwan 3D Digital Twin，`taiwan-3d-map/index.html`，對應 `https://samhuang68.github.io/taiwan-3d-map/`）與首頁專案卡片 `data-node="11"`。

以下保留 **3.4.2** 及更早版本說明：版本 **3.4.2**，已獲核准發布的專案卡片圖片版本。實際來源／merge SHA、PR、CI與部署核對見 `C:/Users/Sam/AI-Workspace/docs/portal/homepage-card-art/release.md`；不以版本號宣稱已部署。

本輪只替10張既有作品卡片加入短幅圖片：NVM技術圖、製程晶圓照片、學習與音樂公開介面、硬體與Arcade既有主視覺、D2R官方完整封面，以及3張不展示私有內容的主題圖。維持原背景、玻璃卡片、網格、導航圖示與全部URL。英文基礎HTML和繁中切換延續；新增alt、圖說、備援及來源說明皆雙語。素材詳見 [來源紀錄](assets/card-art/sources.md)。

NucBox本機預覽 <http://127.0.0.1:4184/#professional>，休閒區 <http://127.0.0.1:4184/#leisure>。不是公開網址，未新增tunnel。候選SHA、8組限定驗證、實看與獨立複核見 `C:/Users/Sam/AI-Workspace/docs/portal/homepage-card-art/handoff.md`。

以下為保留的3.4.1及更早版本說明；3.4.1發布證據見 `C:/Users/Sam/AI-Workspace/docs/portal/homepage-nav-icons/release.md`。

本輪只為 Professional／Leisure／Contact 加入晶片、遊戲＋音符、對話卡 SVG 小圖示，保留原生連結與標籤。當前 hash 以細框與底線標示；鍵盤焦點另有外框。不新增分類、不改其他內容。候選預覽 http://127.0.0.1:4183/ 僅在 NucBox 可讀；完整 SHA、限定驗證與截圖見 `C:/Users/Sam/AI-Workspace/docs/portal/homepage-nav-icons/handoff.md`。下列說明保留原作分類微調的設計來源與既有操作。

本候選直接從首次重整PR #10之前的原作 `c389121b424582c8a75f155cab95ef2d33003e55` 建立；其index.html blob為 `de539f3595f21dd3a1649c8dbe2b534396ac1bfc`，與最初核實來源一致。不是從Editorial、Studio或雙頁方案繼續改造。

保留原作晶圓背景、色彩token、緊湊首屏、頂部導覽、半透明圓角卡片、字型及互動。整份原styles.css保留，只追加同頁分組與少量對齊規則；背景JPEG、effects.js及audio-engine.js沒有修改。

## 分類與內容

- Professional：NVM、半導體製程、E-Learning、Hardware、Taiwan 3D Digital Twin（3D 台灣數位孿生導覽）；桌面局部2欄。
- Leisure：光汐工作站、Arcade、D2R；沿用原三欄。
- 私人工作區：OIP、TW Pulse、武將典藏折疊保留，仍有權限提示；TW Pulse明示模擬資料、非目前Stock Terminal、沒有真實行情服務。

七個公開入口與三個私人目的URL完全保留。同頁原生導覽取代Node序號主導覽；內部data-node及舊Node搜尋別名保留。用途文字、較短描述與最多三個標籤改善閱讀，未替目的網站背書或重新驗證其功能。數字統計只表示本頁分類數量，不再顯示未核實的Engines等統計。

姓名及公開GitHub個人入口只在Contact，沿用原philosophy收合區的形狀。沒有增加品牌宣言、案例敘事、大型圖解或作品截圖。

## 語系與原互動

完整英文基礎HTML，包含title、description、lang、可及名稱及私人文字；無JavaScript也能使用原生導覽、Contact與私人收合。語言與搜尋控制在無JS時隱藏。

JS初始優先順序：有效`?lang=en|zh` → `portal_language_choice_v1`內有效的`{language,source:"explicit"}` → EN。不依瀏覽器中文、不採用舊版自動寫入的`sh_portal_lang`，初始化不保存偏好。只有手動選擇才保存，並更新當頁query；storage受阻仍能切換，沒有query的新進入仍為英文。

原搜尋dialog、Ctrl+K／⌘K、鍵盤選取、Escape與焦點返回保留；音效預設靜音，X-Ray圖層、canvas、卡片光澤、捲動行為沿用原作。所有Contact連結都能在同hash下重新展開收合內容。

## 本機預覽與驗證

一般預覽：工作樹執行`node scripts/serve-local.mjs`，預設<http://127.0.0.1:4176/>，可用PORT設定連接埠。本輪專用比較器在<http://127.0.0.1:4181/>，直接候選<http://127.0.0.1:4181/candidate/>、原作<http://127.0.0.1:4181/original/>。僅NucBox loopback，沒有公開預覽或tunnel。

驗證前使用既有verification_gate.py列出變更、案例與依賴：

- `node scripts/check-original-refined.mjs`：語法、雙語、版本、分類及11個專案URL（含原10個URL與新增之3D台灣數位孿生導覽），預設不讀取歷史Git物件。
- 加`--baseline-proof`才比較指定原作的CSS／背景／互動引擎，需完整原作Git物件；本輪已實際執行通過。
- `node scripts/qa-original-refined.mjs`：預設使用套件playwright、4176本機預覽與相對qa-artifacts目錄。可用`--playwright`／PLAYWRIGHT_MODULE、`--base`／PORTAL_BASE_URL、`--out`／PORTAL_EVIDENCE_DIR配置。`--only=<名稱片段>`只執行指定案例。
- 本輪外部比較器測試只在明示`--comparison=http://127.0.0.1:4181/`時執行，不是一般checkout的必要服務。

main 的歷史QA腳本保留原位，標準npm入口指向新契約的限定檢查，不執行舊版中文預設／未分類的期望。本輪12個不同案例通過；Contact重複開啟補驗取代原同名案例，其餘成功證據沿用，沒有全站掃描或子站測試。

實際環境為NucBox Chromium145／Playwright1.58；原作與候選同樣載入原Google字型、同樣1440×1000／390×844及reduced motion，另測320px、200%文字。手機為viewport，非真機。未驗其他瀏覽器、讀屏聽讀、音效聽感或子站功能。

精確SHA、前後截圖、收據及限制見`C:/Users/Sam/AI-Workspace/docs/portal/homepage-original-refined/handoff.md`。既有歷史見[修訂紀錄](修訂紀錄.md)。發布分支從最新 main `75f82845e7fbe115d360739a751515b2c42766f4` 建立，僅整合核准候選 `8b97d2204ea6c74de73a8bd920b6fb7d3f8803d0` 的首頁檔案，保留 main 其餘檔案與完整修訂歷史。保留已發布的 #knowledge／#engineering／#creative／#about 書籤，對應現有區塊，沒有新增版面。精確來源、CI、部署與正式驗證見 `C:/Users/Sam/AI-Workspace/docs/portal/homepage-original-release/release.md`。
