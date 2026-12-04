import { DEFAULT_DRONE_MODEL, DRONE_MODELS, isDroneModelId, type DroneModelId, type ExamplesSet } from '../../core/drone-models.js';
import { describeExample, exampleModules, type ExampleModule } from './example-metadata.js';
import { exampleTopics, type ExampleTopic } from './example-topics.js';
import type { UICallbacks } from '../index.js';
import { normalizeSearchText } from '../../shared/search-text.js';

const languages: Record<ExamplesSet, string> = {
    lua: 'Lua', python: 'Python · SDK1', 'python-sdk2': 'Python · SDK2', blocks: 'Blockly', 'blocks-bricks': 'Pioneer Bricks'
};
const setsForModel: Record<DroneModelId, readonly ExamplesSet[]> = {
    'pioneer-basic': ['lua', 'python', 'python-sdk2', 'blocks'],
    'pioneer-mini2': ['python-sdk2', 'blocks-bricks']
};
const tutorials: Partial<Record<ExamplesSet, string[]>> = {
    lua: ['@tutorial/gnss.lua', '@tutorial/barometer.lua'],
    'python-sdk2': ['@tutorial/gnss.py', '@tutorial/barometer.py']
};
type Entry = ReturnType<typeof describeExample> & { path: string; set: ExamplesSet; searchText: string };
const pageSize = 24;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, value: string) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = value;
    return element;
}

export function openExampleWizard(initialModel: DroneModelId, currentSet: ExamplesSet, openFile: UICallbacks['onFileSelect']) {
    if (document.getElementById('example-wizard')) return;
    const trigger = document.activeElement as HTMLElement | null;
    const dialog = document.createElement('dialog');
    dialog.id = 'example-wizard';
    dialog.className = 'example-wizard';
    dialog.setAttribute('aria-labelledby', 'example-title');
    dialog.innerHTML = `
        <header class="example-wizard__header"><h2 id="example-title">Мастер примеров</h2>
            <button type="button" id="example-close" aria-label="Закрыть мастер примеров"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
        <div class="example-wizard__body">
          <aside class="example-wizard__filters" aria-label="Фильтры примеров">
            <label>Модель дрона<select id="example-model"></select></label>
            <label>Язык и среда<select id="example-language"></select></label>
            <label class="example-wizard__topic">Учебная тема<select id="example-topic"></select></label>
            <details class="example-wizard__equipment"><summary>Датчики и модули <span id="example-module-count"></span></summary>
                <div id="example-modules"></div></details>
            <button type="button" class="example-wizard__reset" id="example-reset" hidden>Сбросить фильтры</button>
          </aside>
          <section class="example-wizard__library" aria-label="Подходящие примеры">
            <div class="example-wizard__search"><label><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input id="example-query" type="search" aria-label="Найти пример" placeholder="Поиск по названию или задаче" autocomplete="off"></label>
                <span id="example-count" role="status"></span></div>
            <div class="example-wizard__scroll"><p id="example-status" role="status"></p><button id="example-retry" type="button" hidden>Повторить загрузку</button>
                <div id="example-results"></div><button id="example-more" type="button" hidden>Показать ещё</button></div>
          </section>
        </div>
        <footer class="example-wizard__footer"><div><strong id="example-chosen">Выберите пример</strong><p id="example-requirements"></p></div>
            <button type="button" id="example-open" disabled>Открыть пример и сцену</button></footer>`;
    document.body.append(dialog);
    const get = <T extends HTMLElement>(id: string) => dialog.querySelector<T>('#example-' + id)!;
    const modelField = get<HTMLSelectElement>('model');
    const language = get<HTMLSelectElement>('language');
    const topic = get<HTMLSelectElement>('topic');
    const search = get<HTMLInputElement>('query');
    const result = get('results');
    const submit = get<HTMLButtonElement>('open');
    const status = get('status');
    const retry = get<HTMLButtonElement>('retry');
    const more = get<HTMLButtonElement>('more');
    const reset = get<HTMLButtonElement>('reset');
    topic.add(new Option('Все темы', 'all'));
    for (const name of exampleTopics) topic.add(new Option(name, name));
    const lifetime = new AbortController();
    const files = new Map<ExamplesSet, string[]>();
    let activeModel = initialModel;
    let catalog: Entry[] = [];
    let matches: Entry[] = [];
    const modules = new Set<ExampleModule>();
    let chosen: Entry | undefined;
    let generation = 0;
    let visibleCount = pageSize;
    let opening = false;
    let openError = '';
    let loading = false;
    let missingSets = false;

    function choose(entry: Entry | undefined) {
        chosen = entry;
        submit.disabled = opening || !entry;
        get('chosen').textContent = entry?.title ?? 'Выберите пример';
        const needsRadxa = activeModel === 'pioneer-basic' && entry?.set === 'python-sdk2';
        const sceneHint = entry?.modules.includes('swarm') ? 'Для участников роя используется одна общая сцена.' : 'Пример заменит объекты текущей сцены.';
        get('requirements').textContent = [entry ? sceneHint : '',
            needsRadxa ? 'Для SDK2 на Базовом нужен Radxa Zero 3W.' : '', entry?.requirements].filter(Boolean).join(' ');
        result.querySelectorAll<HTMLButtonElement>('[data-example-index]').forEach(card => {
            card.setAttribute('aria-pressed', String(entry === matches[Number(card.dataset.exampleIndex)]));
        });
    }

    function render() {
        const words = normalizeSearchText(search.value).split(/\s+/).filter(Boolean);
        const filters = [...modules];
        const candidates = catalog.filter(entry => (language.value === 'all' || entry.set === language.value)
            && filters.every(module => entry.modules.includes(module))
            && words.every(word => entry.searchText.includes(word)));
        const topicCounts = new Map<ExampleTopic, number>();
        for (const entry of candidates) topicCounts.set(entry.topic, (topicCounts.get(entry.topic) ?? 0) + 1);
        for (const option of Array.from(topic.options)) {
            if (option.value === 'all') continue;
            const count = topicCounts.get(option.value as ExampleTopic) ?? 0;
            option.textContent = `${option.value} (${count})`;
            option.disabled = count === 0 && !option.selected;
        }
        matches = topic.value === 'all' ? candidates : candidates.filter(entry => entry.topic === topic.value);
        const cards = matches.slice(0, visibleCount).map((entry, index) => {
            const card = node('button', 'example-card', '');
            card.type = 'button';
            card.dataset.exampleIndex = String(index);
            const meta = node('span', 'example-card__meta', '');
            meta.append(node('span', 'example-card__language', languages[entry.set]), node('span', 'example-card__topic', entry.topic));
            card.append(meta, node('strong', 'example-card__title', entry.title),
                node('span', 'example-card__description', entry.description));
            if (entry.modules.length) card.append(node('span', 'example-card__modules', entry.modules.map(m => exampleModules[m]).join(' · ')));
            return card;
        });
        result.replaceChildren(...cards);
        more.hidden = matches.length <= visibleCount;
        more.textContent = `Показать ещё ${Math.min(pageSize, Math.max(0, matches.length - visibleCount))}`;
        reset.hidden = !(words.length || modules.size || topic.value !== 'all' || language.value !== 'all');
        get('module-count').textContent = filters.length ? `(${filters.length})` : '';
        retry.hidden = !missingSets || loading;
        status.textContent = openError || (opening ? 'Открываем программу…' : loading ? 'Загружаем библиотеку…'
            : missingSets ? 'Часть библиотеки недоступна. Встроенные программы можно открыть сейчас.'
            : !matches.length ? 'Подходящих примеров нет. Смените тему или сбросьте фильтры.' : '');
        get('count').textContent = `Найдено: ${matches.length}`;
        choose(chosen && matches.includes(chosen) ? chosen : undefined);
    }

    function updateCatalog() {
        const sets = setsForModel[activeModel];
        const order = [currentSet, ...sets.filter(set => set !== currentSet)].filter(set => sets.includes(set));
        const previous = chosen;
        catalog = order.flatMap(set => [...new Set([...(tutorials[set] ?? []), ...(files.get(set) ?? [])])].map(path => {
            const entry = describeExample(set, path, activeModel);
            const searchText = normalizeSearchText([entry.title, entry.description, entry.topic, path, languages[set],
                ...entry.modules.map(module => exampleModules[module]), entry.modules.includes('gnss') ? 'GPS ГЛОНАСС GNSS' : '',
                set === 'blocks' || set === 'blocks-bricks' ? 'блоки блочное программирование' : ''].join(' '));
            return { ...entry, path, set, searchText };
        })).filter(entry => !entry.models || entry.models.includes(activeModel));
        if (previous) chosen = catalog.find(entry => entry.set === previous.set && entry.path === previous.path);
        const available = new Set(catalog.flatMap(item => item.modules));
        const checks = (Object.keys(exampleModules) as ExampleModule[]).filter(key => available.has(key)).map(key => {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.dataset.module = key;
            input.checked = modules.has(key);
            label.append(input, exampleModules[key]);
            return label;
        });
        get('modules').replaceChildren(...checks);
        render();
    }

    async function loadCatalog() {
        const request = ++generation;
        chosen = undefined;
        missingSets = false;
        loading = true;
        updateCatalog();
        const missing = setsForModel[activeModel].filter(set => !files.has(set));
        const responses = await Promise.allSettled(missing.map(async set => {
            const response = await fetch('/api/files?lang=' + set, { signal: lifetime.signal });
            if (!response.ok) throw new Error(String(response.status));
            const paths: unknown = await response.json();
            if (!Array.isArray(paths) || !paths.every(path => typeof path === 'string')) throw new Error('Некорректный список файлов');
            files.set(set, paths);
        }));
        if (lifetime.signal.aborted || request !== generation) return;
        loading = false;
        missingSets = responses.some(response => response.status === 'rejected');
        updateCatalog();
    }

    function changeModel() {
        openError = '';
        activeModel = isDroneModelId(modelField.value) ? modelField.value : DEFAULT_DRONE_MODEL;
        language.replaceChildren(new Option('Все языки', 'all'), ...setsForModel[activeModel].map(set => new Option(languages[set], set)));
        modules.clear();
        topic.value = 'all';
        visibleCount = pageSize;
        void loadCatalog();
    }
    function close() {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        dialog.close();
        dialog.remove();
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    }
    for (const profile of Object.values(DRONE_MODELS)) modelField.add(new Option(profile.title, profile.id));
    modelField.value = initialModel;
    modelField.addEventListener('change', changeModel);
    const filter = () => { openError = ''; visibleCount = pageSize; render(); dialog.querySelector('.example-wizard__scroll')!.scrollTop = 0; };
    language.addEventListener('change', filter);
    topic.addEventListener('change', filter);
    search.addEventListener('input', filter);
    reset.addEventListener('click', () => {
        search.value = '';
        topic.value = language.value = 'all';
        modules.clear();
        get('modules').querySelectorAll('input').forEach(input => { input.checked = false; });
        filter();
        language.focus();
    });
    get('modules').addEventListener('change', event => {
        const input = event.target as HTMLInputElement;
        const key = input.dataset.module as ExampleModule;
        if (!key) return;
        if (input.checked) modules.add(key); else modules.delete(key);
        filter();
    });
    result.addEventListener('click', event => {
        const card = (event.target as Element).closest<HTMLElement>('[data-example-index]');
        if (card && !opening) {
            if (openError) { openError = ''; render(); }
            choose(matches[Number(card.dataset.exampleIndex)]);
        }
    });
    more.addEventListener('click', () => {
        const firstNew = visibleCount;
        visibleCount += pageSize;
        render();
        result.querySelector<HTMLElement>(`[data-example-index="${firstNew}"]`)?.focus();
    });
    retry.addEventListener('click', () => void loadCatalog());
    get('close').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    submit.addEventListener('click', async () => {
        if (!chosen || opening) return;
        openError = '';
        opening = true;
        dialog.querySelector<HTMLElement>('.example-wizard__body')!.inert = true;
        submit.disabled = true;
        status.textContent = chosen.set === 'python' || chosen.set === 'python-sdk2'
            ? 'Готовим Python и библиотеки примера…' : 'Открываем программу…';
        try {
            await openFile(chosen.path, chosen.set, activeModel, lifetime.signal);
            if (!lifetime.signal.aborted) close();
        } catch (error) {
            if (!lifetime.signal.aborted) {
                openError = error instanceof Error ? error.message : 'Не удалось открыть пример.';
                status.textContent = openError;
                status.scrollIntoView?.({ block: 'nearest' });
                dialog.querySelector<HTMLElement>('.example-wizard__body')!.inert = false;
                opening = false;
                submit.disabled = !chosen;
            }
        }
    });
    dialog.querySelector('details')!.open = window.innerWidth > 700;
    dialog.showModal();
    if (window.innerWidth > 700) search.focus({ preventScroll: true });
    else get('close').focus({ preventScroll: true });
    changeModel();
}
