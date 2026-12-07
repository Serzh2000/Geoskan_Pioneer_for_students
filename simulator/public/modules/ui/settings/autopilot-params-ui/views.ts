import type { PreviewSource } from './preview-markup.js';
import type { ParamsSection, ParamsView, PreviewAim } from './types.js';

/** Где находится пользователь: экран, шаг быстрой настройки и то, что просматривают перед применением. */
export type Navigation = {
    view: ParamsView;
    wizardStep: number;
    preview: PreviewSource | null;
    previewAim: PreviewAim;
};

/** Раздел шапки, к которому относится экран: настройка симулятора или работа с настоящим дроном. */
export function sectionOf(nav: Navigation): ParamsSection {
    if (nav.view === 'preview') return nav.previewAim === 'to-drone' ? 'drone' : 'sim';
    return nav.view === 'drone' || nav.view === 'pick' ? 'drone' : 'sim';
}

const BACK_TARGET: Record<Exclude<ParamsView, 'preview'>, ParamsView | null> = {
    sim: null, drone: null, wizard: 'sim', editor: 'sim', pick: 'drone', done: null
};

/** Куда ведёт «назад» (стрелка в шапке и Esc); null — идти некуда, это начало раздела, и Esc закроет окно. */
export function backTarget(nav: Navigation): ParamsView | null {
    if (nav.view !== 'preview') return BACK_TARGET[nav.view];
    if (!nav.preview) return 'sim';
    // Откуда пришли, туда и возвращаемся: в быструю настройку, к настоящему дрону или к выбору источника записи.
    if (nav.preview.kind === 'wizard') return 'wizard';
    if (nav.preview.kind === 'drone') return 'drone';
    return nav.previewAim === 'to-drone' ? 'pick' : 'sim';
}

const BACK_LABEL: Record<ParamsView, string> = {
    sim: '\u2190 К настройкам симулятора',
    drone: '\u2190 К настоящему дрону',
    wizard: '\u2190 К настройкам симулятора',
    editor: '\u2190 К настройкам симулятора',
    pick: '\u2190 К настоящему дрону',
    preview: '\u2190 К выбору',
    done: '\u2190 К настройкам симулятора'
};

export function backLabel(nav: Navigation): string {
    if (nav.view !== 'preview') return BACK_LABEL[nav.view];
    if (nav.preview?.kind === 'wizard') return '\u2190 К быстрой настройке';
    if (nav.preview?.kind === 'drone') return '\u2190 К настоящему дрону';
    return nav.previewAim === 'to-drone' ? '\u2190 К выбору профиля' : '\u2190 К настройкам симулятора';
}
