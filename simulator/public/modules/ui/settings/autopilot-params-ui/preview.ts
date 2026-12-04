import { isProtectedParam } from '../../../hardware/drone-params.js';
import { inspectAutopilotProperties } from '../autopilot-params-model/state.js';
import { buildDefinition } from '../autopilot-params-model/template.js';

export type PreviewRow = {
    key: string;
    group: string;
    /** Значение сейчас; null - в текущем профиле такого параметра нет. */
    current: number | null;
    next: number;
    unit?: string;
    /** Первая фраза описания, чтобы было понятно, что это за параметр. */
    description: string;
    /** Калибровка, номер борта или счётчик: на дрон по умолчанию не пишется. */
    protectedParam: boolean;
};

export type PreviewSummary = {
    total: number;
    /** Значение отличается от текущего. */
    changed: number;
    /** Параметра нет в текущем профиле (профиль новее шаблона). */
    added: number;
    unchanged: number;
    /** Строки файла, которые не удалось разобрать. */
    skipped: number;
};

export type Preview = { rows: PreviewRow[]; summary: PreviewSummary; warnings: string[]; rawKeys: string[] };

const firstSentence = (text: string) => (text.split(/(?<=[.!?])\s/)[0] || text).trim();

/**
 * Сравнивает текст профиля .properties с тем, что открыто сейчас, ничего не применяя.
 * Нужно, чтобы посмотреть набор или файл ещё до записи на дрон (подключённый дрон для этого не нужен).
 */
export function buildPreview(text: string, currentValues: Record<string, number>): Preview {
    const { accepted, rawExtras, skipped, warnings } = inspectAutopilotProperties(text);
    const rows: PreviewRow[] = [];
    let unchanged = 0;
    for (const [key, next] of accepted) {
        const current = Object.prototype.hasOwnProperty.call(currentValues, key) ? currentValues[key] : null;
        if (current === next) { unchanged += 1; continue; }
        const definition = buildDefinition(key, next);
        rows.push({
            key,
            group: definition.group,
            current,
            next,
            unit: definition.validation.unit,
            description: firstSentence(definition.description),
            protectedParam: isProtectedParam(key)
        });
    }
    return {
        rows,
        warnings,
        rawKeys: Object.keys(rawExtras).filter(key => !Object.prototype.hasOwnProperty.call(currentValues, key) && !accepted.has(key)),
        summary: {
            total: accepted.size,
            changed: rows.filter((row) => row.current !== null).length,
            added: rows.filter((row) => row.current === null).length,
            unchanged,
            skipped
        }
    };
}
