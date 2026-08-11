// ==================== 配置 ====================
const CONFIG_FILES = [
    'tag', 'language', 'artist', 'parody', 'character', 'group',
    'category', 'pages', 'favorites', 'uploaded', 'title', 'jtitle'
];
const CONFIG_FILENAME_MAP = {
    'tag':       'nhentai_tags',
    'language':  'nhentai_languages',
    'artist':    'nhentai_artists',
    'parody':    'nhentai_parodys',
    'character': 'nhentai_characters',
    'group':     'nhentai_groups',
    'category':  'nhentai_categorys',
};
const RAW_VALUE_FIELDS = ['pages', 'favorites', 'uploaded'];
const PAGE_SIZE = 30;

// ==================== 状态 ====================
const loadedConfigs = {};
const activeFilters = {};
const customItems = {};
const pageState = {};  // { fieldName: { page: 0, keyword: '' } }

// ==================== DOM 引用 ====================
const resultArea = document.getElementById('search_result');
const toastEl    = document.getElementById('toast');
let toastTimer   = null;

// ==================== Toast ====================
function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// ==================== 工具函数 ====================
function getContainer(field) {
    return document.getElementById(`presets_${field}`);
}

const NHENTAI_SEARCH_BASE = 'https://nhentai.net/search?q=';
function openSearch() {
    const text = resultArea.value.trim();
    if (!text) { showToast('当前结果为空白'); return; }
    window.open(NHENTAI_SEARCH_BASE + encodeURIComponent(text), '_blank', 'noopener');
}

// ==================== 结果显示 ====================
function updateResultDisplay() {
    const parts = [];
    CONFIG_FILES.forEach(key => {
        Array.from(activeFilters[key] || []).forEach(val => {
            parts.push(RAW_VALUE_FIELDS.includes(key) ? `${key}:${val}` : `${key}:"${val}"`);
        });
    });
    resultArea.value = parts.join(' ');
    refreshButtonStates();
}

function refreshButtonStates() {
    document.querySelectorAll('.preset-btn').forEach(btn => {
        const set = activeFilters[btn.dataset.field];
        if (set) btn.classList.toggle('active', set.has(btn.dataset.value));
    });
}

// ==================== 预设按钮 ====================
function createPresetButton(field, label, value) {
    const btn = document.createElement('button');
    btn.className     = 'preset-btn';
    btn.textContent   = label;
    btn.dataset.field = field;
    btn.dataset.value = value;
    btn.addEventListener('click', () => toggleFilter(field, value));
    return btn;
}

// ==================== 分页控件 ====================
function changePage(fieldName, direction) {
    pageState[fieldName].page += direction;
    renderPresetButtons(fieldName);
}

function updatePagination(fieldName, page, totalPages) {
    const div = document.getElementById(`pagination_${fieldName}`);
    if (!div) return;
    div.style.display = totalPages <= 1 ? 'none' : 'flex';
    div.children[0].disabled      = page === 0;
    div.children[1].textContent   = `${page + 1} / ${totalPages}`;
    div.children[2].disabled      = page >= totalPages - 1;
}

// ==================== 预设按钮渲染 ====================
// 数据层：激活项置顶 → 关键词过滤 → 分页截取 → DocumentFragment 一次写入
function renderPresetButtons(fieldName) {
    const container = getContainer(fieldName);
    if (!container) return;

    const state     = pageState[fieldName];
    const activeSet = activeFilters[fieldName] || new Set();
    const all       = [...(loadedConfigs[fieldName]?.items || []), ...(customItems[fieldName] || [])];

    const sorted = [
        ...all.filter(item =>  activeSet.has(item.name)),
        ...all.filter(item => !activeSet.has(item.name)),
    ];

    const filtered = state.keyword
        ? sorted.filter(item => (item.slug || item.name).toLowerCase().includes(state.keyword))
        : sorted;

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    state.page = Math.min(state.page, totalPages - 1);
    const pageItems = filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

    const fragment = document.createDocumentFragment();
    pageItems.forEach(item => {
        const btn = createPresetButton(fieldName, item.slug || item.name, item.name);
        btn.classList.toggle('active', activeSet.has(item.name));
        fragment.appendChild(btn);
    });
    container.innerHTML = '';
    container.appendChild(fragment);

    updatePagination(fieldName, state.page, totalPages);
}

// ==================== 按钮过滤（数据层） ====================
function filterButtons(fieldName) {
    pageState[fieldName].keyword = document.getElementById(`search_${fieldName}`)?.value?.toLowerCase() || '';
    pageState[fieldName].page    = 0;
    renderPresetButtons(fieldName);
}

// ==================== 切换选中 ====================
function toggleFilter(field, value) {
    const set = activeFilters[field];
    if (!set) return;
    set.has(value) ? set.delete(value) : set.add(value);
    renderPresetButtons(field);
    updateResultDisplay();
}

// ==================== 自定义值添加 ====================
function addCustomValue(fieldName) {
    const input = document.getElementById(`input_${fieldName}`);
    if (!input) return;
    const val = input.value.trim();
    if (!val) { showToast('请输入内容'); return; }

    const set = activeFilters[fieldName];
    if (set.has(val)) {
        showToast(`"${val}" 已在组合中`);
        input.value = '';
        return;
    }
    set.add(val);

    if (!customItems[fieldName].some(t => t.name === val)) {
        customItems[fieldName].push({ name: val, slug: val });
    }
    pageState[fieldName].page = 0;
    renderPresetButtons(fieldName);
    updateResultDisplay();
    input.value = '';
    showToast(`已添加: ${val}`);
}

// ==================== 渲染所有字段 ====================
function renderFields() {
    const container = document.getElementById('fields_container');
    container.innerHTML = '';

    CONFIG_FILES.forEach(fieldName => {
        const config = loadedConfigs[fieldName];
        if (!config) return;

        const group = document.createElement('div');
        group.className = 'field-group';

        // 标题
        const titleDiv = document.createElement('div');
        titleDiv.className = 'field-title';
        const h3 = document.createElement('h3');
        h3.textContent = config.label || fieldName;
        titleDiv.appendChild(h3);
        group.appendChild(titleDiv);

        // 搜索框（ID: search_${fieldName}）
        const searchDiv = document.createElement('div');
        searchDiv.className = 'search-filter';
        const searchInput = document.createElement('input');
        searchInput.type        = 'text';
        searchInput.id          = `search_${fieldName}`;
        searchInput.placeholder = `搜索 ${config.label}...`;
        searchInput.addEventListener('input', () => filterButtons(fieldName));
        searchDiv.appendChild(searchInput);
        group.appendChild(searchDiv);

        // 预设按钮区（ID: presets_${fieldName}）
        const presetsDiv = document.createElement('div');
        presetsDiv.id        = `presets_${fieldName}`;
        presetsDiv.className = 'scrollable-presets';
        group.appendChild(presetsDiv);

        // 翻页控件（ID: pagination_${fieldName}）
        const paginationDiv = document.createElement('div');
        paginationDiv.id           = `pagination_${fieldName}`;
        paginationDiv.className    = 'pagination';
        paginationDiv.style.display = 'none';

        const prevBtn = document.createElement('button');
        prevBtn.className   = 'page-btn';
        prevBtn.textContent = '‹';
        prevBtn.addEventListener('click', () => changePage(fieldName, -1));

        const pageInfo = document.createElement('span');
        pageInfo.className = 'page-info';

        const nextBtn = document.createElement('button');
        nextBtn.className   = 'page-btn';
        nextBtn.textContent = '›';
        nextBtn.addEventListener('click', () => changePage(fieldName, 1));

        paginationDiv.appendChild(prevBtn);
        paginationDiv.appendChild(pageInfo);
        paginationDiv.appendChild(nextBtn);
        group.appendChild(paginationDiv);

        // 分割线
        const divider = document.createElement('div');
        divider.className = 'divider';
        group.appendChild(divider);

        // 自定义输入（ID: input_${fieldName}）
        const customDiv = document.createElement('div');
        customDiv.className = 'field-controls';

        const customInput = document.createElement('input');
        customInput.type        = 'text';
        customInput.id          = `input_${fieldName}`;
        customInput.placeholder = `输入 ${config.label}...`;
        customInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') addCustomValue(fieldName);
        });

        const customBtn = document.createElement('button');
        customBtn.className   = 'btn btn-primary';
        customBtn.textContent = '添加';
        customBtn.addEventListener('click', () => addCustomValue(fieldName));

        customDiv.appendChild(customInput);
        customDiv.appendChild(customBtn);
        group.appendChild(customDiv);

        container.appendChild(group);
    });

    // 分页后每字段最多 PAGE_SIZE 个按钮，全量填充代价极小
    CONFIG_FILES.forEach(key => renderPresetButtons(key));
    refreshButtonStates();
}

// ==================== 清空 ====================
function clearAll() {
    CONFIG_FILES.forEach(key => {
        activeFilters[key]    = new Set();
        customItems[key]      = [];
        pageState[key].page   = 0;
        pageState[key].keyword = '';
    });
    document.querySelectorAll('.search-filter input').forEach(el => el.value = '');
    CONFIG_FILES.forEach(key => renderPresetButtons(key));
    updateResultDisplay();
    showToast('已清空所有标签');
}

// ==================== 初始化 ====================
async function loadConfigs() {
    const ts = Date.now();
    await Promise.all(CONFIG_FILES.map(async name => {
        const fallback = { field: name, label: name, items: [] };
        try {
            const filename = CONFIG_FILENAME_MAP[name] || name;
            const res = await fetch(`${filename}.json?t=${ts}`, { cache: 'no-store' });
            loadedConfigs[name] = res.ok ? await res.json() : fallback;
        } catch (_) {
            loadedConfigs[name] = fallback;
        }
    }));
    CONFIG_FILES.forEach(key => {
        activeFilters[key] = new Set();
        customItems[key]   = [];
        pageState[key]     = { page: 0, keyword: '' };
    });
    renderFields();
    showToast('已加载最新配置 ✓');
}

// ==================== 事件绑定 ====================
document.addEventListener('DOMContentLoaded', loadConfigs);
document.getElementById('clearResultBtn').addEventListener('click', clearAll);
document.getElementById('searchResultBtn').addEventListener('click', openSearch);
toastEl?.addEventListener('click', () => {
    toastEl.classList.remove('show');
    clearTimeout(toastTimer);
});
