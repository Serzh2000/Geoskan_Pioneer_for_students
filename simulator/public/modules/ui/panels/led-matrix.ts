/**
 * Модуль интерфейса LED-матрицы.
 * Инициализирует сетку светодиодов (LED) в панели телеметрии.
 * Создает HTML-элементы для каждого пикселя матрицы, чтобы их можно
 * было обновлять из Lua-скрипта.
 */
export function initLEDMatrixUI() {
    const grid = document.getElementById('led-matrix-grid');
    if (!grid) return;
    grid.innerHTML = '';
    for (let i = 0; i < 25; i++) {
        const pixel = document.createElement('div');
        pixel.className = 'led-pixel';
        pixel.id = `led-pixel-${i + 4}`; // offset by 4 for base LEDs
        pixel.title = `Светодиод матрицы ${i + 4}, погашен`;
        pixel.setAttribute('role','img');
        pixel.setAttribute('aria-label',pixel.title);
        grid.appendChild(pixel);
    }
}
