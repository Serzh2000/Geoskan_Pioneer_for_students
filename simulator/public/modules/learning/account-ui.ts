/**
 * Панель «Аккаунт» в левой рельсе: вход и регистрация формой прямо в панели, профиль со сменой пароля и выходом,
 * вход в кабинет учителя. Когда вход истёк (два часа без действий), панель открывается сама и просит войти снова.
 */
import { consentCheckboxes, visitNotice } from './consent-gate.js';
import { changePassword, deleteMyAccount, exitStudentView, fetchCaptcha, getUser, isLocalDemo, isSessionExpired, isStaffUser, login, logout, onProfileChange, onSessionExpired, onUserChange, register, registerTeacher, type AccountUser, type InviteInfo } from './account.js';

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type View = 'login' | 'register' | 'password' | 'delete';

let host: HTMLElement;
let railButton: HTMLElement | null = null;
let openTeacher: () => void = () => undefined;
let openCabinet: () => void = () => undefined;
let learnAsGuest: () => void = () => undefined;
let afterLogin: ((user: AccountUser) => void) | undefined;
const demoAccounts = {
    student: { login: 'demo.student02', label: 'Войти как ученик', cabinet: 'кабинет ученика' },
    teacher: { login: 'demo.teacher', label: 'Войти как учитель', cabinet: 'кабинет учителя' },
    admin: { login: 'demo.admin', label: 'Войти как администратор', cabinet: 'кабинет администратора' }
};
type DemoRole = keyof typeof demoAccounts;
const demoRoles = ['student', 'teacher', 'admin'] as const;

function demoRoleFromUrl(url: URL): DemoRole | undefined {
    const requested = url.searchParams.get('demo');
    return demoRoles.find((role) => role === requested) ??
        demoRoles.find((role) => url.pathname === `/demo=${role}`);
}
let demoPending = false;
let demoError = '';
let cancelDemoConsent: (() => void) | undefined;

function accountSection(title: string, body: string): string {
    return `<section class="pk-section pk-section--framed">
        <div class="pk-section__head"><h3 class="pk-section__title">${esc(title)}</h3></div>
        ${body}
    </section>`;
}

function demoActions(user: AccountUser | null): string {
    if (!isLocalDemo()) return '';
    return accountSection('Локальное демо', `<div class="account-actions">
        ${demoRoles.map((role) => {
            const { login, label, cabinet } = demoAccounts[role];
            const current = user?.login === login && user.role === role && !user.viewAs && !isSessionExpired();
            return `<button type="button" class="btn-secondary" data-demo-role="${role}"${demoPending ? ' disabled' : ''}>${current ? `Открыть ${cabinet}` : label}</button>`;
        }).join('')}
        </div>
        ${demoPending ? '<p class="auth-note" role="status">Открываем демо…</p>' : ''}
        ${demoError ? `<div class="auth-error" role="alert">${esc(demoError)}</div>` : ''}`);
}

async function enterDemo(role: DemoRole): Promise<void> {
    if (!isLocalDemo() || demoPending) return;
    cancelDemoConsent?.();
    demoPending = true;
    demoError = '';
    afterLogin = undefined;
    render();
    try {
        const loginName = demoAccounts[role].login;
        const current = getUser();
        if (current?.login !== loginName || current.role !== role || current.viewAs || isSessionExpired()) {
            const next = await login(loginName, 'Pioneer-demo-2026');
            if (next.role !== role) throw new Error('Сервер вернул другую роль.');
        }
        const url = new URL(window.location.href);
        if (demoRoleFromUrl(url)) {
            if (demoRoles.some((role) => url.pathname === `/demo=${role}`)) url.pathname = '/';
            url.searchParams.delete('demo');
            window.history.replaceState(window.history.state, '', url);
        }
        const open = role === 'student' ? openCabinet : openTeacher;
        if (getUser()?.needsConsent) {
            const cancel = () => {
                stopWatchingAccount();
                stopWatchingProfile();
                cancelDemoConsent = undefined;
            };
            const stopWatchingAccount = onUserChange(cancel);
            const stopWatchingProfile = onProfileChange(user => {
                if (!user || user.needsConsent) return;
                cancel();
                open();
            });
            cancelDemoConsent = cancel;
        } else open();
    } catch (failure) {
        demoError = `Не удалось открыть демо. ${(failure as Error).message}`;
        showPanel();
    } finally {
        demoPending = false;
        render();
    }
}

export async function initLocalDemoUi(): Promise<boolean> {
    if (!isLocalDemo()) return false;
    const requested = demoRoleFromUrl(new URL(window.location.href));
    if (requested) {
        await enterDemo(requested);
        return true;
    }
    render();
    return false;
}

/** Одна понятная строка о том, что хранится: показывается при входе, регистрации и в профиле. */
const PRIVACY = 'У гостя сохраняются действия, время работы, IP подключения и код запущенных программ до 7 суток. После входа код и результаты проверок сохраняются в аккаунте и доступны вашему учителю. <a href="/privacy/" target="_blank" rel="noopener">Политика конфиденциальности</a>';
let view: View = 'login';
let lastLogin = '';
/** Сообщение, которое показывается один раз над формой (например, «Аккаунт удалён»). */
let flash: string | null = null;
/** Кто регистрируется: ученик или учитель (у учителя своя форма: организация и вопрос против ботов). */
let registerAs: 'student' | 'teacher' = 'student';
/** Ссылка-приглашение, с которой открыли сайт: регистрация пойдёт в её организацию. */
let invite: { token: string; info: InviteInfo } | null = null;
/** Вопрос «не бот» для регистрации учителя без ссылки. */
let captcha: { token: string; question: string } | null = null;
let captchaLoading = false;
/** Вопрос уже пытались загрузить: без этого при недоступном сервере форма просила бы его бесконечно. */
let captchaTried = false;

/** Запоминает ссылку-приглашение (страница по ссылке сообщает о ней) и открывает нужную форму регистрации. */
export function setInviteContext(next: { token: string; info: InviteInfo } | null): void {
    invite = next;
    if (next) registerAs = next.info.kind === 'teacher' ? 'teacher' : 'student';
    render();
}

/** inPlace: после ошибки меняем только вопрос, чтобы не стереть то, что человек уже ввёл в форму. */
function loadCaptcha(inPlace = false): void {
    if (captchaLoading) return;
    captchaLoading = true;
    captchaTried = true;
    fetchCaptcha().then((next) => { captcha = next; }).catch(() => { captcha = null; }).finally(() => {
        captchaLoading = false;
        if (!inPlace) { render(); return; }
        const label = host.querySelector<HTMLElement>('[data-captcha-label]');
        if (label && captcha) label.textContent = `Проверка: ${captcha.question}`;
        const input = host.querySelector<HTMLInputElement>('input[name="captchaAnswer"]');
        if (input) input.value = '';
    });
}

function field(name: string, label: string, type = 'text', autocomplete = 'off', hint = '', value = ''): string {
    return `<label class="pk-field account-field"><span class="pk-field__label">${label}</span>
        <input class="auth-input" name="${name}" type="${type}" autocomplete="${autocomplete}" value="${esc(value)}" required spellcheck="false">
        ${hint ? `<small class="pk-field__hint">${hint}</small>` : ''}</label>`;
}

const FORMS: Record<View, () => string> = {
    login: () => field('login', 'Логин', 'text', 'username', '', lastLogin) + field('password', 'Пароль', 'password', 'current-password') + visitNotice,
    register: () => registerAsSwitch() + inviteBanner() + nameField()
        + field('login', 'Логин', 'text', 'username', 'Латинские буквы, цифры, точка, дефис, подчёркивание; от 3 символов')
        + field('loginRepeat', 'Логин ещё раз')
        + field('password', 'Пароль', 'password', 'new-password', 'Не короче 6 символов')
        + field('passwordRepeat', 'Пароль ещё раз', 'password', 'new-password')
        + teacherFields()
        + `<div class="auth-consents">${consentCheckboxes(registerAs === 'teacher')}</div>`
        + (registerAs === 'student' ? '<p class="auth-note">Если вам меньше 14 лет, регистрируйтесь вместе с родителем или учителем.</p>' : ''),
    password: () => field('current', 'Текущий пароль', 'password', 'current-password')
        + field('password', 'Новый пароль', 'password', 'new-password', 'Не короче 6 символов')
        + field('passwordRepeat', 'Новый пароль ещё раз', 'password', 'new-password'),
    // Удаление нельзя нажать случайно: логин набирается руками, нужен пароль и отметка, что последствия понятны.
    delete: () => field('confirm', `Чтобы подтвердить, введите свой логин: ${getUser()?.login ?? ''}`, 'text', 'off', 'Копировать и вставлять нельзя: наберите логин сами')
        + field('password', 'Ваш пароль', 'password', 'current-password')
        + '<label class="auth-check"><input type="checkbox" name="understand"> <span>Я понимаю, что удалённый аккаунт, прогресс и история проверок не восстанавливаются</span></label>'
};
const SUBMIT: Record<View, string> = { login: 'Войти', register: 'Создать аккаунт', password: 'Сменить пароль', delete: 'Удалить аккаунт навсегда' };
const PROFILE_BACK = `<button type="button" class="account-back" data-account-view="back">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7-7l-7 7 7 7"/></svg>
    К профилю
</button>`;

/** Имя или ник: настоящие фамилию и имя сервис не просит, это поле видит только учитель организации. */
function nameField(): string {
    return registerAs === 'teacher'
        ? field('fullName', 'Имя', 'text', 'name', 'Так вас будут видеть коллеги и ученики')
        : field('fullName', 'Имя или ник', 'text', 'nickname', 'Так вас будет видеть ваш учитель. Настоящие фамилию и имя вводить не нужно.');
}

/** «Я ученик / Я учитель». Со ссылкой-приглашением роль задана ссылкой, переключателя нет. */
function registerAsSwitch(): string {
    if (invite) return '';
    return `<div class="pk-seg" role="group" aria-label="Кто вы">
        <button type="button" class="pk-seg__btn${registerAs === 'student' ? ' is-active' : ''}" aria-pressed="${registerAs === 'student'}" data-register-as="student">Я ученик</button>
        <button type="button" class="pk-seg__btn${registerAs === 'teacher' ? ' is-active' : ''}" aria-pressed="${registerAs === 'teacher'}" data-register-as="teacher">Я учитель</button>
    </div>`;
}

function inviteBanner(): string {
    if (!invite) return registerAs === 'teacher'
        ? '<p class="auth-note">Вы создадите свою организацию (школу, кружок) и получите ссылки, чтобы пригласить в неё учеников и коллег. Видеть ваших учеников будут только вы и ваша команда.</p>'
        : '';
    const who = invite.info.kind === 'teacher' ? 'как учитель' : 'как ученик';
    return `<div class="account-banner account-banner--info" role="status"><strong>Приглашение в «${esc(invite.info.orgName)}»</strong>Вы регистрируетесь ${who} в этой организации.</div>`;
}

/** Только для учителя без ссылки: название организации, вопрос против ботов и скрытая ловушка. */
function teacherFields(): string {
    if (registerAs !== 'teacher' || invite) return '';
    const question = captcha
        ? `<label class="pk-field account-field"><span class="pk-field__label" data-captcha-label>Проверка: ${esc(captcha.question)}</span><input class="auth-input" name="captchaAnswer" inputmode="numeric" autocomplete="off" required></label>`
        : `<p class="auth-note">${captchaTried && !captchaLoading ? 'Не удалось загрузить вопрос. Проверьте связь и обновите страницу.' : 'Загружаем вопрос…'}</p>`;
    return field('orgName', 'Название организации', 'text', 'organization', 'Школа, кружок или клуб: так вас увидят ученики и коллеги')
        + question
        + '<input class="auth-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">';
}

function initials(user: AccountUser): string {
    const [first] = user.fullName.trim().split(/\s+/);
    return (first?.[0] ?? user.login[0] ?? '?').toUpperCase();
}

function renderForm(user: AccountUser | null): string {
    const tabs = user ? '' : `<div class="pk-seg" role="group" aria-label="Действие с аккаунтом">
            <button type="button" class="pk-seg__btn${view === 'login' ? ' is-active' : ''}" aria-pressed="${view === 'login'}" data-account-view="login">Вход</button>
            <button type="button" class="pk-seg__btn${view === 'register' ? ' is-active' : ''}" aria-pressed="${view === 'register'}" data-account-view="register">Регистрация</button>
        </div>`;
    return `${tabs}
        <form class="account-form" novalidate>
            ${FORMS[view]()}
            <div class="auth-error" role="alert" hidden></div>
            <button type="submit" class="btn-primary account-submit">${SUBMIT[view]}</button>
            ${view === 'register' ? '<p class="auth-note">Подтверждения почтой нет: запомните логин и пароль. Если забудете, учитель задаст новый в своём кабинете.</p>' : ''}
            ${view === 'login' || view === 'register' ? `<p class="auth-privacy">${PRIVACY}</p>` : ''}
        </form>`;
}

function render(): void {
    const expired = isSessionExpired();
    const user = expired ? null : getUser();   // истёкший вход для экрана — выход: показываем форму, а не профиль
    if (railButton) {
        railButton.classList.toggle('has-alert', expired);
        railButton.dataset.tooltip = user ? `Аккаунт: ${user.fullName}` : 'Аккаунт';
    }
    let body: string;
    if (!user) {
        body = accountSection('Войдите, чтобы продолжить на другом компьютере', `
            <p class="pk-section__hint">Учитель увидит пройденные миссии, а вы продолжите с любого компьютера. Без входа обучение работает, прогресс остаётся в этом браузере.</p>
            ${renderForm(null)}
            ${expired ? '' : '<div class="account-secondary-actions"><button type="button" class="btn-secondary" data-account="guest">Учиться без входа</button></div>'}`);
    } else if (view === 'password') {
        body = accountSection('Смена пароля', `${PROFILE_BACK}${renderForm(user)}`);
    } else if (view === 'delete' && user.role === 'student') {
        body = accountSection('Удаление аккаунта', `${PROFILE_BACK}
            <p class="pk-section__hint">Будут удалены навсегда: аккаунт «${esc(user.login)}», все пройденные миссии и достижения, история проверок с вашим кодом. Учитель перестанет вас видеть.</p>
            <p class="pk-section__hint">Отменить это нельзя. Если вы просто хотите уйти с этого компьютера, нажмите «Выйти» в профиле.</p>
            ${renderForm(user)}`);
    } else {
        const teacher = isStaffUser(user);
        body = accountSection('Профиль', `<div class="account-profile">
                <span class="account-avatar" aria-hidden="true">${esc(initials(user))}</span>
                <span class="account-profile__who"><strong>${esc(user.fullName)}</strong><small>Логин ${esc(user.login)}${user.org ? ` · ${esc(user.org.name)}` : ''}</small></span>
                <span class="pk-chip pk-chip--plain account-role">${user.role === 'admin' ? 'Администратор' : teacher ? 'Учитель' : 'Ученик'}</span>
            </div>
            ${user.mustChangePassword ? '<div class="account-banner" role="status"><strong>Временный пароль</strong>Учитель выдал вам пароль. Смените его на свой, кнопка ниже.</div>' : ''}
            <div class="account-actions">
                ${teacher ? `<button type="button" class="btn-primary" data-account="teacher">${user.role === 'admin' ? 'Кабинет администратора' : 'Кабинет учителя'}</button>
                    <button type="button" class="btn-secondary" data-account="cabinet">Моё обучение</button>` : '<button type="button" class="btn-primary" data-account="cabinet">Мой кабинет</button>'}
                <div class="pk-btn-row">
                    <button type="button" class="btn-secondary" data-account="password">Сменить пароль</button>
                    <button type="button" class="btn-secondary" data-account="logout">Выйти</button>
                </div>
            </div>
            ${teacher ? '' : '<button type="button" class="account-delete-link" data-account="delete">Удалить мой аккаунт</button>'}
            <p class="auth-note">${teacher ? 'В кабинете вы ведёте классы, видите, кто застрял, и вручную засчитываете миссии. Миссии можно проходить и самому: «Моё обучение» хранит ваш прогресс и историю проверок в этом аккаунте. ' : 'В кабинете виден весь прогресс, история проверок и достижения. '}Вход действует два часа после последнего действия, потом нужно войти снова.</p>
            ${teacher ? '' : `<p class="auth-privacy">${PRIVACY}</p>`}`);
    }
    if (demoPending) body = `<div inert>${body}</div>`;
    const notice = flash ? `<div class="account-banner account-banner--info" role="status"><strong>${esc(flash)}</strong></div>` : '';
    flash = null;
    const banner = notice + (expired
        ? `<div class="account-banner" role="status"><strong>Вход закончился</strong>Вы не пользовались симулятором больше двух часов. Войдите снова: всё, что вы прошли, уже сохранено и дойдёт до учителя.</div>`
        : '');
    host.innerHTML = `<div class="account">${banner}${view === 'login' ? demoActions(user) : ''}${body}</div>`;
    wire();
}

function wire(): void {
    host.querySelectorAll<HTMLButtonElement>('[data-demo-role]').forEach((button) => button.addEventListener('click', () => {
        const role = demoRoles.find((candidate) => candidate === button.dataset.demoRole);
        if (role) void enterDemo(role);
    }));
    host.querySelectorAll<HTMLElement>('[data-account-view]').forEach((button) => button.addEventListener('click', () => {
        const next = button.dataset.accountView;
        view = next === 'back' ? 'login' : (next as View);
        render();
    }));
    host.querySelectorAll<HTMLElement>('[data-account]').forEach((button) => button.addEventListener('click', () => {
        const action = button.dataset.account;
        if (action === 'password') { view = 'password'; render(); }
        else if (action === 'delete') { view = 'delete'; render(); }
        else if (action === 'teacher') openTeacher();
        else if (action === 'cabinet') openCabinet();
        else if (action === 'guest') { afterLogin = undefined; learnAsGuest(); }
        else if (action === 'logout') void logout();
    }));
    host.querySelectorAll<HTMLElement>('[data-register-as]').forEach((button) => button.addEventListener('click', () => {
        registerAs = button.dataset.registerAs === 'teacher' ? 'teacher' : 'student';
        captchaTried = false;
        render();
    }));
    const form = host.querySelector<HTMLFormElement>('.account-form');
    if (!form) return;
    // Учителю без ссылки нужен вопрос против ботов; грузим его, когда форма открыта.
    if (view === 'register' && registerAs === 'teacher' && !invite && !captcha && !captchaTried) loadCaptcha();
    // Повторные поля вводятся руками: так ошибка в логине или пароле не копируется в проверку.
    form.querySelectorAll<HTMLInputElement>('input[name$="Repeat"], input[name="confirm"]').forEach((input) => input.addEventListener('paste', (event) => event.preventDefault()));
    // Кнопка удаления неактивна, пока не набран логин, не введён пароль и не поставлена отметка.
    const submitButton = form.querySelector<HTMLButtonElement>('button[type=submit]');
    const syncDelete = () => {
        if (view !== 'delete' || !submitButton) return;
        const get = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`);
        submitButton.disabled = !(get('confirm')?.value.trim() === getUser()?.login && (get('password')?.value.length ?? 0) > 0 && get('understand')?.checked);
    };
    // Регистрация: кнопка неактивна, пока не поставлены обязательные отметки согласия (сервер проверяет их тоже).
    if (view === 'register' && submitButton) {
        const syncRegister = () => {
            const on = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.checked === true;
            submitButton.disabled = !(on('consentPd') && on('acceptTerms') && (registerAs !== 'teacher' || on('confirmConsents')));
        };
        form.addEventListener('change', syncRegister);
        syncRegister();
    }
    if (view === 'delete') {
        submitButton?.classList.add('account-submit--danger');
        form.addEventListener('input', syncDelete);
        form.addEventListener('change', syncDelete);
        syncDelete();
    }
    const error = form.querySelector('.auth-error') as HTMLElement;
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
        const submit = form.querySelector('button[type=submit]') as HTMLButtonElement;
        error.hidden = true;
        submit.disabled = true;
        try {
            if (view === 'login') {
                lastLogin = values.login;
                const user = await login(values.login, values.password);
                const resume = afterLogin;
                afterLogin = undefined;
                resume?.(user);
            }
            else if (view === 'register') {
                const base = {
                    fullName: values.fullName, login: values.login, loginRepeat: values.loginRepeat,
                    password: values.password, passwordRepeat: values.passwordRepeat, ...(invite ? { invite: invite.token } : {}),
                    consentPd: values.consentPd === 'on', acceptTerms: values.acceptTerms === 'on', confirmConsents: values.confirmConsents === 'on'
                };
                if (registerAs === 'teacher') {
                    await registerTeacher({ ...base, orgName: values.orgName, captchaToken: captcha?.token, captchaAnswer: values.captchaAnswer, website: values.website });
                } else {
                    await register(base);
                }
                invite = null;
                captcha = null;
            }
            else if (view === 'delete') {
                await deleteMyAccount(values.confirm, values.password);
                flash = 'Аккаунт удалён. Ваши данные стёрты.';
                view = 'login';
                render();
            }
            else { await changePassword(values.current, values.password, values.passwordRepeat); view = 'login'; render(); }
        } catch (failure) {
            error.textContent = (failure as Error).message;
            error.hidden = false;
            // Токен вопроса одноразовый: после любой ошибки нужен новый.
            if (view === 'register' && registerAs === 'teacher' && !invite) { captcha = null; loadCaptcha(true); }
        } finally {
            submit.disabled = view === 'register' ? !(['consentPd', 'acceptTerms'].every((name) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.checked) && (registerAs !== 'teacher' || form.querySelector<HTMLInputElement>('[name="confirmConsents"]')?.checked === true)) : false;
            syncDelete();
        }
    });
    if (!getUser() || view === 'password' || view === 'delete') form.querySelector<HTMLElement>('input')?.focus();
}

/** Панель открывается только когда она закрыта: openPanel переключает, и второй вызов закрыл бы её. */
function showPanel(): void {
    if (!document.querySelector('#account-panel.active')) (window as any).openPanel?.('account-panel');
}

/** Полоса сверху, пока учитель смотрит от имени ученика: видно, чей это экран, и есть выход. */
function renderViewBanner(user: AccountUser | null): void {
    document.getElementById('view-as-banner')?.remove();
    document.body.classList.toggle('is-view-as', Boolean(user?.viewAs));
    if (!user?.viewAs) return;
    const bar = document.createElement('div');
    bar.id = 'view-as-banner';
    bar.className = 'view-as-banner';
    bar.setAttribute('role', 'status');
    const description = user.role === 'teacher'
        ? `Кабинет учителя <b>${esc(user.fullName)}</b>. Только просмотр.`
        : `Вы смотрите глазами ученика <b>${esc(user.fullName)}</b>. Зачёты и попытки не сохраняются.`;
    bar.innerHTML = `<span>${description}</span><button type="button" class="view-as-banner__exit">Вернуться к себе</button>`;
    bar.querySelector('button')!.addEventListener('click', () => { void exitStudentView(); });
    document.body.appendChild(bar);
}

/** Открывает панель «Аккаунт» сразу на входе или регистрации (напоминание об аккаунте при входе в обучение). */
export function openAccountPanel(next: 'login' | 'register', resume?: (user: AccountUser) => void): void {
    afterLogin = resume;
    view = next;
    showPanel();
    render();
}

/** Открывает личный кабинет текущего пользователя (нужно учителю после входа от имени ученика). */
export function openOwnCabinet(): void {
    openCabinet();
}

export function initAccountUi(target: HTMLElement, hooks: { openTeacher: () => void; openCabinet: () => void; learnAsGuest: () => void }): void {
    openTeacher = hooks.openTeacher;
    openCabinet = hooks.openCabinet;
    learnAsGuest = hooks.learnAsGuest;
    window.addEventListener('sidebar-panel-change', (event) => {
        if ((event as CustomEvent).detail?.panelId !== 'account-panel') afterLogin = undefined;
    });
    host = target;
    railButton = document.getElementById('sidebar-account-btn');
    onUserChange((user: AccountUser | null) => {
        renderViewBanner(user);
        if (user) lastLogin = user.login;
        view = 'login';
        render();
    });
    onProfileChange(() => render());
    onSessionExpired(() => {
        const user = getUser();
        if (user) lastLogin = user.login;
        view = 'login';
        render();
        showPanel();
    });
    render();
}
