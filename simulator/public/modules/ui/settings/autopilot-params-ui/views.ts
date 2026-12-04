import type { ParamsView } from './types.js';

/** Куда ведёт «назад» (стрелка в шапке и Esc) на каждом экране; null - это главный экран. */
export const BACK_TARGET: Record<ParamsView, ParamsView | null> = { home: 'editor', pick: 'home', wizard: 'editor', preview: 'pick', editor: null, done: null };

export const BACK_LABEL: Record<ParamsView, string> = {
    home: '\u2190 К параметрам',
    pick: '\u2190 К выбору действий',
    wizard: '\u2190 К параметрам',
    preview: '\u2190 К выбору источника',
    editor: '\u2190 К выбору действий',
    done: '\u2190 К параметрам'
};
