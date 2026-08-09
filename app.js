// ==================== 配置 ====================
const CONFIG_FILES = [
    'tag', 'language', 'artist', 'parody', 'character', 'group',
    'category', 'pages', 'favorites', 'uploaded', 'title', 'jtitle'
];
// API 数据文件使用 nhentai_ 前缀；retain_data 文件名与字段名相同，不在此映射
const CONFIG_FILENAME_MAP = {
    'tag':       'nhentai_tags',
    'language':  'nhentai_languages',
    'artist':    'nhentai_artists',
    'parody':    'nhentai_parodys',
    'character': 'nhentai_characters',
    'group':     'nhentai_groups',
    'category':  'nhentai_categorys',
};
const RAW_VALUE_FIELDS = ['pages', 'favorites', 'uploaded'];  // 不加引号的字段

// ==================== 状态 ====================
const loadedConfigs = {};
const activeFilters = {};
const customItems = {};  // 用户手动输入的自定义条目，按字段分组：{ fieldName: [{name, slug}] }

// ==================== DOM 引用 ====================
const resultArea = document.getElementById('search_result');
const toastEl    = document.getElementById('toast');
let toastTimer   = null;

// ==================== Toast 提示 ====================
function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

// ==================== 工具函数 ====================
// 所有字段的预设容器 ID 统一为 presets_${field}
function getContainer(field) {
    return document.getElementById(`presets_${field}`);
}

const NHENTAI_SEARCH_BASE = 'https://nhentai.net/search?q=';
function openSearch() {
    const text = resultArea.value.trim();
    if (!text) { showToast('当前结果为空白'); return; }
    window.open(NHENTAI_SEARCH_BASE + encodeURIComponent(text), '_blank', 'noopener');
}

// ==================== 核心逻辑 ====================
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

// 激活的按钮排在前面，其余按 data-order 升序
function sortPresetButtons(field) {
    const container = getContainer(field);
    if (!container) return;
    const set = activeFilters[field] || new Set();
    Array.from(container.children)
        .sort((a, b) => {
            const diff = (set.has(a.dataset.value) ? 0 : 1) - (set.has(b.dataset.value) ? 0 : 1);
            return diff !== 0 ? diff : (Number(a.dataset.order) || 0) - (Number(b.dataset.order) || 0);
        })
        .forEach(el => container.appendChild(el));
}

// 切换选中状态：已选则取消，未选则添加
function toggleFilter(field, value) {
    const set = activeFilters[field];
    if (!set) return;
    set.has(value) ? set.delete(value) : set.add(value);
    sortPresetButtons(field);
    updateResultDisplay();
}

// ==================== 预设按钮 ====================
function createPresetButton(field, label, value, order) {
    const btn = document.createElement('button');
    btn.className     = 'preset-btn';
    btn.textContent   = label;
    btn.dataset.field = field;
    btn.dataset.value = value;
    btn.dataset.order = order;
    btn.addEventListener('click', () => toggleFilter(field, value));
    return btn;
}

// ==================== 按钮过滤（统一） ====================
// 搜索框 ID 统一为 search_${field}，匹配 renderFields 中的 ID 命名
function filterButtons(fieldName) {
    const keyword   = document.getElementById(`search_${fieldName}`)?.value?.toLowerCase() || '';
    const container = getContainer(fieldName);
    if (!container) return;
    container.querySelectorAll('.preset-btn').forEach(btn => {
        btn.style.display = btn.textContent.toLowerCase().includes(keyword) ? 'inline-block' : 'none';
    });
}

// ==================== 预设按钮渲染（统一） ====================
// 所有字段均渲染：JSON 预设项 + 用户手动添加的 customItems[fieldName]
function renderPresetButtons(fieldName) {
    const container = getContainer(fieldName);
    if (!container) return;
    const preset = loadedConfigs[fieldName]?.items || [];
    const custom = customItems[fieldName] || [];
    const fragment = document.createDocumentFragment();
    [...preset, ...custom].forEach((item, index) => {
        fragment.appendChild(createPresetButton(fieldName, item.slug || item.name, item.name, index));
    });
    container.innerHTML = '';
    container.appendChild(fragment);
}

// ==================== 自定义值添加（统一） ====================
// 所有字段：写入 activeFilters + 记录到 customItems 并重渲染按钮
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
    renderPresetButtons(fieldName);

    filterButtons(fieldName);
    sortPresetButtons(fieldName);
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
        // 字段卡片
        const group = document.createElement('div');
        group.className = 'field-group';

        // 标题
        const titleDiv = document.createElement('div');
        titleDiv.className = 'field-title';
        const titleH3 = document.createElement('h3');
        titleH3.textContent = config.label || fieldName;
        titleDiv.appendChild(titleH3);
        group.appendChild(titleDiv);

        // 搜索框（ID: search_${fieldName}）
        const searchDiv = document.createElement('div');
        searchDiv.className = 'search-filter';
        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.id = `search_${fieldName}`;
        searchInput.placeholder = `搜索 ${config.label}...`;
        searchInput.addEventListener('input', () => filterButtons(fieldName));
        searchDiv.appendChild(searchInput);
        group.appendChild(searchDiv);

        // 预设按钮区（ID: presets_${fieldName}）
        // 按钮由后续 renderPresetButtons() 统一填充
        const presetsDiv = document.createElement('div');
        presetsDiv.id = `presets_${fieldName}`;
        presetsDiv.className = 'scrollable-presets';
        group.appendChild(presetsDiv);

        // 预设区与输入区之间的分割线
        const divider = document.createElement('div');
        divider.className = 'divider';
        group.appendChild(divider);

        // 自定义输入（ID: input_${fieldName}）
        const customDiv = document.createElement('div');
        customDiv.className = 'field-controls';

        const customInput = document.createElement('input');
        customInput.type = 'text';
        customInput.id = `input_${fieldName}`;
        customInput.placeholder = `输入 ${config.label}...`;
        customInput.addEventListener('keydown', (e) => {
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

    // DOM 就绪后统一填充所有字段的预设按钮
    CONFIG_FILES.forEach(key => renderPresetButtons(key));
    refreshButtonStates();
}

// ==================== 清空 ====================
function clearAll() {
    CONFIG_FILES.forEach(key => activeFilters[key] = new Set());
    document.querySelectorAll('.search-filter input').forEach(el => el.value = '');

    // 只对有自定义条目的字段重渲染（移除自定义按钮）
    // 其余字段的 active 状态由 updateResultDisplay → refreshButtonStates 负责清除
    CONFIG_FILES.forEach(key => {
        if (customItems[key].length > 0) {
            customItems[key] = [];
            renderPresetButtons(key);
        }
    });
    updateResultDisplay();
    showToast('已清空所有标签');
}

// ==================== 初始化 ====================
async function loadConfigs() {
    const ts = Date.now();
    await Promise.all(CONFIG_FILES.map(async (name) => {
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
        customItems[key] = [];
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
