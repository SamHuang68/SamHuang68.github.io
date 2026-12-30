/**
 * 人物能力數值 Portal 控制器（個人主頁獨立子站版）
 * 支援繁體中文（zh）／日本語（ja）雙語即時切換、多關鍵字 AND 搜尋、全欄位排序與 CSV 匯出。
 */
import {
  UI_STRINGS,
  localizeCell,
  translateColumn,
  translateGameTitle,
  translateSeries,
} from './roster-i18n.mjs?v=1.6.5';

const PORTRAIT_REPO_URL = 'https://github.com/SamHuang68/koei-portrait-archive';
const LANG_STORAGE_KEY = 'kaodata:roster-lang';

function loadInitialLang() {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'zh' || saved === 'ja') return saved;
  } catch { /* ignore */ }
  return 'zh';
}

const state = {
  lang: loadInitialLang(),
  catalog: [],
  seriesFilter: 'all',
  activeSlug: '',
  activeData: null,
  gameCache: new Map(),
  searchQuery: '',
  sortCol: '',
  sortDir: 'desc',
  pageSize: 50,
  page: 1,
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

function syncChromeLanguage() {
  const s = t();
  document.documentElement.lang = state.lang === 'ja' ? 'ja' : 'zh-Hant';
  document.title = s.pageTitle;
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  setText('nav-brand', s.navBrand);
  setText('nav-home', s.navHome);
  setText('nav-roster', s.navRoster);
  setText('nav-portrait', s.heroPortraitPortal);
  setText('lang-toggle', s.langBtn);
  setText('footer-title', s.footerTitle);
  setText('footer-source', s.footerSource);
  setText('footer-notice', s.footerNotice);
  syncThemeLabel();
}

function syncThemeLabel() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const s = t();
  const cur = document.documentElement.dataset.theme;
  btn.textContent = cur === 'dark' ? s.themeLight : s.themeDark;
}

function initHeaderControls(root) {
  const themeBtn = document.getElementById('theme-toggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const cur = document.documentElement.dataset.theme;
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('kaodata:theme', next); } catch { /* ignore */ }
      syncThemeLabel();
    });
  }

  const langBtn = document.getElementById('lang-toggle');
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      state.lang = state.lang === 'zh' ? 'ja' : 'zh';
      try { localStorage.setItem(LANG_STORAGE_KEY, state.lang); } catch { /* ignore */ }
      syncChromeLanguage();
      if (state.catalog.length > 0) {
        renderShell(root);
        if (state.activeData) {
          renderBoardShell(state.activeData);
          const input = document.getElementById('rs-search-input');
          if (input) input.value = state.searchQuery;
          const pageSel = document.getElementById('rs-page-size');
          if (pageSel) pageSel.value = state.pageSize === 0 ? 'all' : String(state.pageSize);
          syncSortControls();
          renderTableAndPagination();
        }
      }
    });
  }

  syncChromeLanguage();
}

export async function initializeRosterPortal() {
  const root = document.getElementById('roster-app');
  if (!root) return;

  initHeaderControls(root);
  root.innerHTML = `<div class="rs-archive"><div class="rs-status">${escapeHtml(t().loadingCatalog)}</div></div>`;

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
    root.innerHTML = `<div class="rs-archive"><div class="rs-status">無法載入能力總表目錄：${escapeHtml(err.message)}</div></div>`;
  }
}

function renderShell(root) {
  const s = t();
  const totalGames = state.catalog.length;
  const totalRows = state.catalog.reduce((sum, item) => sum + (item.count || 0), 0);
  const seriesList = ['all', ...new Set(state.catalog.map((item) => item.series))];

  const seriesTabsHtml = seriesList
    .map((series) => {
      const label = series === 'all' ? s.seriesAll : translateSeries(series, state.lang);
      const count = series === 'all'
        ? totalGames
        : state.catalog.filter((item) => item.series === series).length;
      const activeClass = state.seriesFilter === series ? 'active' : '';
      return `<button type="button" class="rs-btn ${activeClass}" data-series="${escapeHtml(series)}">${escapeHtml(label)} (${count})</button>`;
    })
    .join('');

  root.innerHTML = `
    <div class="rs-archive">
      <section class="rs-hero" aria-labelledby="rs-title">
        <div>
          <p class="rs-hero-eyebrow">${escapeHtml(s.eyebrow)}</p>
          <h1 id="rs-title">${escapeHtml(s.heroTitle)}</h1>
          <p>${s.heroDesc(totalGames)}</p>
          <div class="rs-hero-actions">
            <a href="../" class="rs-btn">${escapeHtml(s.heroBackHome)}</a>
            <a href="${PORTRAIT_REPO_URL}" target="_blank" rel="noopener noreferrer" class="rs-btn">${escapeHtml(s.heroPortraitPortal)}</a>
          </div>
        </div>
        <div class="rs-hero-stats">
          <div class="rs-stat-card">
            <span class="num">${totalGames}</span>
            <span class="lbl">${escapeHtml(s.statGames)}</span>
          </div>
          <div class="rs-stat-card">
            <span class="num">${totalRows.toLocaleString()}</span>
            <span class="lbl">${escapeHtml(s.statRows)}</span>
          </div>
        </div>
      </section>

      <section class="rs-selector-box" aria-label="系列與作品切換">
        <div class="rs-series-tabs" id="rs-series-tabs">${seriesTabsHtml}</div>
        <div class="rs-game-pills" id="rs-game-pills"></div>
      </section>

      <section id="rs-board">
        <div class="rs-status">${escapeHtml(s.selectGame)}</div>
      </section>
    </div>
  `;

  renderGamePills();
}

function renderGamePills() {
  const container = document.getElementById('rs-game-pills');
  if (!container) return;
  const visible = state.seriesFilter === 'all'
    ? state.catalog
    : state.catalog.filter((item) => item.series === state.seriesFilter);

  container.innerHTML = visible
    .map((item) => {
      const active = item.slug === state.activeSlug ? 'active' : '';
      const title = translateGameTitle(item, state.lang);
      return `
        <button type="button" class="rs-game-pill ${active}" data-slug="${escapeHtml(item.slug)}">
          <span>${escapeHtml(title)}</span>
          <span class="cnt">(${item.count})</span>
        </button>
      `;
    })
    .join('');
}

function bindEvents(root) {
  root.addEventListener('click', (e) => {
    const seriesBtn = e.target.closest('[data-series]');
    if (seriesBtn) {
      state.seriesFilter = seriesBtn.dataset.series;
      root.querySelectorAll('[data-series]').forEach((b) => b.classList.toggle('active', b === seriesBtn));
      renderGamePills();
      return;
    }

    const gameBtn = e.target.closest('[data-slug]');
    if (gameBtn) {
      const slug = gameBtn.dataset.slug;
      if (slug && slug !== state.activeSlug) {
        loadAndRenderGame(slug);
      }
      return;
    }

    const th = e.target.closest('th[data-col]');
    if (th) {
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
      renderTableAndPagination();
      return;
    }

    const dirBtn = e.target.closest('#rs-sort-dir');
    if (dirBtn) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      state.page = 1;
      syncSortControls();
      renderTableAndPagination();
      return;
    }

    const exportBtn = e.target.closest('#rs-export-csv');
    if (exportBtn) {
      exportFilteredCsv();
      return;
    }

    const prevBtn = e.target.closest('#rs-prev-page');
    if (prevBtn && state.page > 1) {
      state.page -= 1;
      renderTableAndPagination();
      return;
    }

    const nextBtn = e.target.closest('#rs-next-page');
    if (nextBtn) {
      state.page += 1;
      renderTableAndPagination();
    }
  });

  let searchTimer = null;
  root.addEventListener('input', (e) => {
    if (e.target.id === 'rs-search-input') {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = e.target.value.trim().toLowerCase();
        state.page = 1;
        renderTableAndPagination();
      }, 150);
    }
  });

  root.addEventListener('change', (e) => {
    if (e.target.id === 'rs-sort-col') {
      state.sortCol = e.target.value;
      state.page = 1;
      renderTableAndPagination();
    } else if (e.target.id === 'rs-page-size') {
      const val = e.target.value;
      state.pageSize = val === 'all' ? 0 : parseInt(val, 10) || 50;
      state.page = 1;
      renderTableAndPagination();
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
  state.searchQuery = '';
  state.sortCol = '';
  state.sortDir = 'desc';
  state.page = 1;
  renderGamePills();
  if (pushHistory) {
    updateUrlSlug(slug);
  }

  const board = document.getElementById('rs-board');
  if (board) {
    board.innerHTML = `<div class="rs-status">${escapeHtml(t().loadingGame)}</div>`;
  }

  try {
    let data = state.gameCache.get(slug);
    if (!data) {
      const res = await fetch(`./data/roster/games/${encodeURIComponent(slug)}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
      state.gameCache.set(slug, data);
    }
    state.activeData = data;
    renderBoardShell(data);
    renderTableAndPagination();
  } catch (err) {
    console.error(`載入 ${slug} 失敗:`, err);
    if (board) {
      board.innerHTML = `<div class="rs-status">無法載入作品資料（${escapeHtml(slug)}）：${escapeHtml(err.message)}</div>`;
    }
  }
}

function renderBoardShell(data) {
  const board = document.getElementById('rs-board');
  if (!board) return;
  const s = t();

  const sortOptions = [
    `<option value="">${escapeHtml(s.sortDefault)}</option>`,
    ...data.columns.map((c) => {
      const label = translateColumn(c, state.lang);
      return `<option value="${escapeHtml(c)}">${escapeHtml(s.sortByCol(label))}</option>`;
    }),
  ].join('');

  const displayTitle = translateGameTitle(data, state.lang);
  const displaySeries = translateSeries(data.series, state.lang);

  board.innerHTML = `
    <div class="rs-toolbar">
      <div class="rs-game-header">
        <div class="rs-game-title-group">
          <h2>${escapeHtml(displayTitle)}</h2>
          <span class="rs-game-meta">${escapeHtml(s.metaFmt(displaySeries, data.count, data.columns.length))}</span>
        </div>
        <div class="rs-game-links">
          <a href="${escapeHtml(data.source_url)}" target="_blank" rel="noopener noreferrer" class="rs-btn">${escapeHtml(s.sourceLink)}</a>
          <button type="button" id="rs-export-csv" class="rs-btn">${escapeHtml(s.exportCsv)}</button>
        </div>
      </div>

      <div class="rs-filter-row">
        <div class="rs-search-wrap">
          <span class="rs-search-icon" aria-hidden="true">🔍</span>
          <input type="search" id="rs-search-input" class="rs-search-input" placeholder="${escapeHtml(s.searchPlaceholder)}" aria-label="${escapeHtml(s.searchPlaceholder)}">
        </div>
        <select id="rs-sort-col" class="rs-select" aria-label="排序欄位">${sortOptions}</select>
        <button type="button" id="rs-sort-dir" class="rs-btn" title="切換升降冪">${escapeHtml(s.sortDesc)}</button>
        <select id="rs-page-size" class="rs-select" aria-label="每頁顯示筆數">
          <option value="25">${escapeHtml(s.pageSizeUnit(25))}</option>
          <option value="50" selected>${escapeHtml(s.pageSizeUnit(50))}</option>
          <option value="100">${escapeHtml(s.pageSizeUnit(100))}</option>
          <option value="all">${escapeHtml(s.pageSizeAll)}</option>
        </select>
      </div>
    </div>

    <div class="rs-table-wrap">
      <table class="rs-table" id="rs-table">
        <thead id="rs-thead"></thead>
        <tbody id="rs-tbody"></tbody>
      </table>
    </div>

    <div class="rs-pagination" id="rs-pagination"></div>
  `;
}

function syncSortControls() {
  const s = t();
  const select = document.getElementById('rs-sort-col');
  const dirBtn = document.getElementById('rs-sort-dir');
  if (select) select.value = state.sortCol;
  if (dirBtn) dirBtn.textContent = state.sortDir === 'desc' ? s.sortDesc : s.sortAsc;
}

function getFilteredAndSortedRows() {
  const data = state.activeData;
  if (!data) return [];
  let rows = data.rows;

  if (state.searchQuery) {
    const terms = state.searchQuery.split(/\s+/).filter(Boolean);
    if (terms.length > 0) {
      rows = rows.filter((row) => {
        const rawText = row.join(' ').toLowerCase();
        const localizedText = row
          .map((cell, idx) => localizeCell(data.columns[idx], cell, state.lang))
          .join(' ')
          .toLowerCase();
        const combined = rawText + ' ' + localizedText;
        return terms.every((term) => combined.includes(term));
      });
    }
  }

  if (state.sortCol) {
    const colIdx = data.columns.indexOf(state.sortCol);
    if (colIdx !== -1) {
      const isNum = (data.numeric_columns || []).includes(state.sortCol);
      const mult = state.sortDir === 'desc' ? -1 : 1;
      const locale = state.lang === 'ja' ? 'ja' : 'zh-Hant';
      rows = [...rows].sort((a, b) => {
        const va = localizeCell(state.sortCol, a[colIdx] ?? '', state.lang);
        const vb = localizeCell(state.sortCol, b[colIdx] ?? '', state.lang);
        if (isNum) {
          const na = parseFloat(va);
          const nb = parseFloat(vb);
          const validA = !Number.isNaN(na);
          const validB = !Number.isNaN(nb);
          if (validA && validB) return (na - nb) * mult;
          if (validA) return -1;
          if (validB) return 1;
        }
        return String(va).localeCompare(String(vb), locale) * mult;
      });
    }
  }

  return rows;
}

function renderTableAndPagination() {
  const data = state.activeData;
  const thead = document.getElementById('rs-thead');
  const tbody = document.getElementById('rs-tbody');
  const pag = document.getElementById('rs-pagination');
  if (!data || !thead || !tbody || !pag) return;

  const s = t();
  const numSet = new Set(data.numeric_columns || []);
  const statSet = new Set(data.stat_columns || []);
  const nameColIdx = data.columns.findIndex((c) => c === '姓名' || c === '武將' || c === '人物' || c === '司令官');

  thead.innerHTML = `<tr>${data.columns
    .map((col) => {
      const isNum = numSet.has(col);
      const arrow = state.sortCol === col ? (state.sortDir === 'desc' ? ' ▼' : ' ▲') : '';
      const label = translateColumn(col, state.lang);
      return `<th class="${isNum ? 'is-num' : ''}" data-col="${escapeHtml(col)}">${escapeHtml(label)}${arrow}</th>`;
    })
    .join('')}</tr>`;

  const allRows = getFilteredAndSortedRows();
  const total = allRows.length;
  const pageSize = state.pageSize > 0 ? state.pageSize : Math.max(1, total);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (state.page > totalPages) state.page = totalPages;

  const start = (state.page - 1) * pageSize;
  const visibleRows = allRows.slice(start, start + pageSize);

  if (visibleRows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${data.columns.length}" style="text-align:center; padding: 36px; color: var(--muted);">${escapeHtml(s.emptyResult)}</td></tr>`;
  } else {
    tbody.innerHTML = visibleRows
      .map((row) => {
        const tds = data.columns
          .map((col, idx) => {
            const val = localizeCell(col, row[idx] ?? '', state.lang);
            const isNum = numSet.has(col);
            const isName = idx === nameColIdx;
            let cls = isNum ? 'is-num' : isName ? 'is-name' : '';
            if (statSet.has(col)) {
              const numVal = parseFloat(val);
              if (!Number.isNaN(numVal) && numVal >= 90) {
                cls += ' rs-high-stat';
              }
            }
            return `<td class="${cls.trim()}">${escapeHtml(val === '' ? '—' : val)}</td>`;
          })
          .join('');
        return `<tr>${tds}</tr>`;
      })
      .join('');
  }

  const showingFrom = total === 0 ? 0 : start + 1;
  const showingTo = Math.min(total, start + visibleRows.length);
  pag.innerHTML = `
    <span>${escapeHtml(s.paginationInfo(showingFrom, showingTo, total, data.count))}</span>
    <div class="rs-page-btns">
      <button type="button" id="rs-prev-page" class="rs-btn" ${state.page <= 1 ? 'disabled' : ''}>${escapeHtml(s.prevPage)}</button>
      <span>${escapeHtml(s.pageCounter(state.page, totalPages))}</span>
      <button type="button" id="rs-next-page" class="rs-btn" ${state.page >= totalPages ? 'disabled' : ''}>${escapeHtml(s.nextPage)}</button>
    </div>
  `;
}

function exportFilteredCsv() {
  const data = state.activeData;
  if (!data) return;
  const rows = getFilteredAndSortedRows();
  const csvEscape = (cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const headers = data.columns.map((c) => translateColumn(c, state.lang));
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) =>
      r.map((cell, idx) => csvEscape(localizeCell(data.columns[idx], cell, state.lang))).join(',')
    ),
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
