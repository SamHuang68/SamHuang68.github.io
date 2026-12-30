/**
 * @fileoverview Sam Huang Project Portal — Application Runtime
 * Semiconductor & Systems Portal with Interactive Silicon Canvas,
 * Bilingual i18n (ZH/EN), Card Specular Tracking, and Telemetry Counters.
 */

"use strict";

/* ══════════════════════════════════════════════════════════════════════════════
   雙語詞典 (BILINGUAL DICTIONARY - TRADITIONAL CHINESE / ENGLISH)
   ══════════════════════════════════════════════════════════════════════════════ */
const I18N = {
  zh: {
    art_unavailable: "預覽圖片暫時無法載入",
    art_credits: "圖片來源與授權標示",
    art_source: "來源",
    wafer_credit: "晶圓照片：Rob Bulmahn；畫面採局部裁切。",
    d2r_credit: "Diablo II: Resurrected 圖像與商標 © Blizzard Entertainment, Inc.，保留所有權利。本專案為非官方玩家參考工具，與 Blizzard 無隸屬或背書關係。",
    project_credit: "其他圖片沿用公開專案主視覺或介面局部。私人典藏與模擬資料圖為中性示意，不展示私人內容。圖片為預覽，非即時嵌入或專案功能驗證。",
    art_01_alt: "NVM 技術示意主視覺",
    art_01_caption: "記憶單元技術示意",
    art_07_alt: "Rob Bulmahn 拍攝的圖案化矽晶圓",
    art_07_caption: "矽晶圓晶粒圖案",
    art_03_alt: "公開 E-Learning 首頁介面局部",
    art_03_caption: "公開介面局部",
    art_04_alt: "既有專案的迷你電腦與外接顯示卡示意圖",
    art_04_caption: "既有專案示意圖",
    art_09_alt: "公開音樂工作站的合成器與琴鍵介面；原圖包含雙語標籤",
    art_09_caption: "公開介面・原圖含雙語",
    art_02_alt: "公開 Arcade 遊戲主視覺中的西洋棋棋子",
    art_02_caption: "Arcade 西洋棋主視覺",
    art_10_alt: "Diablo II Resurrected 官方紅兜帽骷髏與遊戲標誌主視覺",
    art_10_caption: "© Blizzard Entertainment・非官方玩家專案",
    art_05_alt: "公開安全儲存示意圖，非私人簡報預覽",
    art_05_caption: "公開示意圖・需權限",
    art_06_alt: "中性介面示意圖；圖表為虛構，非市場行情",
    art_06_caption: "示意圖・模擬資料",
    art_08_alt: "中性畫框剪影，非私人典藏內容",
    art_08_caption: "示意圖・不展示私人內容",
    art_11_alt: "衛星影像覆蓋在實測 3D 地形上的玉山山脈鳥瞰",
    art_11_caption: "3D 地形與 GIS 介面局部",
    art_12_alt: "300mm 矽晶圓剖面與放大 SoC 處理器晶片等角視覺圖",
    art_12_caption: "晶圓與 SoC 全流程視覺",
    brand_sub: "半導體 IP · 系統架構",
    skip_projects: "跳至專案",
    home_label: "專案入口首頁",
    nav_label: "全域導覽",
    language_label: "語言切換",
    top_label: "回到頁首",
    command_label: "搜尋與指令",
    nav_projects: "專業",
    nav_philosophy: "Contact",
    status_online: "12 專案資源",
    hero_telemetry: "PROJECT PORTAL · TAIWAN 2026 · SILICON ARCHITECTURE",
    hero_headline_1: "從架構規劃",
    hero_headline_2: "到可探索的專案",
    hero_mission: "半導體知識、工程工具與互動作品，依專業或休閒探索。",
    cta_explore: "探索專案",
    cta_github: "Contact",
    metric_nodes: "專業",
    metric_live: "休閒",
    metric_arcade: "公開入口",
    metric_tracks: "需權限",
    matrix_kicker: "知識與工程",
    matrix_title: "專業",
    matrix_subtitle: "半導體、工程參考與學習資源。",
    sub_semi_title: "半導體與矽工程知識體系",
    sub_semi_count: "3 座知識中心",
    sub_eng_title: "工程系統、互動學習與數位孿生",
    sub_eng_count: "3 項平台",
    badge_live: "公開網站",
    badge_source: "私人儲存庫",
    node01_domain: "SEMICONDUCTOR IP · RESEARCH",
    node01_desc: "透過 OTP、MTP、eFlash、PUF 與技術文獻，探索非揮發性記憶體及安全儲存。",
    node01_action: "記憶體與安全",
    open_hub: "Open Hub",
    node02_domain: "INTERACTIVE SYSTEMS · ARCADE",
    node02_title: "多元遊戲大廳",
    node02_desc: "在瀏覽器探索棋盤、策略、空間益智與街機遊戲。",
    node02_action: "瀏覽器遊戲",
    enter_arcade: "Enter Arcade",
    node03_domain: "數理 · 程式 · 語言",
    node03_desc: "數理、程式與語言的互動練習及學習資源。",
    node03_action: "學習",
    start_learning: "Start Learning",
    node04_domain: "HARDWARE · ENGINEERING PROFILE",
    node04_desc: "開發工作站、硬體規格與本機算力配置參考。",
    node04_action: "硬體",
    view_rig: "View Rig",
    node07_domain: "SEMICONDUCTOR FAB · PROCESS HUB",
    node07_title: "Semiconductor Knowledge Hub",
    node07_desc: "從 FEOL、BEOL 到 CMOS 等整合技術，探索晶圓製造、製程整合與先進封裝。",
    node07_action: "半導體製程",
    node12_domain: "IC ARCHITECTURE · RTL · SIGNOFF",
    node12_title: "IC Design Knowledge Hub",
    node12_desc: "6 大支柱 24 章完整積體電路設計知識中心：涵蓋 SoC 架構、RTL、UVM/DFT、合成與 STA、P&R Signoff、類比記憶體與矽後驗證。",
    node12_action: "IC 設計",
    node09_domain: "BROWSER MUSIC · CREATION STUDIO",
    node09_title: "光汐工作站",
    node09_desc: "在瀏覽器探索音色、演奏與編曲的音樂工作站。",
    node09_action: "音樂工作站",
    node10_domain: "GAME DATA · BUILD SIMULATOR",
    node10_title: "聖休亞瑞典藏中樞",
    node10_desc: "暗黑破壞神 II：獄火重生的配裝模擬，以及技能、裝備與符文之語資料入口。",
    node10_action: "D2R 資料",
    node11_domain: "3D GLOBE · SATELLITE & TERRAIN",
    node11_title: "3D 台灣數位孿生導覽",
    node11_desc: "在 3D 地球上飛覽台灣：即時衛星影像與實測地形、80 處導覽點與主題路線、日照與海平面模擬、地震、板塊、海嘯走時、可視範圍、日照時數與集水區，以及自行車環島、步道與百岳攻略。",
    node11_action: "3D 數位孿生",
    node05_domain: "私人簡報 · 本機展示",
    node05_desc: "Secure Storage／OIP 私人技術簡報與本機展示工作區，整理硬體信任根（RoT）及非揮發性記憶體安全參考架構。",
    node05_action: "私人簡報",
    view_repo: "需 GitHub 存取權限",
    node06_domain: "私人介面原型 · 模擬資料",
    node06_desc: "私人模擬資料介面原型，非目前 Stock Terminal，沒有真實行情服務；需 GitHub 存取權限。",
    node06_tag_modules: "私人原型",
    node06_tag_data: "模擬資料",
    node06_tag_prototype: "介面原型",
    node06_action: "模擬資料",
    node08_title: "光榮頭像典藏 Portal",
    node08_domain: "武將頭像 · 私人典藏",
    node08_desc: "私人武將臉譜與三國歷代立繪典藏（已移出 GPT 登入綁定，僅作私人註記免登入）；收錄於私人 GitHub 儲存庫。",
    node08_action: "免登入註記",
    node13_title: "人物能力數值 Portal",
    node13_domain: "能力數值 · 42 部經典作品",
    node13_desc: "收錄 42 部光榮經典作品、24,477 筆人物能力總表，支援跨系列切換、多關鍵字 AND 篩選、排序與 CSV 匯出（免登入）。",
    node13_action: "能力數值總表",
    art_13_caption: "42 部作品 · 24,477 筆人物能力",
    badge_private_site: "私人網站",
    badge_private_notice: "私人典藏 · 免登入",
    owner_login: "限擁有者登入",
    open_portal_no_login: "前往私人庫",
    open_roster_portal: "開啟能力數值 Portal",
    philo_kicker: "CONTACT",
    philo_heading: "Sam Huang",
    philo_p1: "透過公開 GitHub 個人頁查看專案紀錄與原始碼。",
    philo_p2: "作品涵蓋公開網站、私人簡報與介面原型；私人資源仍需權限。",
    footer_desc: "半導體 · 工程 · 互動專案",
    back_to_top: "TOP",
    page_title: "半導體與系統｜專案入口",
    page_description: "知識、工程、學習、音樂與遊戲，依專業與休閒整理入口。",
    brand_title: "專案入口",
    nav_leisure: "休閒",
    leisure_kicker: "音樂與遊戲",
    leisure_title: "休閒",
    leisure_subtitle: "聲音探索、瀏覽器遊戲與 D2R 資料工具。",
    private_title: "私人工作區",
    private_note: "需存取權限，以下資源僅供具權限者使用。",
    contact_github: "GitHub 個人頁",
    footer_title: "專案入口",
    scroll_projects: "往下探索專案",
    node01_role: "記憶體與安全",
    node07_role: "半導體製程",
    node03_role: "學習",
    node04_role: "硬體",
    node09_role: "音樂工作站",
    node02_role: "瀏覽器遊戲",
    node10_role: "D2R 資料",
    node05_role: "私人簡報",
    node06_role: "模擬資料",
    node08_role: "頭像典藏 Portal",
    node13_role: "能力數值 Portal",
    node13_tag0: "能力數值",
    node13_tag1: "42 部作品",
    node13_tag2: "免登入",
    node01_tag0: "OTP / MTP",
    node01_tag1: "eFlash",
    node01_tag2: "PUF",
    node07_tag0: "FEOL / BEOL",
    node07_tag1: "製程整合",
    node07_tag2: "封裝",
    node03_tag0: "數理",
    node03_tag1: "程式",
    node03_tag2: "語言",
    node04_tag0: "工作站",
    node04_tag1: "硬體規格",
    node04_tag2: "本機算力",
    node09_tag0: "音色設計",
    node09_tag1: "演奏",
    node09_tag2: "編曲",
    node02_tag0: "棋盤",
    node02_tag1: "策略",
    node02_tag2: "益智",
    node10_tag0: "技能",
    node10_tag1: "裝備",
    node10_tag2: "符文之語",
    node05_tag0: "安全儲存",
    node05_tag1: "NVM",
    node05_tag2: "私人",
    node06_tag0: "模擬資料",
    node06_tag1: "原型",
    node06_tag2: "私人",
    node08_tag0: "武將臉譜",
    node08_tag1: "私人典藏",
    node11_role: "3D 數位孿生",
    node11_tag0: "3D 地形",
    node11_tag1: "衛星影像",
    node11_tag2: "主題路線",
    node12_role: "IC 設計",
    node12_tag0: "RTL / UVM",
    node12_tag1: "STA / P&R",
    node12_tag2: "類比與封裝",
    lang_zh: "繁中"
  },
  en: {
    art_unavailable: "Preview unavailable",
    art_credits: "Image sources & credits",
    art_source: "Source",
    wafer_credit: "Wafer photograph by Rob Bulmahn; displayed crop.",
    d2r_credit: "Diablo II: Resurrected artwork and trademarks © Blizzard Entertainment, Inc. All rights reserved. This is an unofficial fan reference project, not affiliated with or endorsed by Blizzard.",
    project_credit: "Other images reuse public project artwork or interface details. The private archive and simulated-data graphics are neutral illustrations; no private content is shown. Images are previews, not live embeds or proof of project functionality.",
    art_01_alt: "NVM technology illustration",
    art_01_caption: "Memory-cell technology study",
    art_07_alt: "Patterned silicon wafer photographed by Rob Bulmahn",
    art_07_caption: "Patterned silicon wafer",
    art_03_alt: "Detail of the public E-Learning home interface",
    art_03_caption: "Public interface detail",
    art_04_alt: "Existing project illustration of a mini PC and external graphics card",
    art_04_caption: "Existing project visual",
    art_09_alt: "Public music workstation interface with synthesizer controls and piano keys; source contains bilingual labels",
    art_09_caption: "Public interface · bilingual source",
    art_02_alt: "Chess pieces from the public Arcade game artwork",
    art_02_caption: "Arcade chess artwork",
    art_10_alt: "Official Diablo II Resurrected key art with hooded skull and game logo",
    art_10_caption: "© Blizzard Entertainment · Fan project",
    art_05_alt: "Public security illustration, not a preview of private briefings",
    art_05_caption: "Public illustration · access required",
    art_06_alt: "Neutral interface illustration with a fictional chart, not market data",
    art_06_caption: "Illustration · simulated data",
    art_08_alt: "Neutral framed silhouettes, not private archive contents",
    art_08_caption: "Illustration · private contents hidden",
    art_11_alt: "Aerial view of the Yushan range: satellite imagery draped over measured 3D terrain",
    art_11_caption: "3D terrain & GIS · Chinese source",
    art_12_alt: "Isometric 300mm silicon wafer cutaway and magnified SoC processor die",
    art_12_caption: "Wafer & SoC spec-to-silicon visual",
    brand_sub: "Silicon IP · Systems Architecture",
    skip_projects: "Skip to projects",
    home_label: "Project portal home",
    nav_label: "Main navigation",
    language_label: "Language",
    top_label: "Back to top",
    command_label: "Search & commands",
    nav_projects: "Professional",
    nav_philosophy: "Contact",
    status_online: "12 Resources",
    hero_telemetry: "PROJECT PORTAL · TAIWAN 2026 · SILICON ARCHITECTURE",
    hero_headline_1: "From Architecture",
    hero_headline_2: "To Working Projects",
    hero_mission: "Semiconductor knowledge, engineering tools and interactive projects. Browse by Professional or Leisure.",
    cta_explore: "Explore projects",
    cta_github: "Contact",
    metric_nodes: "Professional",
    metric_live: "Leisure",
    metric_arcade: "Public",
    metric_tracks: "Restricted",
    matrix_kicker: "KNOWLEDGE & ENGINEERING",
    matrix_title: "Professional",
    matrix_subtitle: "Semiconductors, engineering references and learning resources.",
    sub_semi_title: "Semiconductor & Silicon Knowledge",
    sub_semi_count: "3 Knowledge Hubs",
    sub_eng_title: "Engineering Systems, Learning & Digital Twin",
    sub_eng_count: "3 Platforms",
    badge_live: "PUBLIC WEBSITE",
    badge_source: "PRIVATE REPOSITORY",
    node01_domain: "SEMICONDUCTOR IP · RESEARCH",
    node01_desc: "Explore non-volatile memory and secure storage through OTP, MTP, eFlash, PUF and technical literature.",
    node01_action: "MEMORY & SECURITY",
    open_hub: "Open Hub",
    node02_domain: "INTERACTIVE SYSTEMS · ARCADE",
    node02_title: "Interactive Game Arcade",
    node02_desc: "Board games, strategy, spatial puzzles and arcade experiences in the browser.",
    node02_action: "BROWSER GAMES",
    enter_arcade: "Enter Arcade",
    node03_domain: "STEM · COMPUTING · LANGUAGES",
    node03_desc: "Interactive practice and learning resources across STEM, computing and languages.",
    node03_action: "LEARNING",
    start_learning: "Start Learning",
    node04_domain: "HARDWARE · ENGINEERING PROFILE",
    node04_desc: "Development workstations, hardware specifications and local compute references.",
    node04_action: "HARDWARE",
    view_rig: "View Rig",
    node07_domain: "SEMICONDUCTOR FAB · PROCESS HUB",
    node07_title: "Semiconductor Knowledge Hub",
    node07_desc: "Wafer fabrication, process integration and advanced packaging, from FEOL and BEOL to CMOS and beyond.",
    node07_action: "SEMICONDUCTOR PROCESS",
    node12_domain: "IC ARCHITECTURE · RTL · SIGNOFF",
    node12_title: "IC Design Knowledge Hub",
    node12_desc: "End-to-end IC design across 6 pillars and 24 chapters: SoC architecture, RTL, UVM/DFT, synthesis, STA, P&R signoff, analog, memory and silicon bring-up.",
    node12_action: "IC DESIGN",
    node09_domain: "BROWSER MUSIC · CREATION STUDIO",
    node09_title: "Guangxi Studio",
    node09_desc: "A browser music workstation for exploring sound, playing and arranging musical ideas.",
    node09_action: "MUSIC STUDIO",
    node10_domain: "GAME DATA · BUILD SIMULATOR",
    node10_title: "D2R Sanctuary Codex",
    node10_desc: "Build simulation and references for Diablo II: Resurrected skills, equipment and runewords.",
    node10_action: "D2R REFERENCE",
    node11_domain: "3D GLOBE · SATELLITE & TERRAIN",
    node11_title: "Taiwan 3D Digital Twin",
    node11_desc: "Fly over Taiwan on a 3D globe: live satellite imagery, measured terrain, 80 guided spots, themed tours, sun and sea-level simulation, earthquakes, plates, tsunami travel times, viewsheds, sunshine hours and catchments, plus cycling, trail and 100-peak guides.",
    node11_action: "3D DIGITAL TWIN",
    node05_domain: "PRIVATE BRIEFINGS · LOCAL DEMOS",
    node05_desc: "Private Secure Storage/OIP briefings and a local demo workspace for hardware Root of Trust and NVM security reference architectures.",
    node05_action: "PRIVATE BRIEFINGS",
    view_repo: "GitHub Access Required",
    node06_domain: "PRIVATE UI PROTOTYPE · SIMULATED DATA",
    node06_desc: "A private simulated-data interface prototype, separate from the current Stock Terminal. No live market data; GitHub access required.",
    node06_tag_modules: "Private prototype",
    node06_tag_data: "Simulated Data",
    node06_tag_prototype: "Interface Prototype",
    node06_action: "SIMULATED DATA",
    node08_title: "Portrait Archive Portal",
    node08_domain: "PORTRAITS · PRIVATE COLLECTION",
    node08_desc: "Private character portrait & Three Kingdoms archive (GPT sign-in removed; private notice only). Stored in the private GitHub repository.",
    node08_action: "NO SIGN-IN",
    node13_title: "Character Stats Portal",
    node13_domain: "STATS · 42 TITLES",
    node13_desc: "Searchable per-title character ability tables across 42 classic KOEI games (24,477 entries) with multi-keyword filtering, sorting, and CSV export.",
    node13_action: "ROSTER PORTAL",
    art_13_caption: "42 titles · 24,477 character rosters",
    badge_private_site: "PRIVATE SITE",
    badge_private_notice: "PRIVATE · NO SIGN-IN",
    owner_login: "Owner sign-in required",
    open_portal_no_login: "Open Private Repo",
    open_roster_portal: "Open Stats Portal",
    philo_kicker: "CONTACT",
    philo_heading: "Sam Huang",
    philo_p1: "Project notes and source repositories are available through the public GitHub profile.",
    philo_p2: "Projects span public websites, private briefings and interface prototypes. Private resources require permission.",
    footer_desc: "Semiconductors · Engineering · Interactive projects",
    back_to_top: "TOP",
    page_title: "Semiconductor & Systems | Project Portal",
    page_description: "Knowledge, engineering, learning, music and games — organized into Professional and Leisure.",
    brand_title: "PROJECT PORTAL",
    nav_leisure: "Leisure",
    leisure_kicker: "MUSIC & GAMES",
    leisure_title: "Leisure",
    leisure_subtitle: "Sound exploration, browser games and D2R reference tools.",
    private_title: "Private workspace",
    private_note: "Access required. These resources are for authorized users only.",
    contact_github: "GitHub profile",
    footer_title: "PROJECT PORTAL",
    scroll_projects: "SCROLL TO PROJECTS",
    node01_role: "MEMORY & SECURITY",
    node07_role: "SEMICONDUCTOR PROCESS",
    node03_role: "LEARNING",
    node04_role: "HARDWARE",
    node09_role: "MUSIC STUDIO",
    node02_role: "BROWSER GAMES",
    node10_role: "D2R REFERENCE",
    node05_role: "PRIVATE BRIEFINGS",
    node06_role: "SIMULATED DATA",
    node08_role: "PORTRAIT PORTAL",
    node13_role: "ROSTER PORTAL",
    node13_tag0: "Ability Stats",
    node13_tag1: "42 Titles",
    node13_tag2: "No Sign-in",
    node01_tag0: "OTP / MTP",
    node01_tag1: "eFlash",
    node01_tag2: "PUF",
    node07_tag0: "FEOL / BEOL",
    node07_tag1: "Process integration",
    node07_tag2: "Packaging",
    node03_tag0: "STEM",
    node03_tag1: "Computing",
    node03_tag2: "Languages",
    node04_tag0: "Workstations",
    node04_tag1: "Hardware specs",
    node04_tag2: "Local compute",
    node09_tag0: "Sound design",
    node09_tag1: "Playing",
    node09_tag2: "Arrangement",
    node02_tag0: "Board games",
    node02_tag1: "Strategy",
    node02_tag2: "Puzzles",
    node10_tag0: "Skills",
    node10_tag1: "Equipment",
    node10_tag2: "Runewords",
    node05_tag0: "Secure storage",
    node05_tag1: "NVM",
    node05_tag2: "Private",
    node06_tag0: "Simulated data",
    node06_tag1: "Prototype",
    node06_tag2: "Private",
    node08_tag0: "Portraits",
    node08_tag1: "Private archive",
    node11_role: "3D DIGITAL TWIN",
    node11_tag0: "3D terrain",
    node11_tag1: "Satellite",
    node11_tag2: "Guided tours",
    node12_role: "IC DESIGN",
    node12_tag0: "RTL / UVM",
    node12_tag1: "STA / P&R",
    node12_tag2: "AMS / Chiplet",
    lang_zh: "ZH"
  }
};

let currentLang = "en";

function applyLanguage(lang, persist = true) {
  const dict = I18N[lang];
  if (!dict) return;
  currentLang = lang;

  document.documentElement.lang = lang === "zh" ? "zh-Hant" : "en";
  document.documentElement.setAttribute("data-lang", lang);

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (dict[key] !== undefined) {
      el.textContent = dict[key];
    }
  });

  document.querySelectorAll("[data-i18n-alt]").forEach(image => {
    image.alt = dict[image.dataset.i18nAlt];
    const source = image.dataset[lang === "zh" ? "imageZh" : "imageEn"];
    if (source && image.getAttribute("src") !== source) image.src = source;
  });

  document.querySelectorAll("[data-i18n-label]").forEach((el) => {
    el.setAttribute("aria-label", dict[el.dataset.i18nLabel]);
  });
  document.querySelectorAll(".node-card").forEach((card) => {
    const title = card.querySelector(".node-headline").textContent;
    const actionLabel = dict[card.dataset.actionI18n] ?? (card.querySelector(".badge-source") ? dict.view_repo : (lang === "zh" ? "開啟網站" : "Open website"));
    card.setAttribute("aria-label", `${title} — ${actionLabel}`);
  });
  document.dispatchEvent(new Event("portal-languagechange"));

  document.querySelectorAll(".lang-switch-btn").forEach((btn) => {
    const isTarget = btn.getAttribute("data-target-lang") === lang;
    btn.classList.toggle("active", isTarget);
    btn.setAttribute("aria-pressed", String(isTarget));
  });

  document.title = dict.page_title;
  document.querySelector('meta[name="description"]').content = dict.page_description;
  document.querySelector('meta[property="og:title"]').content = dict.page_title;
  document.querySelector('meta[property="og:description"]').content = dict.page_description;
  if (persist) {
    try { localStorage.setItem('portal_language_choice_v1', JSON.stringify({language:lang,source:'explicit'})); } catch {}
    const url=new URL(location.href);url.searchParams.set('lang',lang);history.replaceState(null,'',url);
  }
}

window.toggleLanguage = () => applyLanguage(currentLang === "zh" ? "en" : "zh");

function initLanguage() {
  const query=new URLSearchParams(location.search).get('lang');
  if(query==='en'||query==='zh')currentLang=query;
  else {
    try {const saved=JSON.parse(localStorage.getItem('portal_language_choice_v1'));if(saved?.source==='explicit'&&(saved.language==='en'||saved.language==='zh'))currentLang=saved.language;} catch {}
  }
  applyLanguage(currentLang, false);

  document.querySelectorAll(".lang-switch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-target-lang");
      if (target && target !== currentLang) {
        currentLang = target;
        applyLanguage(currentLang);
      }
    });
  });
}

function initSiliconCanvas() {
  const canvas = document.getElementById("silicon-canvas");
  if (!canvas) return;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let animationFrameId = null;
  const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");

  const nodes = [];
  const maxNodes = 48;
  const connectDistance = 140;

  const mouse = { x: -9999, y: -9999, radius: 160 };

  function resizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.parentElement.getBoundingClientRect();
    width = rect.width;
    height = rect.height;

    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    initNodes();
  }

  function initNodes() {
    nodes.length = 0;
    const count = Math.min(Math.floor((width * height) / 24000), maxNodes);

    for (let i = 0; i < count; i++) {
      nodes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        radius: Math.random() * 1.8 + 1.2,
        baseAlpha: Math.random() * 0.3 + 0.15,
        color: Math.random() > 0.4 ? "rgba(37, 99, 235, " : "rgba(100, 116, 139, "
      });
    }
  }

  function drawScene() {
    animationFrameId = null;
    if (motionPreference.matches || document.hidden) return;
    ctx.clearRect(0, 0, width, height);

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      node.x += node.vx;
      node.y += node.vy;

      if (node.x < 0) node.x = width;
      if (node.x > width) node.x = 0;
      if (node.y < 0) node.y = height;
      if (node.y > height) node.y = 0;

      const dxMouse = node.x - mouse.x;
      const dyMouse = node.y - mouse.y;
      const distMouse = Math.sqrt(dxMouse * dxMouse + dyMouse * dyMouse);
      if (distMouse < mouse.radius && distMouse > 0) {
        const force = (1 - distMouse / mouse.radius) * 1.5;
        node.x += (dxMouse / distMouse) * force;
        node.y += (dyMouse / distMouse) * force;
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x;
        const dy = nodes[i].y - nodes[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < connectDistance) {
          const alpha = (1 - dist / connectDistance) * 0.18;
          ctx.beginPath();
          ctx.moveTo(nodes[i].x, nodes[i].y);
          ctx.lineTo(nodes[j].x, nodes[j].y);
          ctx.strokeStyle = `rgba(37, 99, 235, ${alpha * 0.75})`;
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      ctx.fillStyle = node.color + node.baseAlpha + ")";
      ctx.fill();
    }

    animationFrameId = requestAnimationFrame(drawScene);
  }

  window.addEventListener("mousemove", (e) => {
    const rect = canvas.getBoundingClientRect();
    mouse.x = e.clientX - rect.left;
    mouse.y = e.clientY - rect.top;
  }, { passive: true });

  window.addEventListener("mouseleave", () => {
    mouse.x = -9999;
    mouse.y = -9999;
  });

  function updateMotion() {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    canvas.style.display = motionPreference.matches ? "none" : "";
    if (!motionPreference.matches && !document.hidden) {
      animationFrameId = requestAnimationFrame(drawScene);
    }
  }
  document.addEventListener("visibilitychange", updateMotion);
  motionPreference.addEventListener("change", updateMotion);
  window.addEventListener("resize", resizeCanvas, { passive: true });
  resizeCanvas();
  updateMotion();
}

function initTelemetryCounters() {
  const targets = document.querySelectorAll("[data-count]");
  if (!targets.length) return;

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    targets.forEach((el) => {
      const targetValue = parseInt(el.getAttribute("data-count"), 10);
      if (!isNaN(targetValue)) el.textContent = String(targetValue);
    });
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        const el = entry.target;
        const targetValue = parseInt(el.getAttribute("data-count"), 10);
        if (!isNaN(targetValue)) {
          animateValue(el, 0, targetValue, 900);
          observer.unobserve(el);
        }
      }
    });
  }, { threshold: 0.4 });

  targets.forEach((el) => observer.observe(el));
}

function animateValue(element, start, end, duration) {
  const startTime = performance.now();
  const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
  function update(now) {
    if (motionPreference.matches) {
      element.textContent = String(end);
      return;
    }
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = Math.round(start + (end - start) * eased);
    if (progress < 1) {
      requestAnimationFrame(update);
    }
  }
  requestAnimationFrame(update);
}

function initCardSpecularGlow() {
  const cards = document.querySelectorAll(".node-card");
  cards.forEach((card) => {
    card.addEventListener("mousemove", (e) => {
      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      card.style.setProperty("--mouse-x", `${x}px`);
      card.style.setProperty("--mouse-y", `${y}px`);
    });
  });
}

function initScrollInteractions() {
  const header = document.getElementById("site-header");
  let ticking = false;

  window.addEventListener("scroll", () => {
    if (!ticking) {
      requestAnimationFrame(() => {
        if (header) {
          header.classList.toggle("scrolled", window.scrollY > 40);
        }
        ticking = false;
      });
      ticking = true;
    }
  }, { passive: true });

  const revealElements = document.querySelectorAll(".reveal");
  if (!revealElements.length) return;

  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });

  revealElements.forEach((el) => revealObserver.observe(el));
}

function initNavigation() {
  const header = document.getElementById("site-header");
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--header-height", header.getBoundingClientRect().height + "px");
  }).observe(header);
  const categoryLinks = header.querySelectorAll(".category-link");
  const currentCategory = () => {
    const aliases = { "#knowledge":"#professional", "#engineering":"#professional", "#creative":"#leisure", "#philosophy":"#contact", "#about":"#contact" };
    const target = aliases[location.hash] || location.hash;
    categoryLinks.forEach(link => {
      if (link.getAttribute("href") === target) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  window.addEventListener("hashchange", currentCategory);
  currentCategory();
  const revealPhilosophy = () => {
    if (["#philosophy", "#contact", "#about"].includes(location.hash)) {
      document.querySelector("#contact .philosophy-disclosure").open = true;
      document.getElementById("contact").scrollIntoView();
    }
  };
  document.querySelectorAll('a[href="#contact"]').forEach(link => link.addEventListener("click", () => {
    document.querySelector("#contact .philosophy-disclosure").open = true;
  }));
  window.addEventListener("hashchange", revealPhilosophy);
  revealPhilosophy();
  // Align published bookmarks after the original web fonts set the header height.
  document.fonts.ready.then(() => requestAnimationFrame(() => {
    if (["#knowledge", "#engineering", "#creative"].includes(location.hash)) {
      document.documentElement.style.setProperty("--header-height", header.getBoundingClientRect().height + "px");
      document.querySelector(location.hash).scrollIntoView();
    }
  }));
  document.querySelectorAll(".node-card").forEach(card => {
    card.addEventListener("focus", () => requestAnimationFrame(() => {
      if (document.activeElement !== card) return;
      const title = card.querySelector(".node-headline").getBoundingClientRect();
      const obstruction = getComputedStyle(header).position === "sticky" ? header.getBoundingClientRect().bottom : 0;
      if (title.top < obstruction || title.bottom > window.innerHeight) {
        card.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }));
  });
  document.getElementById("commandTrigger").addEventListener("click", event => window.openCommandPalette(event.currentTarget));
}

function initProjectArt() {
  document.querySelectorAll(".project-art img").forEach(image => {
    const target = image.classList.contains("art-logo") ? image : image.closest(".project-art");
    const update = () => target.classList.toggle("is-unavailable", image.complete && image.naturalWidth === 0);
    image.addEventListener("error", update);
    image.addEventListener("load", update);
    if (image.complete) update();
  });
}

function bootstrap() {
  initProjectArt();
  initLanguage();
  initNavigation();
  initSiliconCanvas();
  initTelemetryCounters();
  initCardSpecularGlow();
  initScrollInteractions();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
