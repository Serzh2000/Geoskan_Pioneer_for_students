import { card, fileInput, flashBlock, progressBlock, type Common } from './card.js';
import { presetCards, profileName } from './sim-markup.js';

const HOW_WRITE_WORKS = [
    'Подключите плату Пионера к компьютеру по USB. Порт браузер спросит после нажатия — выберите плату автопилота.',
    'Симулятор прочитает параметры борта и покажет, что изменится. Калибровки и номер борта по умолчанию не записываются.',
    'После подтверждения текущие параметры борта сохранятся файлом на случай отката, затем пойдёт запись с проверкой чтением.'
];

/** Раздел «Настоящий дрон»: обмен настройками с бортом по USB. Профиль симулятора при этом не меняется. */
export function renderDroneHome(params: Common) {
    return `<div class="autopilot-home">
        <div class="autopilot-home__inner">
            ${flashBlock(params.flash)}
            <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>Настоящий дрон</h3>
            <p class="autopilot-home__lead">Обмен настройками с бортовым Пионером по USB. Профиль симулятора при этом не меняется.</p>
            <div class="autopilot-home__primary">
                ${card({ action: 'pick', size: 'big', icon: 'write', title: 'Записать профиль на дрон', text: 'Настройки из симулятора, готовый набор или файл. Перед записью покажем разницу и скачаем резервную копию параметров борта.', disabled: params.isDroneBusy })}
                ${card({ action: 'drone-read', size: 'big', icon: 'read', title: 'Прочитать настройки с дрона', text: 'Что сейчас на борту: посмотреть отличия, скачать файлом или сделать таким же профиль симулятора.', disabled: params.isDroneBusy })}
            </div>
            <details class="autopilot-home__note">
                <summary>Как проходит запись</summary>
                <ol>${HOW_WRITE_WORKS.map((item) => `<li>${item}</li>`).join('')}</ol>
            </details>
            ${progressBlock(params.isDroneBusy)}
        </div>
    </div>`;
}

/** Что записать на дрон: сначала выбирают источник, дрон для этого не нужен. */
export function renderDronePick(params: Common) {
    return `<div class="autopilot-home">
        <div class="autopilot-home__inner">
            ${flashBlock(params.flash)}
            <h3 class="autopilot-home__heading" tabindex="-1" data-view-heading>Что записать на дрон?</h3>
            <p class="autopilot-home__lead">Выберите, откуда взять настройки. Сначала покажем, что в них и что изменится относительно профиля симулятора.</p>
            <div class="autopilot-home__primary">
                ${card({ action: 'drone-write', size: 'big', icon: 'current', title: 'Профиль симулятора', text: `${profileName(params.state)}: ${params.summary.total} параметров, изменено ${params.changedCount}. Настройки, которые вы уже опробовали в симуляторе.`, disabled: params.isDroneBusy })}
            </div>
            <h4 class="autopilot-home__group">Готовые профили</h4>
            <div class="autopilot-home__grid">${presetCards(params.isDroneBusy)}</div>
            <h4 class="autopilot-home__group">Другое</h4>
            <div class="autopilot-home__grid">
                ${card({ action: 'trigger-import', icon: 'file', title: 'Файл с компьютера', text: 'Профиль .properties, например снятый с другого дрона.' })}
            </div>
            ${progressBlock(params.isDroneBusy)}
            ${fileInput(params.fileInputId)}
        </div>
    </div>`;
}
