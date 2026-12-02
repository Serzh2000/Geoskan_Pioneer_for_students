/** Оболочка окна «Параметры автопилота»: шапка (назад, заголовок, подсказка, закрыть) и пустое тело, в которое рисуются экраны. */
export function renderParamsShell() {
    return `
        <div class="modal-content autopilot-params-modal" role="dialog" aria-modal="true" aria-labelledby="autopilot-params-title">
            <div class="autopilot-params-modal__header">
                <div class="autopilot-params-modal__identity">
                    <svg class="autopilot-params-modal__symbol" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2"/><circle cx="13" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/></svg>
                    <div><h2 id="autopilot-params-title" class="autopilot-params-modal__title">Параметры автопилота</h2>
                    <div id="autopilot-params-subtitle" class="autopilot-params-modal__subtitle"></div></div>
                </div>
                <div class="autopilot-view-switch" role="group" aria-label="Раздел окна">
                    <button type="button" id="autopilot-tab-editor" aria-pressed="true">Параметры</button>
                    <button type="button" id="autopilot-tab-profile" aria-pressed="false">Профиль и обмен</button>
                </div>
                <button type="button" id="autopilot-params-close" class="autopilot-params-modal__close" aria-label="Закрыть"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
            </div>
            <button type="button" id="autopilot-params-back" class="autopilot-params-modal__back" hidden></button>
            <div id="autopilot-params-body" class="autopilot-params-modal__body"></div>
        </div>`;
}
