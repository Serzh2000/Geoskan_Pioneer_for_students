/**
 * После выкладки у вкладки со старой версией пропадают чанки с прежними хешами. Страница не перезагружается сама:
 * в редакторе может быть несохранённый код. Ученику показывается полоса с кнопкой, а не сбой «Failed to fetch module».
 */
export function installStaleBuildNotice(): void {
    window.addEventListener('vite:preloadError', event => {
        event.preventDefault();
        if (document.getElementById('stale-build-notice')) return;
        const bar = document.createElement('div');
        bar.id = 'stale-build-notice';
        bar.setAttribute('role', 'alert');
        bar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:100000;display:flex;gap:12px;'
            + 'align-items:center;padding:10px 14px;border-radius:10px;background:#1f2937;color:#fff;font:14px/1.3 system-ui,sans-serif;'
            + 'box-shadow:0 6px 24px rgba(0,0,0,.35);max-width:min(92vw,520px)';
        const text = document.createElement('span');
        text.textContent = 'Симулятор обновился, и эту часть страницы больше не загрузить. Сохраните код и обновите страницу.';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Обновить';
        button.style.cssText = 'flex:none;padding:6px 12px;border:0;border-radius:6px;background:#3b82f6;color:#fff;font:inherit;cursor:pointer';
        button.addEventListener('click', () => window.location.reload());
        bar.append(text, button);
        document.body.append(bar);
    });
}
