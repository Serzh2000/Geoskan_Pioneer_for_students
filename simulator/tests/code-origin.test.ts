import { codeOrigin, type Quest } from '../public/modules/learning/quests.js';

const quest = { lesson: { starterCode: 'pioneer.led_control(0, ___)\n', solutionCode: 'pioneer.led_control(0, 0, 255, 0)\n' } } as unknown as Quest;

test('сданный код: эталон, заготовка или свой; комментарии и пробелы не в счёт', () => {
    expect(codeOrigin('pioneer.led_control(0, 0, 255, 0)', quest, 'python')).toBe('ref');
    expect(codeOrigin('# мой опыт\npioneer.led_control(0,0,255,0)  # зелёный\n', quest, 'python')).toBe('ref');
    expect(codeOrigin('pioneer.led_control(0, ___)', quest, 'python')).toBe('starter');
    expect(codeOrigin('pioneer.led_control(0, 0, 0, 255)', quest, 'python')).toBe('own');
    expect(codeOrigin('', quest, 'python')).toBe('none');
    expect(codeOrigin('x = 1', { lesson: undefined } as unknown as Quest, 'python')).toBe('none');
    const lua = { lesson: { starterCode: '', solutionCode: 'ap.push(Ev.MCE_PREFLIGHT)' } } as unknown as Quest;
    expect(codeOrigin('-- подготовка\nap.push(Ev.MCE_PREFLIGHT)', lua, 'lua')).toBe('ref');
});
