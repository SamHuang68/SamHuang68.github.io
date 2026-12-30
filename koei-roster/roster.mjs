/**
 * 人物能力數值 Portal 控制器（個人主頁獨立子站版）
 * 資料採相對路徑 ./data/roster/，可直接部署於 GitHub Pages。
 */

const PORTRAIT_REPO_URL = 'https://github.com/SamHuang68/koei-portrait-archive';

const state = {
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

function initThemeToggle() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const syncLabel = () => {
    const cur = document.documentElement.dataset.theme;
    btn.textContent = cur === 'dark' ? '☀️ 淺色主題' : '🌙 深色主題';
  };
  syncLabel();
  btn.addEventListener('click', () => {
    const cur = document.documentElement.dataset.theme;
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('kaodata:theme', next); } catch { /* ignore */ }
    syncLabel();
  });
}

export async function initializeRosterPortal() {
  initThemeToggle();
  const root = document.getElementById('roster-app');
  if (!root) return;

  root.innerHTML = `<div class="rs-archive"><div class="rs-status">正在載入 42 部作品能力總表目錄...</div></div>`;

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
  const totalGames = state.catalog.length;
  const totalRows = state.catalog.reduce((sum, item) => sum + (item.count || 0), 0);
  const seriesList = ['all', ...new Set(state.catalog.map((item) => item.series))];

  const seriesTabsHtml = seriesList
    .map((series) => {
      const label = series === 'all' ? '全部系列' : series;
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
          <p class="rs-hero-eyebrow">私人保存典藏（免登入）・能力數值 Portal</p>
          <h1 id="rs-title">光榮經典人物能力數值總表</h1>
          <p>
            彙整《三國志》、《信長之野望》、《英傑傳》、《蒼狼與白鹿》、《大航海時代》等 <strong>${totalGames}</strong> 部經典作品人物能力一覽。<br>
            支援跨系列切換、多關鍵字 AND 篩選、全欄位數值排序、分頁檢視與 CSV 匯出。
          </p>
          <div class="rs-hero-actions">
            <a href="../" class="rs-btn">← 返回個人主頁</a>
            <a href="${PORTRAIT_REPO_URL}" target="_blank" rel="noopener noreferrer" class="rs-btn">🖼️ 頭像典藏 Portal（私人庫）</a>
          </div>
        </div>
        <div class="rs-hero-stats">
          <div class="rs-stat-card">
            <span class="num">${totalGames}</span>
            <span class="lbl">收錄作品總數</span>
          </div>
          <div class="rs-stat-card">
            <span class="num">${totalRows.toLocaleString()}</span>
            <span class="lbl">累計收錄人物筆數</span>
          </div>
        </div>
      </section>

      <section class="rs-selector-box" aria-label="系列與作品切換">
        <div class="rs-series-tabs" id="rs-series-tabs">${seriesTabsHtml}</div>
        <div class="rs-game-pills" id="rs-game-pills"></div>
      </section>

      <section id="rs-board">
        <div class="rs-status">請選擇作品以檢視能力總表...</div>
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
      return `
        <button type="button" class="rs-game-pill ${active}" data-slug="${escapeHtml(item.slug)}">
          <span>${escapeHtml(item.title)}</span>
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
    board.innerHTML = `<div class="rs-status">正在載入作品能力總表...</div>`;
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

  const sortOptions = [
    `<option value="">預設順序（原始編號）</option>`,
    ...data.columns.map((c) => `<option value="${escapeHtml(c)}">依「${escapeHtml(c)}」排序</option>`),
  ].join('');

  board.innerHTML = `
    <div class="rs-toolbar">
      <div class="rs-game-header">
        <div class="rs-game-title-group">
          <h2>${escapeHtml(data.title)}</h2>
          <span class="rs-game-meta">系列：${escapeHtml(data.series)} ｜ 收錄 ${data.count.toLocaleString()} 人 ｜ ${data.columns.length} 欄位</span>
        </div>
        <div class="rs-game-links">
          <a href="${escapeHtml(data.source_url)}" target="_blank" rel="noopener noreferrer" class="rs-btn">↗ koei.wiki 來源</a>
          <button type="button" id="rs-export-csv" class="rs-btn">⬇ 匯出目前結果 CSV</button>
        </div>
      </div>

      <div class="rs-filter-row">
        <div class="rs-search-wrap">
          <span class="rs-search-icon" aria-hidden="true">🔍</span>
          <input type="search" id="rs-search-input" class="rs-search-input" placeholder="多關鍵字空格 AND 搜尋（例如：曹操 騎兵 或 織田）..." aria-label="搜尋人物與能力">
        </div>
        <select id="rs-sort-col" class="rs-select" aria-label="排序欄位">${sortOptions}</select>
        <button type="button" id="rs-sort-dir" class="rs-btn" title="切換升降冪">↓ 降冪</button>
        <select id="rs-page-size" class="rs-select" aria-label="每頁顯示筆數">
          <option value="25">25 筆 / 頁</option>
          <option value="50" selected>50 筆 / 頁</option>
          <option value="100">100 筆 / 頁</option>
          <option value="all">顯示全部</option>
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
  const select = document.getElementById('rs-sort-col');
  const dirBtn = document.getElementById('rs-sort-dir');
  if (select) select.value = state.sortCol;
  if (dirBtn) dirBtn.textContent = state.sortDir === 'desc' ? '↓ 降冪' : '↑ 升冪';
}

function getFilteredAndSortedRows() {
  const data = state.activeData;
  if (!data) return [];
  let rows = data.rows;

  if (state.searchQuery) {
    const terms = state.searchQuery.split(/\s+/).filter(Boolean);
    if (terms.length > 0) {
      rows = rows.filter((row) => {
        const joined = row.join(' ').toLowerCase();
        return terms.every((t) => joined.includes(t));
      });
    }
  }

  if (state.sortCol) {
    const colIdx = data.columns.indexOf(state.sortCol);
    if (colIdx !== -1) {
      const isNum = (data.numeric_columns || []).includes(state.sortCol);
      const mult = state.sortDir === 'desc' ? -1 : 1;
      rows = [...rows].sort((a, b) => {
        const va = a[colIdx] ?? '';
        const vb = b[colIdx] ?? '';
        if (isNum) {
          const na = parseFloat(va);
          const nb = parseFloat(vb);
          const validA = !Number.isNaN(na);
          const validB = !Number.isNaN(nb);
          if (validA && validB) return (na - nb) * mult;
          if (validA) return -1;
          if (validB) return 1;
        }
        return String(va).localeCompare(String(vb), 'zh-Hant') * mult;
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

  const numSet = new Set(data.numeric_columns || []);
  const statSet = new Set(data.stat_columns || []);
  const nameColIdx = data.columns.findIndex((c) => c === '姓名' || c === '武將' || c === '人物' || c === '司令官');

  thead.innerHTML = `<tr>${data.columns
    .map((col) => {
      const isNum = numSet.has(col);
      const arrow = state.sortCol === col ? (state.sortDir === 'desc' ? ' ▼' : ' ▲') : '';
      return `<th class="${isNum ? 'is-num' : ''}" data-col="${escapeHtml(col)}">${escapeHtml(col)}${arrow}</th>`;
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
    tbody.innerHTML = `<tr><td colspan="${data.columns.length}" style="text-align:center; padding: 36px; color: var(--muted);">沒有符合關鍵字的人物資料</td></tr>`;
  } else {
    tbody.innerHTML = visibleRows
      .map((row) => {
        const tds = data.columns
          .map((col, idx) => {
            const val = row[idx] ?? '';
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
    <span>顯示第 ${showingFrom} – ${showingTo} 筆，共篩選出 ${total.toLocaleString()} 筆（原總數 ${data.count.toLocaleString()} 筆）</span>
    <div class="rs-page-btns">
      <button type="button" id="rs-prev-page" class="rs-btn" ${state.page <= 1 ? 'disabled' : ''}>← 上一頁</button>
      <span>第 ${state.page} / ${totalPages} 頁</span>
      <button type="button" id="rs-next-page" class="rs-btn" ${state.page >= totalPages ? 'disabled' : ''}>下一頁 →</button>
    </div>
  `;
}

function exportFilteredCsv() {
  const data = state.activeData;
  if (!data) return;
  const rows = getFilteredAndSortedRows();
  const csvEscape = (cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`;
  const lines = [
    data.columns.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${data.slug}-roster.csv`;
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
