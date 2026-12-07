import { expect, test } from '@jest/globals';
import { setupSyntaxHighlighting } from '../public/modules/editor/monaco/syntax.js';
import { tokenize } from './helpers/monarch-tokens.js';

type Grammar = Record<string, unknown>;

/** Грамматики, которые страница отдаёт Monaco. Регистрация подменяется, темы для токенов не нужны. */
function grammars(): Record<string, Grammar> {
    const languages: Record<string, Grammar> = {};
    setupSyntaxHighlighting({
        languages: {
            getLanguages: () => [],
            register() {},
            setMonarchTokensProvider(id: string, definition: Grammar) { languages[id] = definition; },
            setLanguageConfiguration() {}
        },
        editor: { defineTheme() {} }
    });
    return languages;
}

const grammarsOnce = grammars();
const python = grammarsOnce.python;
const lua = grammarsOnce.lua;

/** Только подсвеченное: слово или знак и его тип. Символы без подсветки пропущены. */
const highlighted = (language: Grammar, line: string): string[] => tokenize(language, line)
    .filter((token) => token.type !== 'source').map((token) => `${token.text}=${token.type}`);

/** Слова, которые заканчиваются ключевым словом другого рода: раньше их хвост подсвечивался как это слово. */
const TAILS = ['color', 'sensor', 'error', 'pin', 'min', 'this', 'has', 'was', 'cannot', 'band', 'restart', 'nonstop', 'alarm', 'undo', 'redo', 'strengthen'];

/** Подсвеченное слово всегда целое: по обе стороны от него нет букв, цифр или знака подчёркивания. */
function expectWholeWords(language: Grammar, line: string): void {
    let offset = 0;
    for (const { text, type } of tokenize(language, line)) {
        if (type !== 'source' && /^[a-zA-Z_]\w*$/.test(text)) {
            const around = [line[offset - 1] ?? '', line[offset + text.length] ?? ''];
            expect(around.some((char) => /\w/.test(char))).toBe(false);
        }
        offset += text.length;
    }
}

const PYTHON_LINES = [
    'color = 1', 'sensor.error = min(pin)', 'this = has(was)', 'cannot band land', 'if color is not None and x in s:',
    'alarm = restart(nonstop)', 'print(format(err))', 'for i in range(len(data)):', 'def monitor(): return floor(aboard)',
    'p.led_control(r=0xFF, g=1, b=0)', "s = '# not a comment'", 'x = "color or not"', 'f"""цвет {color}"""',
    'class Drone: pass', 'from pioneer_sdk import Pioneer', 'x = 0xFF + 1_000.5 + 1e3 + .5 + 10', 'land = arm and stop'
];
const LUA_LINES = [
    'local color = Ledbar.new("color or sensor")', 'if a or b then monitor = 1 end', 'ap:goToLocalPoint(color, 1, updateYaw)',
    '-- color or not', 'x = Ev.THROTTLE and myEv.X', 'move(color)', 'while not landed do sleep(0.1) end',
    'Timer.callLater(1, function() send(color) end)'
];

test('слово, которое заканчивается ключевым словом, остаётся одним словом и в Python, и в Lua', () => {
    for (const language of [python, lua]) {
        for (const word of TAILS) expect(tokenize(language, word)).toEqual([{ text: word, type: 'identifier' }]);
    }
});

test('подсвеченное слово всегда целое: ни одно ключевое слово не является хвостом другого слова', () => {
    for (const line of PYTHON_LINES) expectWholeWords(python, line);
    for (const line of LUA_LINES) expectWholeWords(lua, line);
});

test('Python: ключевые слова, классы и вызовы подсвечиваются там, где стоят', () => {
    expect(highlighted(python, 'for color in colors:')).toEqual(['for=keyword', 'color=identifier', 'in=keyword', 'colors=identifier']);
    expect(highlighted(python, 'if color is not None and x in s:')).toEqual([
        'if=keyword', 'color=identifier', 'is=keyword', 'not=keyword', 'None=keyword', 'and=keyword', 'x=identifier', 'in=keyword', 's=identifier'
    ]);
    // Скобка после имени — вызов функции, даже своей; ключевые слова перед скобкой остаются ключевыми словами.
    expect(highlighted(python, 'drone = Pioneer()')).toEqual(['drone=identifier', 'Pioneer(=keyword.class']);
    expect(highlighted(python, 'print(min(pin), abs(error))')).toEqual([
        'print(=function.call', 'min(=function.call', 'pin=identifier', 'abs(=function.call', 'error=identifier'
    ]);
    expect(highlighted(python, 'land = arm and stop')).toEqual(['land=function.call', 'arm=function.call', 'and=keyword', 'stop=function.call']);
});

test('Python: строки, комментарии и числа не читаются как код', () => {
    expect(highlighted(python, "s = '# not a comment'")).toEqual(['s=identifier', "'# not a comment'=string"]);
    expect(highlighted(python, 'x = "color')).toEqual(['x=identifier', '"color=string.invalid']);
    expect(tokenize(python, 'f"""цвет {color}"""').map((token) => token.type)).toEqual(['string', 'string', 'string']);
    expect(highlighted(python, 'x = 0xFF + 1_000.5 + 1e3 + .5 + 10')).toEqual([
        'x=identifier', '0xFF=number.hex', '1_000.5=number.float', '1e3=number.float', '.5=number.float', '10=number'
    ]);
});

test('Lua: модули, методы и ключевые слова подсвечиваются по целому слову', () => {
    expect(highlighted(lua, 'local color = Ledbar.new("color or sensor")')).toEqual([
        'local=keyword', 'color=identifier', 'Ledbar=keyword.class', 'new(=function.call', '"color or sensor"=string'
    ]);
    expect(highlighted(lua, 'if a or b then monitor = 1 end')).toEqual([
        'if=keyword', 'a=identifier', 'or=keyword', 'b=identifier', 'then=keyword', 'monitor=identifier', '1=number', 'end=keyword'
    ]);
    expect(highlighted(lua, 'ap:goToLocalPoint(color, 1, updateYaw)')).toEqual([
        'ap=keyword.class', 'goToLocalPoint(=function.call', 'color=identifier', '1=number', 'updateYaw=function.call'
    ]);
    expect(highlighted(lua, 'x = Ev.THROTTLE and myEv.X')).toEqual(['x=identifier', 'Ev.THROTTLE=constant', 'and=keyword', 'myEv=identifier', 'X=identifier']);
    expect(highlighted(lua, '-- color or not')).toEqual(['-- color or not=comment']);
});
