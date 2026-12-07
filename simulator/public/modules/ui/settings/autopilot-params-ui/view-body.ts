import { flashBlock } from './card.js';
import { renderDroneHome, renderDronePick } from './drone-markup.js';
import { renderAutopilotParamsBody } from './markup.js';
import { buildPreview } from './preview.js';
import { renderAutopilotParamsPreview, type PreviewSource } from './preview-markup.js';
import type { WizardSelection } from './station2-presets.js';
import { renderSimHome } from './sim-markup.js';
import type { FlashMessage, ParamsView, PreviewAim } from './types.js';
import { renderWizardStep } from './wizard-markup.js';

type Common = Parameters<typeof renderSimHome>[0];
type Editor = Parameters<typeof renderAutopilotParamsBody>[0];

/** Профиль симулятора обновлён: что произошло и что с ним можно сделать дальше. */
function renderDone(flash: FlashMessage | null) {
    return `<div class="autopilot-home"><div class="autopilot-home__inner">
        <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>Профиль симулятора обновлён</h3>
        ${flashBlock(flash)}
        <p class="autopilot-home__lead">Перезапустите программу в симуляторе, чтобы изменения вступили в силу. Уже идущий полёт продолжается с прежними настройками.</p>
        <div class="autopilot-home__actions">
            <button type="button" class="autopilot-action-btn" data-action="go-sim">К настройкам симулятора</button>
            <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="open-editor">Изменить отдельные параметры</button>
            <button type="button" class="autopilot-action-btn autopilot-action-btn--ghost" data-action="drone-write">Записать этот профиль на дрон</button>
        </div>
    </div></div>`;
}

/** Разметка того экрана окна, который открыт сейчас. */
export function renderViewBody(ctx: {
    view: ParamsView;
    wizardStep: number;
    common: Common;
    editor: Editor;
    previewSource: PreviewSource | null;
    previewAim: PreviewAim;
    wizardSelection: WizardSelection;
    flash: FlashMessage | null;
}): string {
    const { view, common } = ctx;
    if (view === 'sim') return renderSimHome(common);
    if (view === 'drone') return renderDroneHome(common);
    if (view === 'pick') return renderDronePick(common);
    if (view === 'wizard') return renderWizardStep({ step: ctx.wizardStep, selection: ctx.wizardSelection, flashMessage: ctx.flash });
    if (view === 'done') return renderDone(ctx.flash);
    if (view === 'preview' && ctx.previewSource) {
        return renderAutopilotParamsPreview({
            source: ctx.previewSource,
            preview: buildPreview(ctx.previewSource.text, common.state.values),
            mode: ctx.previewAim,
            flashMessage: ctx.flash,
            isDroneBusy: common.isDroneBusy
        });
    }
    return renderAutopilotParamsBody(ctx.editor);
}
