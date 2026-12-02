import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import type { DroneModelId, ExamplesSet } from '../public/modules/core/drone-models.js';
import { classicBlockLibrary } from '../public/modules/ui/controls/classic-block-library.js';
import { exampleTopics } from '../public/modules/ui/controls/example-topics.js';

const paths: Record<ExamplesSet, string[]> = {
    lua: ['06_missions/mission_kudrovo_gnss.lua', '02_sensors/example_get_tof.lua', 'misc/unknown_entry.lua'],
    python: ['02_pioneer_sdk/GET_dist_sensor_data.py'],
    'python-sdk2': ['01_flight.py', 'rknn_01_models.py', 'rknn_02_detect.py'],
    blocks: ['06_missions/local_flight.json'],
    'blocks-bricks': ['bricks/01_flight.xml']
};
const globals = ['document', 'window', 'HTMLElement', 'HTMLDialogElement', 'HTMLSelectElement', 'HTMLInputElement', 'Element', 'Event', 'MouseEvent', 'Option'];
let originals: Map<string, PropertyDescriptor | undefined>;
let closeDom: () => void;
let request: jest.SpiedFunction<typeof fetch>;
let openExampleWizard: typeof import('../public/modules/ui/controls/example-wizard.js').openExampleWizard;

beforeEach(async () => {
    const dom = new JSDOM('<button id="open-example-wizard" type="button">Мастер примеров</button>', { url: 'http://localhost/' });
    closeDom = () => dom.window.close();
    originals = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new dom.window.Event('close'));
    };
    request = jest.spyOn(globalThis, 'fetch').mockImplementation(async (resource) => {
        const url = new URL(String(resource), document.baseURI);
        const set = url.searchParams.get('lang') as ExamplesSet;
        if (url.pathname !== '/api/files' || !(set in paths)) throw new Error(`Unexpected request: ${url}`);
        return Response.json(paths[set]);
    });
    await jest.isolateModulesAsync(async () => {
        ({ openExampleWizard } = await import('../public/modules/ui/controls/example-wizard.js'));
    });
});

afterEach(() => {
    document.querySelector<HTMLDialogElement>('#example-wizard[open]')?.close();
    request.mockRestore();
    closeDom();
    for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
    }
});

function element<T extends HTMLElement = HTMLElement>(selector: string) {
    const node = document.querySelector<T>(selector);
    if (!node) throw new Error(`Missing element ${selector}`);
    return node;
}

const cards = () => [...document.querySelectorAll<HTMLButtonElement>('[data-example-index]')];
const findCard = (text: string) => {
    const card = cards().find(node => node.textContent?.includes(text));
    if (!card) throw new Error(`Missing example «${text}»`);
    return card;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
function select(id: string, value: string) {
    const control = element<HTMLSelectElement>(id);
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
}
function search(query: string) {
    const input = element<HTMLInputElement>('#example-query');
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
}
function moduleCheckbox(name: string) {
    return element<HTMLInputElement>(`[data-module="${name}"]`);
}
async function open(model: DroneModelId = 'pioneer-basic', set: ExamplesSet = 'lua') {
    const load = jest.fn(async (_path: string, _set: ExamplesSet, _model: DroneModelId, _signal?: AbortSignal) => {});
    await openExampleWizard(model, set, load);
    await settle();
    return load;
}

test('starts with the active model and all languages, showing tutorials in the current language first', async () => {
    const load = await open('pioneer-basic', 'lua');
    expect(element<HTMLDialogElement>('#example-wizard').open).toBe(true);
    expect(element<HTMLSelectElement>('#example-model').value).toBe('pioneer-basic');
    expect(element<HTMLSelectElement>('#example-language').value).toBe('all');
    expect(cards()[0].textContent).toMatch(/Набор высоты по барометру|Глобальная точка по ГНСС/);
    expect(cards()[1].textContent).toMatch(/Набор высоты по барометру|Глобальная точка по ГНСС/);
    const local = findCard('Маршрут по ГНСС на Кудрово');
    local.click();
    expect(local.getAttribute('aria-pressed')).toBe('true');
    expect(element('#example-requirements').textContent).toContain('BoardPioneer_modules_gnss = 1');
    expect(load).not.toHaveBeenCalled();
    element<HTMLButtonElement>('#example-open').click();
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0]?.slice(0, 3)).toEqual(['06_missions/mission_kudrovo_gnss.lua', 'lua', 'pioneer-basic']);
});

test('intersects language, model, modules and search; the empty result cannot be opened', async () => {
    await open();
    select('#example-language', 'lua');
    moduleCheckbox('gnss').click();
    expect(cards()).toHaveLength(2);
    search('GPS');
    expect(cards()).toHaveLength(2);
    search('кудрово');
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain('Маршрут по ГНСС на Кудрово');
    moduleCheckbox('laser').click();
    expect(cards()).toHaveLength(0);
    expect(element<HTMLButtonElement>('#example-open').disabled).toBe(true);
    expect(element('#example-count').textContent).toMatch(/0/);
    moduleCheckbox('laser').click();
    select('#example-model', 'pioneer-mini2');
    await settle();
    expect(cards().some(card => card.textContent?.includes('Маршрут по ГНСС на Кудрово'))).toBe(false);
    select('#example-language', 'python-sdk2');
    search('');
    moduleCheckbox('gnss').click();
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain('Подъём по ГНСС');
    cards()[0].click();
    expect(element('#example-requirements').textContent).toContain('ещё на 6 м после взлёта');
    expect(element('#example-requirements').textContent).not.toContain('BoardPioneer_modules_gnss');
});

test.each([
    ['pioneer-basic', 'python', 'GET_dist_sensor_data'],
    ['pioneer-mini2', 'python-sdk2', '@tutorial/gnss.py'],
    ['pioneer-basic', 'blocks', 'local_flight'],
    ['pioneer-mini2', 'blocks-bricks', '01_flight']
] as const)('opens a %s %s card only after confirmation', async (model, set, query) => {
    const load = await open(model, set);
    select('#example-language', set);
    search(query);
    expect(cards()).toHaveLength(1);
    cards()[0].click();
    expect(load).not.toHaveBeenCalled();
    element<HTMLButtonElement>('#example-open').click();
    await settle();
    expect(load.mock.calls[0]?.slice(1, 3)).toEqual([set, model]);
});

test('requiring both modules keeps only the entry with both tags', async () => {
    await open('pioneer-mini2', 'python-sdk2');
    moduleCheckbox('npu').click();
    expect(cards()).toHaveLength(2);
    moduleCheckbox('camera').click();
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain('Детекция объектов на борту');
});

test('topics intersect with the other filters and reset restores the whole library', async () => {
    await open();
    const topic = element<HTMLSelectElement>('#example-topic');
    expect([...topic.options].map(option => option.value)).toEqual(['all', ...exampleTopics]);
    const titles = () => cards().map(card => card.querySelector('.example-card__title')?.textContent);
    const allTitles = titles();
    select('#example-language', 'lua');
    moduleCheckbox('gnss').click();
    select('#example-topic', 'Навигация и высота');
    search('кудрово');
    expect(titles()).toEqual(['Маршрут по ГНСС на Кудрово']);
    expect(cards()[0].querySelector('.example-card__topic')?.textContent).toBe('Навигация и высота');
    expect([...topic.options].find(option => option.selected)?.textContent).toBe('Навигация и высота (1)');
    const reset = element<HTMLButtonElement>('#example-reset');
    expect(reset.hidden).toBe(false);
    reset.click();
    expect(topic.value).toBe('all');
    expect(element<HTMLSelectElement>('#example-language').value).toBe('all');
    expect(element<HTMLInputElement>('#example-query').value).toBe('');
    expect(moduleCheckbox('gnss').checked).toBe(false);
    expect(reset.hidden).toBe(true);
    expect(titles()).toEqual(allTitles);
    expect(document.activeElement).toBe(element('#example-language'));
});

test('search finds the same scoped card with words reordered and extra whitespace', async () => {
    await open();
    select('#example-language', 'lua');
    search('маршрут гнсс кудрово');
    expect(cards()).toHaveLength(1);
    const found = cards()[0].textContent;
    search('  КУДРОВО   гнсс   маршрут  ');
    expect(cards().map(card => card.textContent)).toEqual([found]);
});

test('more reveals the rest of the real Classic practice files and focuses the first added card', async () => {
    const practice = Object.keys(classicBlockLibrary);
    request.mockImplementation(async (resource) => {
        const set = new URL(String(resource), document.baseURI).searchParams.get('lang') as ExamplesSet;
        return Response.json(set === 'blocks' ? practice : []);
    });
    await open('pioneer-basic', 'blocks');
    select('#example-language', 'blocks');
    const firstPageCount = cards().length;
    const more = element<HTMLButtonElement>('#example-more');
    expect(firstPageCount).toBe(24);
    expect(more.hidden).toBe(false);
    expect(more.textContent).toBe('Показать ещё 6');
    more.focus();
    more.click();
    expect(cards()).toHaveLength(practice.length);
    expect(document.activeElement).toBe(cards()[firstPageCount]);
    expect(cards()[firstPageCount].textContent).toContain(classicBlockLibrary[practice[firstPageCount]].title);
    expect(more.hidden).toBe(true);
});

test('offline examples remain available when the server fails, and closing cancels file selection', async () => {
    request.mockImplementation(async () => new Response(null, { status: 503 }));
    const load = await open();
    expect(cards()).toHaveLength(4);
    expect(element('#example-status').textContent).toMatch(/библиотек[аи].*недоступн/i);
    findCard('Глобальная точка по ГНСС').click();
    element<HTMLButtonElement>('#example-close').click();
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(document.querySelector('#example-wizard')).toBeNull();
});

test('a failed file keeps the chosen card and allows retry; cancelling the load aborts it', async () => {
    const load = jest.fn(async (_path: string, _set: ExamplesSet, _model: DroneModelId, _signal?: AbortSignal) => {});
    load.mockRejectedValueOnce(new Error('Файл недоступен'));
    load.mockImplementationOnce(() => new Promise(() => {}));
    const trigger = element<HTMLButtonElement>('#open-example-wizard');
    trigger.focus();
    openExampleWizard('pioneer-basic', 'lua', load);
    await settle();
    findCard('Глобальная точка по ГНСС').click();
    element<HTMLButtonElement>('#example-open').click();
    await settle();
    expect(element('#example-status').textContent).toBe('Файл недоступен');
    expect(element<HTMLButtonElement>('#example-open').disabled).toBe(false);
    element<HTMLButtonElement>('#example-open').click();
    const signal = load.mock.calls[1]?.[3];
    expect(signal?.aborted).toBe(false);
    element<HTMLButtonElement>('#example-close').click();
    expect(signal?.aborted).toBe(true);
    expect(document.activeElement).toBe(trigger);
});

test('a late catalog response preserves an inline selection and its file-load error', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    request.mockImplementation(() => pending);
    openExampleWizard('pioneer-basic', 'lua', async () => { throw new Error('Редактор недоступен'); });
    findCard('Глобальная точка по ГНСС').click();
    element<HTMLButtonElement>('#example-open').click();
    await settle();
    expect(element('#example-status').textContent).toBe('Редактор недоступен');
    finish({ ok: true, json: async () => [] } as unknown as Response);
    await settle();
    expect(element('#example-status').textContent).toBe('Редактор недоступен');
    expect(findCard('Глобальная точка по ГНСС').getAttribute('aria-pressed')).toBe('true');
});
