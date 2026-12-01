import { attachRepositoryMetrics } from '../core/repository-metrics.js';
import { fetchCatalog } from '../core/reference-data.js';
import { buildModel, splitReference, validateCatalog } from '../core/catalog.js';
import { navigationGroups, explorerFilter, readExplorerHash } from '../core/navigation.js';
import { overviewHtml } from '../graph/overview.js';
import { classifyExplorerModel, categoryTag } from '../core/classification.js';
import { tagHostExpansion } from '../core/extensions.js';
import { shellHtml, renderNavigation, renderMap, renderList, renderTagFilters } from './views.js';
import { createDetailPanel } from './details.js';
import { createInspector } from './inspector.js';
import { createRelationDialog } from './relation-dialog.js';
import { watchMapWidth } from '../graph/card-grid.js';

const instances = new WeakMap();

export function mount(root, config = {}) {
  if (!root) return;
  if (instances.has(root)) return instances.get(root);
  const document = root.ownerDocument;
  const window = document.defaultView;
  const { location, history } = window;
  const fetchImpl = window.fetch.bind(window);
  const lifetime = new window.AbortController();
  const listen = (target, type, callback) => target.addEventListener(type, callback, { signal: lifetime.signal });
  root.dataset.devkitMounted = 'true';
  const defaults = (config.defaultView || root.dataset.defaultView) === 'sheet' ? 'sheet' : 'map';
  const state = { popularityPolicy: config.popularityPolicy || {}, showAll: false, model: null, groups: [], expanded: new Set(), tool: '', category: 'all', tag: '', query: '', tab: 'about', zoom: 1, error: '', edge: '', overviewMode: 'explore', expandedHosts: new Set(), overviewReturn: null, nodePositions: new Map() };
  const starsCache = new Map();
  let starsRequest = 0;
  async function renderStarsRanking() {
    const target = $('[data-stars-ranking]');
    const category = state.model?.categories.find(item => item.id === state.category);
    const candidates = category ? [...state.model.tools.values()].filter(tool => tool.categories.includes(category.id)).map(tool => {
      const url = [...(tool.official || []), ...(tool.links || [])].map(link => link.url).find(url => /^https:\/\/github\.com\/[^/]+\/[^/?#]+\/?(?:[?#].*)?$/.test(url || ''));
      const match = url?.match(/^https:\/\/github\.com\/([^/]+\/[^/?#]+)/);
      return match ? { name: tool.name, repo: match[1].replace(/\.git$/, '') } : null;
    }).filter(Boolean) : [];
    const unique = [...new Map(candidates.map(item => [item.repo.toLowerCase(), item])).values()];
    const request = ++starsRequest;
    target.hidden = unique.length < 2;
    if (target.hidden) return;
    target.textContent = 'GitHub Stars 순위 불러오는 중…';
    const values = await Promise.all(unique.map(async item => {
      if (config.rankingsUrl) {
        const tool = [...state.model.tools.values()].find(tool => tool.repositoryMetrics?.repo === item.repo.toLowerCase());
        return { ...item, stars: tool?.repositoryMetrics?.stars ?? null };
      }
      if (!starsCache.has(item.repo)) {
        starsCache.set(item.repo, fetchImpl('https://api.github.com/repos/' + item.repo, { signal: lifetime.signal })
          .then(response => response.ok ? response.json() : null)
          .then(data => Number.isFinite(data?.stargazers_count) ? data.stargazers_count : null)
          .catch(() => null));
      }
      return { ...item, stars: await starsCache.get(item.repo) };
    }));
    if (request !== starsRequest || lifetime.signal.aborted) return;
    const ranked = values.filter(item => item.stars !== null).sort((a, b) => b.stars - a.stars);
    if (!ranked.length) { target.textContent = 'GitHub 통계를 불러올 수 없습니다. 잠시 후 다시 시도하세요.'; return; }
    const heading = document.createElement('strong');
    heading.textContent = 'GitHub Stars 순위';
    const list = document.createElement('ol');
    for (const item of ranked) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = 'https://github.com/' + item.repo;
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = item.name;
      li.append(link, document.createTextNode(' · ★ ' + item.stars.toLocaleString()));
      list.append(li);
    }
    target.replaceChildren(heading, list);
    if (ranked.length !== unique.length) {
      const note = document.createElement('small');
      note.textContent = ' · 일부 저장소 통계는 조회되지 않았습니다.';
      target.append(note);
    }
  }
  let loadRequest = 0;
  let catalogRequest;
  root.classList.add('dk-app');
  root.innerHTML = shellHtml;
  const $ = selector => root.querySelector(selector);
  const viewport = $('[data-viewport]'), stage = $('[data-stage]'), panel = $('[data-detail]');
  const details = createDetailPanel(panel, { fetchImpl, clipboard: window.navigator?.clipboard });
  const inspector = createInspector(root, panel, { onClose: closeDetail, signal: lifetime.signal });
  const relationDialog = createRelationDialog(root, { fetchImpl, clipboard: window.navigator?.clipboard, nodePositions: state.nodePositions, popularityPolicy: state.popularityPolicy, showAll: () => state.showAll });
  watchMapWidth(stage, () => { if (state.model) render(); }, lifetime.signal);
  let searchOpen = false;
  let navOpen = false;
  root.dataset.detailOpen = 'false';
  function closeDetail() {
    state.tool = ''; state.edge = '';
    inspector.hide();
    details.show(state.model, '');
    highlight(); remember();
  }
  function clearSearch() {
    state.query = ''; searchOpen = false; $('[data-search]').value = '';
    render(); remember(); fitOverview();
  }
  function setNav(open) {
    navOpen = open; root.dataset.navOpen = String(open);
    $('[data-toggle-nav]').setAttribute('aria-expanded', String(open));
  }
  function remember() {
    const scope = state.model.categories.find(category => category.id === state.category)?.name || state.category;
    const hash = new URLSearchParams({ scope, tab: state.tab });
    if (state.expanded.size) hash.set('open', [...state.expanded].join(','));
    if (state.tag) hash.set('tag', state.tag);
    if (state.expandedHosts.size || state.tag || state.tool) hash.set('hosts', [...state.expandedHosts].join(','));
    if (state.tool) hash.set('tool', state.tool);
    if (state.query) hash.set('q', state.query);
    history.replaceState(null, '', '#' + hash);
  }
  function render() {
    if (!state.model) return;
    const filtered = explorerFilter(state.model, state.groups, state.category, state.query, state.tag);
    const overview = state.category === 'all' && !state.query.trim();
    root.dataset.currentView = 'explorer';
    renderNavigation($, state);
    void renderStarsRanking();
    renderTagFilters($('[data-category-tags]'), state.model, state.query.trim() ? 'all' : state.category, state.tag);
    $('[data-status]').textContent = state.error || (overview ? `${state.model.tools.size}개 항목 · 용도별로 찾고 호스트의 하위 항목을 펼쳐보세요` : `${filtered.matches.size}개 도구 · ${filtered.edges.length}개 관계${state.query ? ' · 모든 분야 검색' : ''}`);
    $('[data-retry]').hidden = !state.error;
    $('[data-results]').hidden = !state.query.trim() || !searchOpen;
    $('[data-clear-search]').hidden = !state.query.trim();
    $('[data-overview-actions]').hidden = !overview;

    if (state.query.trim()) renderList($('[data-list]'), state, filtered); else $('[data-list]').innerHTML = '';
    stage.classList.toggle('is-cards', overview);
    stage.classList.toggle('is-relation-grid', !overview);
    if (overview) stage.innerHTML = overviewHtml(state.groups, state.expanded, state.zoom, 2, state.model, state.tool, state.expandedHosts, state.popularityPolicy, state.showAll);
    else renderMap(stage, state, filtered);
    $('[data-legend]').textContent = overview ? '용도별 카드에서 도구 선택 · +로 더 보기 · ↗로 관계도 열기' : '실선: 대안·대체·특화 / 점선: 보완·래퍼. 노드를 드래그해 배치 · 배경 드래그 또는 스크롤로 이동';
    $('[data-maptools] > div').hidden = overview;
    $('[data-scale]').textContent = Math.round(state.zoom * 100) + '%';
    highlight();
  }
  function highlight() {
    const neighbors = new Set([state.tool]);
    for (const edge of state.model.edges) if (edge.from === state.tool || edge.to === state.tool) { neighbors.add(edge.from); neighbors.add(edge.to); }
    stage.querySelectorAll('[data-tool]').forEach(node => {
      node.classList.toggle('is-selected', node.dataset.tool === state.tool);
      node.classList.toggle('is-related', !!state.tool && node.dataset.tool !== state.tool && neighbors.has(node.dataset.tool));
      node.setAttribute('aria-pressed', String(node.dataset.tool === state.tool));
    });
    stage.querySelectorAll('[data-edge]').forEach(node => {
      const edge = state.model.edges.find(item => item.id === node.dataset.edge);
      node.classList.toggle('is-selected', edge?.from === state.tool || edge?.to === state.tool);
    });
  }
  function centerSelected() {
    const node = [...stage.querySelectorAll('[data-tool]')].find(item => item.dataset.tool === state.tool);
    if (!node) return;
    const box = node.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
    viewport.scrollLeft += box.left - frame.left - (viewport.clientWidth - box.width) / 2;
    viewport.scrollTop += box.top - frame.top - (viewport.clientHeight - box.height) / 2;
  }
  function choose(id, reveal = true) {
    if (!state.model.tools.has(id)) return;
    state.tool = id; state.edge = '';
    $('[data-announcement]').textContent = state.model.tools.get(id).name + ' 선택됨';
    highlight(); remember(); renderDetail();
    inspector.show();
    if (reveal) centerSelected();
  }
  function renderDetail() {
    details.show(state.model, state.tool, state.tab, state.edge);
  }
  function setZoom(value) {
    const before = state.zoom;
    state.zoom = Math.max(.3, Math.min(2, value));
    stage.querySelectorAll('svg').forEach(svg => { svg.setAttribute('width', svg.dataset.width * state.zoom); svg.setAttribute('height', svg.dataset.height * state.zoom); });
    viewport.scrollLeft = (viewport.scrollLeft + viewport.clientWidth / 2) * state.zoom / before - viewport.clientWidth / 2;
    viewport.scrollTop = (viewport.scrollTop + viewport.clientHeight / 2) * state.zoom / before - viewport.clientHeight / 2;
    $('[data-scale]').textContent = Math.round(state.zoom * 100) + '%';
  }
  function goToScope(scope) {
    if (state.category === 'all' && scope !== 'all' && !state.query.trim()) state.overviewReturn = { expanded: new Set(state.expanded), zoom: state.zoom, left: viewport.scrollLeft, top: viewport.scrollTop };
    state.category = scope; state.tag = ''; state.query = ''; searchOpen = false; $('[data-search]').value = ''; state.zoom = 1;
    setNav(false);
    const parent = state.groups.find(group => group.id === scope || group.categories.some(category => category.id === scope));
    if (parent) state.expanded.add(parent.id);
    render(); remember(); viewport.scrollTop = 0; viewport.scrollLeft = 0;
    if (scope === 'all') {
      if (state.overviewReturn) { const previous = state.overviewReturn; state.overviewReturn = null; state.expanded = previous.expanded; render(); setZoom(previous.zoom); viewport.scrollLeft = previous.left; viewport.scrollTop = previous.top; remember(); }
      else fitOverview();
    }
  }
  function findTool(id, tab = state.tab, keepSearch = false) {
    const tool = state.model.tools.get(id);
    if (!tool) return;
    state.tab = tab;
    for (const host of Object.values(tool.hostsByCategory || {}).flat()) state.expandedHosts.add(host);
    searchOpen = false;
    if (keepSearch && state.query.trim()) render();
    else goToScope(tool.categories[0] || 'all');
    choose(id); centerSelected();
  }
  function fitOverview() {
    const svg = stage.querySelector('svg');
    if (svg && state.category === 'all' && !state.query.trim()) {
      setZoom(Math.min(1, Math.max(state.overviewMode === 'macro' ? .3 : .78, (viewport.clientWidth - 32) / Number(svg.dataset.width))));
      viewport.scrollLeft = 0;
    }
  }
  function activate(event) {
    if (event.target.closest('a.dk-node-metrics')) return;
    const element = event.target.closest('button, [data-tool], [data-edge], [data-category], [data-expand], [data-open-map], [data-toggle-host]');
    if (!element || !root.contains(element)) return;
    const data = element.dataset;
    if ('togglePopularity' in data) { state.showAll = !state.showAll; element.setAttribute('aria-pressed', String(state.showAll)); element.textContent = state.showAll ? '전체 도구 표시 중' : '인기 도구 우선'; render(); return; }
    if ('retry' in data) { start(); return; }
    if ('toggleNav' in data) { setNav(!navOpen); return; }
    if ('closeDetail' in data && state.model) { closeDetail(); return; }
    if ('clearSearch' in data && state.model) { clearSearch(); $('[data-search]').focus(); return; }
    if (!state.model) return;
    if (data.openMap) { relationDialog.open(data.openMap, state.model, state.groups, element); return; }
    if (data.toggleHost) {
      for (const category of state.model.tools.get(data.toggleHost)?.categories || []) state.expanded.add(category);
      if (!state.expandedHosts.delete(data.toggleHost)) state.expandedHosts.add(data.toggleHost);
      render(); remember();
      [...stage.querySelectorAll('[data-toggle-host]')].find(button => button.dataset.toggleHost === data.toggleHost)?.focus({ preventScroll: true });
      return;
    }
    if ('categoryTag' in data) {
      state.tag = categoryTag(state.model, state.category, data.categoryTag); state.zoom = 1;
      state.expandedHosts = tagHostExpansion(state.model, state.category, state.tag);
      render(); remember(); viewport.scrollTop = 0; viewport.scrollLeft = 0;
      [...$('[data-category-tags]').querySelectorAll('button')].find(button => button.dataset.categoryTag === state.tag)?.focus({ preventScroll: true });
      return;
    }
    if (data.overviewMode) {
      state.overviewMode = data.overviewMode; state.zoom = 1;
      render(); fitOverview(); remember(); viewport.scrollTop = 0;
      return;
    }
    if (data.category) {
      goToScope(data.category);
      if (event.detail === 0) $('[data-categories]').querySelector(`[data-category="${data.category}"]`)?.focus();
    } else if (data.expand || 'expandAll' in data || 'collapseAll' in data) {
      if ('expandAll' in data) {
        state.expanded = new Set(state.groups.flatMap(group => group.categories.map(category => category.id)));
        state.expandedHosts = new Set([...state.model.tools.values()].flatMap(tool => Object.values(tool.hostsByCategory || {}).flat()));
      }
      else if ('collapseAll' in data) { state.expanded.clear(); state.expandedHosts.clear(); }
      else {
        const group = state.groups.find(group => group.id === data.expand);
        const ids = group ? [group.id, ...group.categories.map(category => category.id)] : [data.expand];
        const open = state.expanded.has(data.expand);
        for (const id of ids) { if (open) state.expanded.delete(id); else state.expanded.add(id); }
      }
      render(); remember(); fitOverview();
      if (data.expand) {
        const area = stage.contains(element) ? stage : $('[data-categories]');
        area.querySelector(`[data-expand="${data.expand}"]`)?.focus({ preventScroll: true });
      }
    } else if (data.quick || data.searchTool) findTool(data.quick || data.searchTool, data.quick ? 'usage' : 'about', true);
    else if (data.tool) choose(data.tool, false);
    else if (data.edge) {
      const edge = state.model.edges.find(item => item.id === data.edge);
      if (edge) { state.tab = 'about'; choose(edge.to); state.edge = edge.id; renderDetail(); }
    } else if (data.related) {
      if (state.category === 'all' && !state.query.trim()) {
        const parent = state.groups.find(group => group.tools.has(data.related));
        if (parent) {
          state.expanded.add(parent.id);
          const category = parent.categories.find(category => state.model.tools.get(data.related).categories.includes(category.id));
          state.expanded.add(category.id);
        }
        render(); choose(data.related, false);
      }
      else findTool(data.related, 'about');
    }
    else if (data.tab) { state.tab = data.tab; remember(); renderDetail(); if (event.detail === 0) $('[data-tab="' + data.tab + '"]').focus(); }
    else if (data.zoom) {
      if (data.zoom === 'fit') {
        const width = Math.max(1, ...[...stage.querySelectorAll('svg')].map(svg => Number(svg.dataset.width)));
        setZoom(Math.min(1, (viewport.clientWidth - 36) / width)); viewport.scrollLeft = 0;
      } else setZoom(data.zoom === 'reset' ? 1 : state.zoom + (data.zoom === 'in' ? .15 : -.15));
    } else if ('tldrRetry' in data) details.retry();
    else if ('copy' in data) details.copy(element);
  }
  listen(root, 'click', activate);
  listen(root, 'keydown', event => {
    if (event.target.matches('[data-tool], [data-edge], [data-category], [data-expand], [data-open-map], [data-toggle-host]') && event.target.tagName.toLowerCase() === 'g' && ['Enter', ' '].includes(event.key)) { event.preventDefault(); activate(event); }
  });
  listen($('[data-search]'), 'input', event => {
    state.query = event.target.value; searchOpen = !!state.query.trim(); render(); remember(); viewport.scrollTop = 0; viewport.scrollLeft = 0;
    if (!state.query.trim()) fitOverview();
  });
  listen($('[data-search]'), 'keydown', event => {
    if (!state.model) return;
    if (event.key === 'Escape') { event.stopPropagation(); if (state.tool) closeDetail(); else clearSearch(); }
    if (event.key === 'ArrowDown' && state.query.trim()) {
      searchOpen = true; $('[data-results]').hidden = false;
      $('[data-list]').querySelector('[data-search-tool]')?.focus(); event.preventDefault();
    }
    if (event.key === 'Enter') {
      const first = $('[data-list]').querySelector('[data-quick]');
      if (first) { event.preventDefault(); findTool(first.dataset.quick, 'usage', true); }
    }
  });
  let drag = null;
  listen(viewport, 'pointerdown', event => {
    if (stage.classList.contains('is-cards') || event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('[data-tool], [data-edge], [data-category], [data-expand], [data-open-map], [data-toggle-host]')) return;
    drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId); viewport.classList.add('is-dragging'); event.preventDefault();
  });
  listen(viewport, 'pointermove', event => {
    if (!drag) return;
    viewport.scrollLeft = drag.left + drag.x - event.clientX; viewport.scrollTop = drag.top + drag.y - event.clientY;
  });
  const stopDrag = () => { drag = null; viewport.classList.remove('is-dragging'); };
  listen(viewport, 'pointerup', stopDrag); listen(viewport, 'pointercancel', stopDrag); listen(viewport, 'lostpointercapture', stopDrag);
  // CSS workspace mode also works on iPad and embedded hosts without Fullscreen API.
  let workspace = false;
  function toggleWorkspace() {
    workspace = !workspace;
    root.classList.toggle('is-expanded', workspace);
    $('[data-fullscreen]').textContent = workspace ? '넓게 보기 닫기 ×' : '넓게 보기 ⛶';
    if (state.model) { render(); fitOverview(); inspector.sync(); }
  }
  listen($('[data-fullscreen]'), 'click', toggleWorkspace);
  listen($('[data-search]'), 'focus', () => {
    if (state.query.trim()) { searchOpen = true; $('[data-results]').hidden = false; }
  });
  listen(root, 'focusout', event => {
    if (event.relatedTarget && !event.relatedTarget.closest?.('.dk-search-wrap')) {
      searchOpen = false; $('[data-results]').hidden = true;
    }
  });
  listen(document, 'pointerdown', event => {
    if (!event.target.closest?.('.dk-search-wrap')) { searchOpen = false; $('[data-results]').hidden = true; }
  });
  listen($('[data-list]'), 'keydown', event => {
    const rows = [...$('[data-list]').querySelectorAll('[data-search-tool]')];
    const row = event.target.closest?.('.dk-search-row')?.querySelector('[data-search-tool]');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) $('[data-search]').focus(); else rows[Math.min(next, rows.length - 1)]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      $('[data-search]').focus(); searchOpen = false; $('[data-results]').hidden = true;
    }
  });
  listen(window, 'keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.matches?.('input, textarea, select, [contenteditable="true"]') && !$('[data-detail-dialog]').open) {
      event.preventDefault(); $('[data-search]').focus();
    } else if (event.key === 'Escape' && !relationDialog.isOpen && !$('[data-detail-dialog]').open) {
      if (state.tool) closeDetail();
      else if (navOpen) setNav(false);
      else if (workspace) toggleWorkspace();
    }
  });
  function restore() {
    state.overviewReturn = null;
    Object.assign(state, readExplorerHash(location.hash, state.model, state.groups, defaults));
    state.tag = ''; // Legacy tags reveal hosts, but cannot leave an invisible active filter.
    $('[data-search]').value = state.query; searchOpen = false; render(); if (state.tool) choose(state.tool, false); else { inspector.hide({ focus: false }); renderDetail(); } centerSelected(); fitOverview();
  }
  listen(window, 'resize', () => { if (state.model && state.category === 'all' && !state.query.trim()) { render(); fitOverview(); } });
  listen(window, 'hashchange', () => { if (state.model) restore(); });
  async function start() {
    const request = ++loadRequest;
    catalogRequest?.abort();
    catalogRequest = new window.AbortController();
    const requestOptions = { fetchImpl, signal: catalogRequest.signal };
    $('[data-retry]').hidden = true; $('[data-search]').disabled = true;
    $('[data-status]').textContent = 'Reference 데이터를 불러오는 중…';
    try {
      let model = config.model;
      if (!model) {
        const catalog = config.catalog || await fetchCatalog(config.catalogUrl || root.dataset.catalog || root.getAttribute('src'), requestOptions);
        const reference = splitReference(catalog);
        validateCatalog(reference.catalog, 'categories');
        validateCatalog(reference.cheats, 'groups');
        model = buildModel(reference.catalog, reference.cheats);
      }
      if (request !== loadRequest) return;
      if (config.rankingsUrl) {
        try {
          const response = await fetchImpl(config.rankingsUrl, { signal: catalogRequest.signal });
          if (response.ok) attachRepositoryMetrics(model, await response.json());
        } catch { /* Optional metrics must not prevent catalog navigation. */ }
      }
      if (request !== loadRequest) return;
      state.model = classifyExplorerModel(model);
      state.groups = navigationGroups(state.model);
      $('[data-toggle-popularity]').hidden = !Number.isFinite(state.popularityPolicy.defaultMinStars);
      state.error = '';
      $('[data-search]').disabled = false; restore();
    } catch (error) {
      if (request !== loadRequest) return;
      const message = error instanceof Error ? error.message : String(error);
      console.error('[reference-explorer] Failed to load catalog:', error);
      $('[data-status]').textContent = 'Reference 데이터를 불러오지 못했습니다: ' + message;
      $('[data-retry]').hidden = false;
    }
  }
  const api = {
    ready: null,
    destroy() {
      if (lifetime.signal.aborted) return;
      ++loadRequest;
      catalogRequest?.abort();
      lifetime.abort();
      relationDialog.destroy();
      details.destroy();
      inspector.destroy();
      root.classList.remove('is-expanded');
      instances.delete(root);
      delete root.dataset.devkitMounted;
      root.innerHTML = '';
    },
  };
  instances.set(root, api);
  api.ready = start();
  return api;
}
