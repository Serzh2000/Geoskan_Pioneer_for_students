import { readFileSync } from 'node:fs';
import { expect, jest, test } from '@jest/globals';
// @ts-expect-error jsdom is used by the project's DOM tests without @types/jsdom.
import { JSDOM } from 'jsdom';
import type { UICallbacks } from '../public/modules/ui/index.js';
import { initRailA11y } from '../public/modules/ui/panels/rail-a11y.js';
import { initSidebar } from '../public/modules/ui/panels/sidebar.js';
import { initWorkspaceView } from '../public/modules/ui/workspace-view.js';

const tabs = readFileSync(new URL('../public/fragments/layout/sidebar-tabs.html', import.meta.url), 'utf8');

test.each([800, 1280])('the visible panel owns the active tab during switches and animated closes at %i px', async (width) => {
    const dom = new JSDOM(`<!doctype html>
        <main class="container">
            <aside class="workspace-sidebar" data-mobile-workspace-panel="code">
                ${tabs}
                <div class="sidebar-panels">
                    <div id="editor-panel" class="sidebar-panel"></div>
                    <div id="manager-panel" class="sidebar-panel"></div>
                    <div id="drones-panel" class="sidebar-panel"></div>
                    <div id="telemetry-panel" class="sidebar-panel"></div>
                    <div id="account-panel" class="sidebar-panel">
                        <button type="button" onclick="closePanel()">×</button>
                    </div>
                    <div id="sidebar-resizer"></div>
                </div>
            </aside>
            <div data-mobile-workspace-panel="scene"></div>
        </main>
        <button id="rail-toggle-btn" type="button">Панели</button>
        <div class="viewport-run-controls"></div>`, { url: 'https://simulator.test/', runScripts: 'dangerously' });
    const window = dom.window as Window & typeof globalThis;
    const document = window.document;
    const globals = ['window', 'document', 'localStorage', 'Event', 'CustomEvent', 'MutationObserver', 'openPanel'] as const;
    const originals = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    jest.useFakeTimers();
    try {
        for (const key of globals) {
            Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === 'window' ? window : Reflect.get(window, key) });
        }
        window.matchMedia = () => ({ matches: width <= 980, addEventListener() {} }) as unknown as MediaQueryList;
        window.requestAnimationFrame = () => 0;
        window.cancelAnimationFrame = () => undefined;
        window.setTimeout = globalThis.setTimeout as typeof window.setTimeout;
        window.clearTimeout = globalThis.clearTimeout as typeof window.clearTimeout;
        window.localStorage.setItem('geoskan_sidebar_active_panel_v1', 'editor-panel');
        initSidebar({} as UICallbacks);
        initRailA11y();
        initWorkspaceView();

        const clickTab = (panelId: string) => {
            document.querySelector<HTMLButtonElement>(`.sidebar-tab-btn[onclick*="${panelId}"]`)!.click();
        };
        const closeAccount = () => document.querySelector<HTMLButtonElement>('#account-panel button')!.click();
        const expectPanel = async (panelId?: string) => {
            await Promise.resolve(); // Workspace and rail observers run after the class changes.
            const expected = panelId ? [`openPanel('${panelId}')`] : [];
            for (const selector of ['.sidebar-tab-btn.active', '.sidebar-tab-btn[aria-current="page"]']) {
                expect(Array.from(document.querySelectorAll(selector), node => node.getAttribute('onclick'))).toEqual(expected);
            }
            expect(document.querySelector<HTMLElement>('.container')!.dataset.activePanel).toBe(panelId);
            expect(document.querySelector<HTMLElement>('.viewport-run-controls')!.hidden).toBe(width <= 980 && panelId === 'account-panel');
        };

        await expectPanel('editor-panel');
        const panelColumn = document.querySelector<HTMLElement>('.sidebar-panels')!;
        for (const id of ['manager-panel', 'drones-panel', 'telemetry-panel']) {
            clickTab(id);
            await expectPanel(id);
            expect(panelColumn.style.width).toBe(width <= 980 ? '100%' : '384px');
        }
        window.localStorage.setItem('sidebar-width:manager-panel', '450px');
        clickTab('manager-panel');
        await expectPanel('manager-panel');
        expect(panelColumn.style.width).toBe(width <= 980 ? '100%' : '450px');
        clickTab('account-panel');
        await expectPanel('account-panel');
        closeAccount();
        await expectPanel('account-panel');
        clickTab('editor-panel');
        await expectPanel('editor-panel');
        jest.advanceTimersByTime(300);
        await expectPanel('editor-panel');

        clickTab('account-panel');
        document.querySelector<HTMLButtonElement>('#account-panel button')!.focus();
        closeAccount();
        await expectPanel('account-panel');
        jest.advanceTimersByTime(300);
        await expectPanel();
        const returnTarget = width <= 980 ? '.sidebar-tab-btn[onclick*="account-panel"]' : '#rail-toggle-btn';
        expect(document.activeElement).toBe(document.querySelector(returnTarget));
    } finally {
        jest.useRealTimers();
        dom.window.close();
        for (const [key, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    }
});
