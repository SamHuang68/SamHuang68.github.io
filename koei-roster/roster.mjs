/**
 * 人物能力數值 Portal 控制器（內容優先滿版表格＋可隱藏功能列＋預建索引效能優化）
 * 支援繁體中文（zh）／日本語（ja）雙語即時切換、多關鍵字 AND 搜尋、全欄位排序與 CSV 匯出。
 */
import {
  UI_STRINGS,
  localizeCell,
  translateColumn,
  translateGameTitle,
  translateSeries,
} from './roster-i18n.mjs?v=1.7.1';

const PORTRAIT_REPO_URL = 'https://github.com/SamHuang68/koei-portrait-archive';
const LANG_STORAGE_KEY = 'kaodata:roster-lang';
const BAR_HIDDEN_KEY = 'kaodata:roster-bar-hidden';

const COLLATORS = {
  zh: new Intl.Collator('zh-Hant'),
  ja: new Intl.Collator('ja'),
};

const WRAP_COLS = new Set([
  '說明', '個性', '戦法', '戰法', '特技', '備註', '重臣特性', '技能',
  '道具', '外語', '兵法', '陣形', '政策', '固有戦法', '合戦特技',
  '内政特技', '戦闘特技', 'PK能力',
]);

function loadBool(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function loadInitialLang() {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'zh' || saved === 'ja') return saved;
  } catch { /* ignore */ }
  return 'zh';
}

const state = {
  lang: loadInitialLang(),
  barHidden: loadBool(BAR_HIDDEN_KEY),
  drawerOpen: false,
  eliteOnly: false,
  catalog: [],
  seriesFilter: 'all',
  activeSlug: '',
  activeData: null,
  gameCache: new Map(),
  searchRaw: '',
  searchQuery: '',
  sortCol: '',
  sortDir: 'desc',
  pageSize: 50,
  page: 1,
  selectedRowIdx: -1,
  cachedKey: '',
  cachedIndices: [],
};

function t() {
  return UI_STRINGS[state.lang] || UI_STRINGS.zh;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getQuerySlug() {
  const params = new URLSearchParams(location.search);
  return (params.get('g') || '').trim();
}

function updateUrlSlug(slug) {
  const url = new URL(location.href);
  if (slug) {
    url.searchParams.set('g', slug);
  } else {
    url.searchParams.delete('g');
  }
  history.replaceState(null, '', url.pathname + url.search);
}

function currentThemeLabel() {
  const s = t();
  return document.documentElement.dataset.theme === 'dark' ? s.themeLight : s.themeDark;
}

/** 載入作品 JSON 後一次性預建搜尋索引、Float64 數值欄與 ≥90 菁英標記 */
function prepareGameData(data) {
  if (data._prepared) return data;
  const cols = data.columns || [];
  const rows = data.rows || [];
  const numSet = new Set(data.numeric_columns || []);
  const statIndices = (data.stat_columns || [])
    .map((c) => cols.indexOf(c))
    .filter((i) => i !== -1);

  const searchIndex = new Array(rows.length);
  const eliteFlags = new Uint8Array(rows.length);
  const zhRows = new Array(rows.length);
  const numArrays = {};
  for (const col of numSet) {
    numArrays[col] = new Float64Array(rows.length);
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const localized = new Array(cols.length);
    let hasElite = false;

    for (let c = 0; c < cols.length; c++) {
      const raw = row[c] ?? '';
      const zhVal = localizeCell(cols[c], raw, 'zh');
      localized[c] = zhVal;
      if (numSet.has(cols[c])) {
        const num = raw === '' || raw === '—' || raw === '-' ? Number.NaN : parseFloat(raw);
        numArrays[cols[c]][r] = num;
      }
    }

    for (let i = 0; i < statIndices.length; i++) {
      const val = parseFloat(row[statIndices[i]]);
      if (!Number.isNaN(val) && val >= 90) {
        hasElite = true;
        break;
      }
    }

    zhRows[r] = localized;
    eliteFlags[r] = hasElite ? 1 : 0;
    searchIndex[r] = (row.join(' ') + ' ' + localized.join(' ')).toLowerCase();
  }

  data._prepared = { searchIndex, eliteFlags, zhRows, numArrays };
  return data;
}

export async function initializeRosterPortal() {
  const root = document.getElementById('roster-app');
  if (!root) return;

  root.innerHTML = `<div class="rs-shell"><div class="rs-status">${escapeHtml(t().loadingCatalog)}</div></div>`;

  try {
    const res = await fetch('./data/roster/index.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.catalog = await res.json();
    if (!Array.isArray(state.catalog) || state.catalog.length === 0) {
      throw new Error('作品目錄為空');
    }

    const requested = getQuerySlug();
    const initial = state.catalog.find((item) => item.slug === requested) || state.catalog[0];
    state.activeSlug = initial.slug;

    renderShell(root);
    bindEvents(root);
    await loadAndRenderGame(state.activeSlug);
  } catch (err) {
    console.error('載入人物能力總表失敗:', err);
    root.innerHTML = `<div class="rs-shell"><div class="rs-status">無法載入能力總表目錄：${escapeHtml(err.message)}</div></div>`;
  }
}

function buildQuickSelectOptions() {
  const grouped = new Map();
  for (const item of state.catalog) {
    if (!grouped.has(item.series)) grouped.set(item.series, []);
    grouped.get(item.series).push(item);
  }
  return [...grouped.entries()]
    .map(([series, items]) => {
      const groupLabel = translateSeries(series, state.lang);
      const opts = items
        .map((item) => {
          const title = translateGameTitle(item, state.lang);
          const selected = item.slug === state.activeSlug ? 'selected' : '';
          return `<option value="${escapeHtml(item.slug)}" ${selected}>${escapeHtml(title)} (${item.count})</option>`;
        })
        .join('');
      return `<optgroup label="${escapeHtml(groupLabel)}">${opts}</optgroup>`;
    })
    .join('');
}

function renderShell(root) {
  const s = t();
  document.documentElement.lang = state.lang === 'ja' ? 'ja' : 'zh-Hant';
  document.title = s.pageTitle;

  root.innerHTML = `
    <div class="rs-shell">
      <header class="rs-topbar" id="rs-topbar" ${state.barHidden ? 'hidden' : ''}>
        <select id="rs-quick-game" class="rs-brand-select" aria-label="選擇作品">
          ${buildQuickSelectOptions()}
        </select>

        <div class="rs-search-wrap">
          <span class="rs-search-icon" aria-hidden="true">🔍</span>
          <input type="search" id="rs-search-input" class="rs-search-input" value="${escapeHtml(state.searchRaw)}" placeholder="${escapeHtml(s.searchPlaceholder)}" aria-label="${escapeHtml(s.searchPlaceholder)}">
        </div>

        <div class="rs-top-actions">
          <button type="button" id="rs-toggle-drawer" class="rs-btn ${state.drawerOpen ? 'active' : ''}" aria-expanded="${state.drawerOpen ? 'true' : 'false'}">${escapeHtml(s.toolsBtn)}</button>
          <button type="button" id="lang-toggle" class="rs-btn">${escapeHtml(s.langBtn)}</button>
          <button type="button" id="theme-toggle" class="rs-btn">${escapeHtml(currentThemeLabel())}</button>
          <button type="button" id="rs-hide-bar" class="rs-btn" title="${escapeHtml(s.hideBar)}">${escapeHtml(s.hideBar)}</button>
        </div>
      </header>

      <section class="rs-drawer" id="rs-drawer" ${!state.barHidden && state.drawerOpen ? '' : 'hidden'}>
        <div class="rs-drawer-row">
          <select id="rs-sort-col" class="rs-select" aria-label="排序欄位"></select>
          <button type="button" id="rs-sort-dir" class="rs-btn">${escapeHtml(state.sortDir === 'desc' ? s.sortDesc : s.sortAsc)}</button>
          <button type="button" id="rs-elite-toggle" class="rs-btn ${state.eliteOnly ? 'active' : ''}" aria-pressed="${state.eliteOnly ? 'true' : 'false'}">${escapeHtml(s.eliteBtn)}</button>
          <select id="rs-page-size" class="rs-select" aria-label="每頁顯示筆數">
            <option value="25">${escapeHtml(s.pageSizeUnit(25))}</option>
            <option value="50" selected>${escapeHtml(s.pageSizeUnit(50))}</option>
            <option value="100">${escapeHtml(s.pageSizeUnit(100))}</option>
            <option value="all">${escapeHtml(s.pageSizeAll)}</option>
          </select>
          <button type="button" id="rs-reset-filters" class="rs-btn">${escapeHtml(s.resetBtn)}</button>
          <button type="button" id="rs-export-csv" class="rs-btn">${escapeHtml(s.exportCsv)}</button>
          <a id="rs-source-link" href="#" target="_blank" rel="noopener noreferrer" class="rs-btn">${escapeHtml(s.sourceLink)}</a>
          <a href="../" class="rs-btn">${escapeHtml(s.navHome)}</a>
          <a href="${PORTRAIT_REPO_URL}" target="_blank" rel="noopener noreferrer" class="rs-btn">${escapeHtml(s.heroPortraitPortal)}</a>
          <button type="button" id="rs-close-drawer" class="rs-btn" style="margin-left:auto;">${escapeHtml(s.closeDrawer)}</button>
        </div>
        <div class="rs-series-tabs" id="rs-series-tabs"></div>
        <div class="rs-game-pills" id="rs-game-pills"></div>
      </section>

      <div class="rs-table-wrap" id="rs-table-wrap">
        <table class="rs-table" id="rs-table">
          <thead id="rs-thead"></thead>
          <tbody id="rs-tbody"></tbody>
        </table>
      </div>

      <footer class="rs-footerbar" id="rs-footerbar">
        <span class="rs-footer-meta" id="rs-footer-meta">${escapeHtml(s.loadingGame)}</span>
        <div class="rs-page-btns">
          <div id="rs-page-btns" style="display:flex; align-items:center; gap:6px;"></div>
          <button type="button" id="rs-show-bar" class="rs-btn rs-show-bar-btn" ${state.barHidden ? '' : 'hidden'}>${escapeHtml(s.showBar)}</button>
        </div>
      </footer>
    </div>
  `;

  renderDrawerCatalog();
}

function renderDrawerCatalog() {
  const s = t();
  const seriesTabs = document.getElementById('rs-series-tabs');
  const pills = document.getElementById('rs-game-pills');
  if (!seriesTabs || !pills) return;

  const seriesList = ['all', ...new Set(state.catalog.map((item) => item.series))];
  seriesTabs.innerHTML = seriesList
    .map((series) => {
      const label = series === 'all' ? s.seriesAll : translateSeries(series, state.lang);
      const count = series === 'all'
        ? state.catalog.length
        : state.catalog.filter((item) => item.series === series).length;
      const active = state.seriesFilter === series ? 'active' : '';
      return `<button type="button" class="rs-btn ${active}" data-series="${escapeHtml(series)}">${escapeHtml(label)} (${count})</button>`;
    })
    .join('');

  const visible = state.seriesFilter === 'all'
    ? state.catalog
    : state.catalog.filter((item) => item.series === state.seriesFilter);

  pills.innerHTML = visible
    .map((item) => {
      const active = item.slug === state.activeSlug ? 'active' : '';
      const title = translateGameTitle(item, state.lang);
      return `<button type="button" class="rs-game-pill ${active}" data-slug="${escapeHtml(item.slug)}"><span>${escapeHtml(title)}</span><span class="cnt">(${item.count})</span></button>`;
    })
    .join('');
}

function syncBarVisibility() {
  const topbar = document.getElementById('rs-topbar');
  const showBtn = document.getElementById('rs-show-bar');
  const drawer = document.getElementById('rs-drawer');
  const toggleBtn = document.getElementById('rs-toggle-drawer');
  if (topbar) topbar.hidden = state.barHidden;
  if (showBtn) showBtn.hidden = !state.barHidden;
  if (drawer) drawer.hidden = state.barHidden || !state.drawerOpen;
  if (toggleBtn) {
    toggleBtn.classList.toggle('active', state.drawerOpen);
    toggleBtn.setAttribute('aria-expanded', state.drawerOpen ? 'true' : 'false');
  }
}

function handleSortHeaderActivate(th) {
  const col = th.dataset.col;
  if (state.sortCol === col) {
    state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    state.sortCol = col;
    const numSet = new Set(state.activeData?.numeric_columns || []);
    state.sortDir = numSet.has(col) ? 'desc' : 'asc';
  }
  state.page = 1;
  syncSortControls();
  renderTableAndPagination(true);
}

function bindEvents(root) {
  root.addEventListener('click', (e) => {
    if (e.target.closest('#rs-hide-bar')) {
      state.barHidden = true;
      try { localStorage.setItem(BAR_HIDDEN_KEY, '1'); } catch { /* ignore */ }
      syncBarVisibility();
      document.getElementById('rs-show-bar')?.focus();
      return;
    }

    if (e.target.closest('#rs-show-bar')) {
      state.barHidden = false;
      try { localStorage.setItem(BAR_HIDDEN_KEY, '0'); } catch { /* ignore */ }
      syncBarVisibility();
      document.getElementById('rs-quick-game')?.focus();
      return;
    }

    if (e.target.closest('#rs-toggle-drawer')) {
      state.drawerOpen = !state.drawerOpen;
      syncBarVisibility();
      return;
    }

    if (e.target.closest('#rs-close-drawer')) {
      state.drawerOpen = false;
      syncBarVisibility();
      document.getElementById('rs-toggle-drawer')?.focus();
      return;
    }

    if (e.target.closest('#theme-toggle')) {
      const cur = document.documentElement.dataset.theme;
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('kaodata:theme', next); } catch { /* ignore */ }
      const btn = document.getElementById('theme-toggle');
      if (btn) btn.textContent = currentThemeLabel();
      return;
    }

    if (e.target.closest('#lang-toggle')) {
      state.lang = state.lang === 'zh' ? 'ja' : 'zh';
      try { localStorage.setItem(LANG_STORAGE_KEY, state.lang); } catch { /* ignore */ }
      state.cachedKey = '';
      renderShell(root);
      if (state.activeData) {
        syncDrawerControls(state.activeData);
        renderTableAndPagination(false);
      }
      return;
    }

    if (e.target.closest('#rs-elite-toggle')) {
      state.eliteOnly = !state.eliteOnly;
      const btn = document.getElementById('rs-elite-toggle');
      if (btn) {
        btn.classList.toggle('active', state.eliteOnly);
        btn.setAttribute('aria-pressed', state.eliteOnly ? 'true' : 'false');
      }
      state.page = 1;
      renderTableAndPagination(true);
      return;
    }

    if (e.target.closest('#rs-reset-filters')) {
      state.searchRaw = '';
      state.searchQuery = '';
      state.eliteOnly = false;
      state.sortCol = '';
      state.sortDir = 'desc';
      state.page = 1;
      state.selectedRowIdx = -1;
      const input = document.getElementById('rs-search-input');
      if (input) input.value = '';
      const eliteBtn = document.getElementById('rs-elite-toggle');
      if (eliteBtn) {
        eliteBtn.classList.remove('active');
        eliteBtn.setAttribute('aria-pressed', 'false');
      }
      syncSortControls();
      renderTableAndPagination(true);
      return;
    }

    const seriesBtn = e.target.closest('[data-series]');
    if (seriesBtn) {
      state.seriesFilter = seriesBtn.dataset.series;
      renderDrawerCatalog();
      return;
    }

    const gameBtn = e.target.closest('[data-slug]');
    if (gameBtn) {
      const slug = gameBtn.dataset.slug;
      state.drawerOpen = false;
      syncBarVisibility();
      if (slug && slug !== state.activeSlug) {
        loadAndRenderGame(slug);
      }
      return;
    }

    const th = e.target.closest('th[data-col]');
    if (th) {
      handleSortHeaderActivate(th);
      return;
    }

    if (e.target.closest('#rs-sort-dir')) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      state.page = 1;
      syncSortControls();
      renderTableAndPagination(true);
      return;
    }

    if (e.target.closest('#rs-export-csv')) {
      exportFilteredCsv();
      return;
    }

    if (e.target.closest('#rs-prev-page') && state.page > 1) {
      state.page -= 1;
      renderTableAndPagination(true);
      return;
    }

    if (e.target.closest('#rs-next-page')) {
      state.page += 1;
      renderTableAndPagination(true);
      return;
    }

    if (!e.target.closest('a')) {
      const tr = e.target.closest('#rs-tbody tr[data-row-idx]');
      if (tr) {
        const idx = Number(tr.dataset.rowIdx);
        state.selectedRowIdx = state.selectedRowIdx === idx ? -1 : idx;
        root.querySelectorAll('#rs-tbody tr.is-selected').forEach((el) => el.classList.remove('is-selected'));
        if (state.selectedRowIdx === idx) tr.classList.add('is-selected');
      }
    }
  });

  root.addEventListener('keydown', (e) => {
    const th = e.target.closest('th[data-col]');
    if (th && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      handleSortHeaderActivate(th);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (state.barHidden) {
        state.barHidden = false;
        try { localStorage.setItem(BAR_HIDDEN_KEY, '0'); } catch { /* ignore */ }
        syncBarVisibility();
      }
      document.getElementById('rs-search-input')?.focus();
    } else if (e.key === 'Escape' && state.drawerOpen) {
      state.drawerOpen = false;
      syncBarVisibility();
      document.getElementById('rs-toggle-drawer')?.focus();
    }
  });

  let searchTimer = null;
  root.addEventListener('input', (e) => {
    if (e.target.id === 'rs-search-input') {
      state.searchRaw = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = state.searchRaw.trim().toLowerCase();
        state.page = 1;
        renderTableAndPagination(true);
      }, 150);
    }
  });

  root.addEventListener('change', (e) => {
    if (e.target.id === 'rs-quick-game') {
      const slug = e.target.value;
      if (slug && slug !== state.activeSlug) {
        loadAndRenderGame(slug);
      }
    } else if (e.target.id === 'rs-sort-col') {
      state.sortCol = e.target.value;
      const numSet = new Set(state.activeData?.numeric_columns || []);
      state.sortDir = state.sortCol ? (numSet.has(state.sortCol) ? 'desc' : 'asc') : 'desc';
      state.page = 1;
      syncSortControls();
      renderTableAndPagination(true);
    } else if (e.target.id === 'rs-page-size') {
      const val = e.target.value;
      state.pageSize = val === 'all' ? 0 : parseInt(val, 10) || 50;
      state.page = 1;
      renderTableAndPagination(true);
    }
  });

  window.addEventListener('popstate', () => {
    const slug = getQuerySlug();
    if (slug && slug !== state.activeSlug && state.catalog.some((i) => i.slug === slug)) {
      loadAndRenderGame(slug, false);
    }
  });
}

async function loadAndRenderGame(slug, pushHistory = true) {
  state.activeSlug = slug;
  state.searchRaw = '';
  state.searchQuery = '';
  state.eliteOnly = false;
  state.sortCol = '';
  state.sortDir = 'desc';
  state.page = 1;
  state.selectedRowIdx = -1;
  state.cachedKey = '';

  const quick = document.getElementById('rs-quick-game');
  if (quick) quick.value = slug;
  const search = document.getElementById('rs-search-input');
  if (search) search.value = '';
  const eliteBtn = document.getElementById('rs-elite-toggle');
  if (eliteBtn) {
    eliteBtn.classList.remove('active');
    eliteBtn.setAttribute('aria-pressed', 'false');
  }
  renderDrawerCatalog();

  if (pushHistory) {
    updateUrlSlug(slug);
  }

  const tbody = document.getElementById('rs-tbody');
  if (tbody) {
    tbody.innerHTML = `<tr><td class="rs-status">${escapeHtml(t().loadingGame)}</td></tr>`;
  }

  try {
    let data = state.gameCache.get(slug);
    if (!data) {
      const res = await fetch(`./data/roster/games/${encodeURIComponent(slug)}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = prepareGameData(await res.json());
      state.gameCache.set(slug, data);
    }
    if (state.activeSlug !== slug) return;
    state.activeData = data;
    syncDrawerControls(data);
    renderTableAndPagination(true);
  } catch (err) {
    if (state.activeSlug !== slug) return;
    console.error(`載入 ${slug} 失敗:`, err);
    if (tbody) {
      tbody.innerHTML = `<tr><td class="rs-status">無法載入作品資料（${escapeHtml(slug)}）：${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

function syncDrawerControls(data) {
  const s = t();
  const sortSelect = document.getElementById('rs-sort-col');
  if (sortSelect) {
    sortSelect.innerHTML = [
      `<option value="">${escapeHtml(s.sortDefault)}</option>`,
      ...data.columns.map((c) => {
        const label = translateColumn(c, state.lang);
        return `<option value="${escapeHtml(c)}">${escapeHtml(s.sortByCol(label))}</option>`;
      }),
    ].join('');
    sortSelect.value = state.sortCol;
  }

  const pageSel = document.getElementById('rs-page-size');
  if (pageSel) pageSel.value = state.pageSize === 0 ? 'all' : String(state.pageSize);

  const srcLink = document.getElementById('rs-source-link');
  if (srcLink) srcLink.href = data.source_url;

  syncSortControls();
}

function syncSortControls() {
  const s = t();
  const select = document.getElementById('rs-sort-col');
  const dirBtn = document.getElementById('rs-sort-dir');
  if (select) select.value = state.sortCol;
  if (dirBtn) dirBtn.textContent = state.sortDir === 'desc' ? s.sortDesc : s.sortAsc;
}

/** 運用預建索引與結果快取高速篩選與排序（僅存列索引） */
function getFilteredAndSortedIndices() {
  const data = state.activeData;
  if (!data) return [];
  const cacheKey = `${data.slug}|${state.lang}|${state.searchQuery}|${state.eliteOnly}|${state.sortCol}|${state.sortDir}`;
  if (state.cachedKey === cacheKey) return state.cachedIndices;

  const { searchIndex, eliteFlags, zhRows, numArrays } = data._prepared;
  const total = data.rows.length;
  const terms = state.searchQuery ? state.searchQuery.split(/\s+/).filter(Boolean) : [];

  const indices = [];
  for (let i = 0; i < total; i++) {
    if (state.eliteOnly && !eliteFlags[i]) continue;
    if (terms.length > 0) {
      const hay = searchIndex[i];
      let ok = true;
      for (let j = 0; j < terms.length; j++) {
        if (!hay.includes(terms[j])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }
    indices.push(i);
  }

  if (state.sortCol) {
    const colIdx = data.columns.indexOf(state.sortCol);
    if (colIdx !== -1) {
      const numArr = numArrays[state.sortCol];
      const mult = state.sortDir === 'desc' ? -1 : 1;
      if (numArr) {
        indices.sort((ia, ib) => {
          const na = numArr[ia];
          const nb = numArr[ib];
          const validA = !Number.isNaN(na);
          const validB = !Number.isNaN(nb);
          if (validA && validB) return (na - nb) * mult;
          if (validA) return -1;
          if (validB) return 1;
          return 0;
        });
      } else {
        const collator = COLLATORS[state.lang] || COLLATORS.zh;
        const sourceRows = state.lang === 'ja' ? data.rows : zhRows;
        indices.sort((ia, ib) => collator.compare(sourceRows[ia][colIdx] ?? '', sourceRows[ib][colIdx] ?? '') * mult);
      }
    }
  }

  state.cachedKey = cacheKey;
  state.cachedIndices = indices;
  return indices;
}

function renderTableAndPagination(scrollTop = false) {
  const data = state.activeData;
  const thead = document.getElementById('rs-thead');
  const tbody = document.getElementById('rs-tbody');
  const metaEl = document.getElementById('rs-footer-meta');
  const btnsEl = document.getElementById('rs-page-btns');
  if (!data || !thead || !tbody || !metaEl || !btnsEl) return;

  const s = t();
  const numSet = new Set(data.numeric_columns || []);
  const statSet = new Set(data.stat_columns || []);
  const nameColIdx = data.columns.findIndex((c) => c === '姓名' || c === '武將' || c === '人物' || c === '司令官');

  thead.innerHTML = `<tr>${data.columns
    .map((col, idx) => {
      const isNum = numSet.has(col);
      const isName = idx === nameColIdx;
      const stickyCls = idx === 0 ? ' is-sticky-1' : idx === 1 ? ' is-sticky-2' : '';
      const nameCls = isName ? ' is-name' : '';
      const activeSort = state.sortCol === col;
      const ariaSort = activeSort ? (state.sortDir === 'desc' ? 'descending' : 'ascending') : 'none';
      const arrow = activeSort ? (state.sortDir === 'desc' ? ' ▼' : ' ▲') : '';
      const label = translateColumn(col, state.lang);
      return `<th class="${(isNum ? 'is-num' : '') + stickyCls + nameCls}" data-col="${escapeHtml(col)}" tabindex="0" aria-sort="${ariaSort}">${escapeHtml(label)}${arrow}</th>`;
    })
    .join('')}</tr>`;

  const allIndices = getFilteredAndSortedIndices();
  const total = allIndices.length;
  const pageSize = state.pageSize > 0 ? state.pageSize : Math.max(1, total);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (state.page > totalPages) state.page = totalPages;

  const start = (state.page - 1) * pageSize;
  const pageIndices = allIndices.slice(start, start + pageSize);
  const displayRows = state.lang === 'ja' ? data.rows : data._prepared.zhRows;

  if (pageIndices.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${data.columns.length}" class="rs-status">${escapeHtml(s.emptyResult)}</td></tr>`;
  } else {
    tbody.innerHTML = pageIndices
      .map((rowIdx) => {
        const row = displayRows[rowIdx];
        const selectedCls = state.selectedRowIdx === rowIdx ? ' class="is-selected"' : '';
        const tds = data.columns
          .map((col, idx) => {
            const val = row[idx] ?? '';
            const isNum = numSet.has(col);
            const isName = idx === nameColIdx;
            let cls = isNum ? 'is-num' : isName ? 'is-name' : '';
            if (WRAP_COLS.has(col)) cls += ' is-wrap';
            if (idx === 0) cls += ' is-sticky-1';
            if (idx === 1) cls += ' is-sticky-2';
            if (statSet.has(col)) {
              const numVal = data._prepared.numArrays[col]?.[rowIdx];
              if (numVal !== undefined && !Number.isNaN(numVal) && numVal >= 90) {
                cls += ' rs-high-stat';
              }
            }
            return `<td class="${cls.trim()}">${escapeHtml(val === '' ? '—' : val)}</td>`;
          })
          .join('');
        return `<tr data-row-idx="${rowIdx}"${selectedCls}>${tds}</tr>`;
      })
      .join('');
  }

  const firstTh = thead.querySelector('th.is-sticky-1');
  if (firstTh) {
    const w = firstTh.getBoundingClientRect().width;
    if (w > 0) {
      document.documentElement.style.setProperty('--sticky-col-1-w', `${Math.round(w)}px`);
    }
  }

  if (scrollTop) {
    const wrap = document.getElementById('rs-table-wrap');
    if (wrap) wrap.scrollTop = 0;
  }

  const showingFrom = total === 0 ? 0 : start + 1;
  const showingTo = Math.min(total, start + pageIndices.length);
  const displayTitle = translateGameTitle(data, state.lang);
  metaEl.textContent = `${displayTitle} ｜ ${s.paginationInfo(showingFrom, showingTo, total, data.count)} ｜ ${s.privateNote}`;

  btnsEl.innerHTML = `
    <button type="button" id="rs-prev-page" class="rs-btn" ${state.page <= 1 ? 'disabled' : ''}>${escapeHtml(s.prevPage)}</button>
    <span>${escapeHtml(s.pageCounter(state.page, totalPages))}</span>
    <button type="button" id="rs-next-page" class="rs-btn" ${state.page >= totalPages ? 'disabled' : ''}>${escapeHtml(s.nextPage)}</button>
  `;
}

function exportFilteredCsv() {
  const data = state.activeData;
  if (!data) return;
  const indices = getFilteredAndSortedIndices();
  const displayRows = state.lang === 'ja' ? data.rows : data._prepared.zhRows;
  const csvEscape = (cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const headers = data.columns.map((c) => translateColumn(c, state.lang));
  const lines = [
    headers.map(csvEscape).join(','),
    ...indices.map((i) => displayRows[i].map(csvEscape).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${data.slug}-roster-${state.lang}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeRosterPortal);
} else {
  initializeRosterPortal();
}
