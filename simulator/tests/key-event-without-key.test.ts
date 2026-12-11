import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { matchesTerminalShortcut } from '../public/modules/ui/panels/terminal-session.js';

/**
 * Автозаполнение логина в Chrome и Яндекс Браузере посылает keydown/keyup без свойства key.
 * Обращение event.key.toLowerCase() давало TypeError при каждом входе (в журнале — runtime.type).
 */
test('горячая клавиша без key не падает', () => {
    expect(matchesTerminalShortcut({ code: '', key: undefined as unknown as string }, 'C')).toBe(false);
});

test('в клиентском коде нет вызовов key.toLowerCase() и key.startsWith() без защиты от пустого key', () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (path.endsWith('.ts') && /\.key\.(toLowerCase|startsWith)\(/.test(readFileSync(path, 'utf8'))) bad.push(path);
        }
    };
    walk(join(process.cwd(), 'public'));
    expect(bad).toEqual([]);
});
