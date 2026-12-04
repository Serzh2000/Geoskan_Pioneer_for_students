import { accountRequest, getUser, isSessionExpired, onProfileChange, onSessionExpired, onUserChange } from './account.js';
import { button, channelNames, el, messageForm, type Channel, type Outgoing, type Recipient } from './message-form.js';
import { createMessageActions, type Attachment } from './message-attachments.js';
import { administratorPortrait, audienceOf, conversationHeader, personal, recipientPicker, renderThreadList, threadName, updateInboxBadge, type Thread } from './message-conversations.js';

type Item = { id: string; authorName: string; authorIsAdministrator?: boolean; createdAt: number; text: string; deleted: boolean; canDelete: boolean; canReport: boolean; attachments: Attachment[] };
type Report = { id: string; messageId: string; authorName: string; reporterName: string; orgName: string; text: string; attachments: Attachment[] };
type Inbox = { threads: Thread[]; unread: number; students: Recipient[]; teachers?: Recipient[]; classes: Recipient[]; reports: Report[]; administrator?: { name: string; threadId: string | null } | null };
const base = '/api/messages';
const threadPath = (id: string) => base + '/threads/' + encodeURIComponent(id);
const eligible = () => {
    const user = getUser();
    return user && !user.viewAs && !user.needsConsent && !isSessionExpired() ? user : null;
};
const displayTime = (value: number) => new Date(value).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** The dialog and every pending request belong to the current signed-in identity. */
export function initMessages(): void {
    const launch = document.getElementById('inbox-button');
    if (!launch || document.getElementById('message-inbox')) return;
    const dialog = el('dialog', 'inbox');
    dialog.id = 'message-inbox';
    dialog.setAttribute('aria-labelledby', 'inbox-title');
    const header = el('header', 'inbox-head');
    const heading = el('h2', '', 'Сообщения');
    heading.id = 'inbox-title';
    const identity = el('span', 'inbox-meta');
    const caption = el('div');
    caption.append(heading, identity);
    const close = button('Закрыть', () => dialog.close());
    header.append(caption, close);
    const layout = el('div', 'inbox-layout');
    const sidebar = el('aside', 'inbox-side');
    const list = el('nav', 'inbox-list');
    list.setAttribute('aria-label', 'Переписки');
    const main = el('section', 'inbox-main');
    const status = el('p', 'inbox-error');
    status.setAttribute('role', 'alert');
    const newMessage = button('Написать', () => pickRecipient(), 'cab-btn cab-btn--primary');
    const other = el('details', 'inbox-other');
    const otherLabel = el('summary', '', 'Другие сообщения');
    const otherTasks = el('div', 'inbox-other-tasks');
    other.append(otherLabel, otherTasks);
    const direct = button('', () => {
        const contact = inbox?.administrator;
        if (!contact) return;
        if (contact.threadId) void openThread(contact.threadId);
        else compose('administrator');
    }, 'inbox-contact');
    direct.hidden = true;
    sidebar.append(newMessage, direct, list, other);
    layout.append(sidebar, main);
    dialog.append(header, status, layout);
    document.body.append(dialog);
    let session = new AbortController();
    let selected: string | null = null;
    let inbox: Inbox | null = null;
    let unread = 0;
    let listRequest = 0;
    let detailRequest = 0;
    let renderedThread: Thread | null = null;
    let history: HTMLElement | null = null;
    let signature = '';
    let reportsOpen = false;
    let composing: Channel | null = null;
    let chosen: Recipient | null = null;
    let initialSelection = false;
    let redrawContacts: (() => void) | null = null;
    let paneVersion = 0;
    function clearPane() {
        selected = null;
        history = null;
        renderedThread = null;
        signature = '';
        reportsOpen = false;
        composing = null;
        chosen = null;
        redrawContacts = null;
        paneVersion++;
        detailRequest++;
        main.replaceChildren();
        status.textContent = '';
    }
    const setBadge = () => updateInboxBadge(Boolean(eligible()), unread);
    function errorText(error: unknown) {
        return error instanceof Error ? error.message : 'Не удалось загрузить переписку.';
    }
    function showEmpty() {
        const hasThreads = Boolean(inbox?.threads.length);
        main.append(el('h3', '', hasThreads ? 'Выберите переписку' : 'Пока нет сообщений'));
        if (!hasThreads) main.append(el('p', 'cab-muted', 'Выберите собеседника, чтобы начать личную переписку.'));
    }
    function drawList() {
        list.replaceChildren();
        const contact = inbox?.administrator;
        direct.hidden = !contact;
        direct.replaceChildren();
        otherTasks.replaceChildren();
        other.hidden = !inbox || eligible()?.role === 'student';
        if (!inbox) return;
        newMessage.textContent = eligible()?.role === 'student' ? 'Написать учителю' : 'Написать ученику';
        if (!other.hidden) {
            const task = (title: string, kind: Channel) => button(title, () => { other.open = false; compose(kind); }, 'cab-link');
            otherTasks.append(task('Отправить объявление', 'announcement'), task('Написать коллегам', 'staff'));
            if (eligible()?.role === 'teacher') otherTasks.append(task('Обратиться в поддержку', 'support'));
        }
        if (contact) {
            const label = el('span', 'inbox-contact-label');
            label.append(el('strong', '', 'Написать администратору'), el('span', '', contact.name));
            direct.append(administratorPortrait(), label);
            direct.setAttribute('aria-current', String(composing === 'administrator' || Boolean(selected && selected === contact.threadId)));
            const unread = inbox.threads.find(thread => thread.id === contact.threadId)?.unread;
            if (unread) direct.append(el('span', 'inbox-count', String(unread)));
        }
        renderThreadList(list, inbox.threads, contact?.threadId, selected, id => { void openThread(id); });
        if (inbox.reports?.length) list.append(button('Жалобы · ' + inbox.reports.length, showReports));
    }
    async function refresh(loadSelected = true) {
        if (!eligible() || document.hidden) return;
        const token = ++listRequest;
        try {
            if (!dialog.open) {
                const badge = await accountRequest<{ unread: number }>('GET', base + '/unread');
                if (token === listRequest && eligible()) { unread = badge.unread; setBadge(); }
                return;
            }
            const data = await accountRequest<Inbox>('GET', base);
            if (token !== listRequest || !eligible()) return;
            if (composing === 'administrator' && data.administrator?.name !== inbox?.administrator?.name) clearPane();
            inbox = data;
            if (chosen && !recipients().some(person => person.id === chosen?.id)) clearPane();
            newMessage.disabled = false;
            unread = data.unread;
            setBadge();
            if (!dialog.open) return;
            if (initialSelection) {
                initialSelection = false;
                const preferred = data.threads.find(t => personal(t) && t.unread > 0) ?? data.threads.find(personal);
                if (preferred) selected = preferred.id;
            }
            drawList();
            redrawContacts?.();
            if (selected && !data.threads.some(t => t.id === selected)) clearPane();
            if (selected && loadSelected) await openThread(selected, true);
            else if (reportsOpen) showReports();
            else if (!selected && !composing) { main.replaceChildren(); showEmpty(); }
        } catch (error) {
            if (token === listRequest && dialog.open) {
                status.textContent = errorText(error);
                if (!inbox) main.replaceChildren(button('Попробовать снова', () => { void refresh(); }));
            }
        }
    }
    function recipients() {
        return (eligible()?.role === 'student' ? inbox?.teachers : inbox?.students) || [];
    }
    function pickRecipient() {
        const user = eligible();
        if (!inbox || !user) return;
        clearPane();
        composing = 'teacher_student';
        drawList();
        redrawContacts = recipientPicker(main, String(newMessage.textContent), user.role === 'student', recipients, person => {
            const existing = inbox?.threads.find(t => t.kind === 'teacher_student' && t.peerId === person.id);
            if (existing) void openThread(existing.id);
            else compose('teacher_student', person);
        });
    }
    function compose(kind: Channel, person?: Recipient) {
        const user = eligible();
        if (!inbox || !user || (kind === 'administrator' && !inbox.administrator)
            || (kind === 'teacher_student' && (!person || !recipients().some(candidate => candidate.id === person.id)))) return;
        clearPane();
        composing = kind;
        chosen = person ?? null;
        drawList();
        const name = kind === 'administrator' ? inbox.administrator!.name : person?.name || channelNames[kind];
        const caption = kind === 'teacher_student' ? 'Личная переписка' : kind === 'administrator' ? 'Личное сообщение администратору'
            : kind === 'staff' ? 'Видят преподаватели вашей организации' : kind === 'support' ? 'Видят администраторы симулятора' : 'Выберите, кому отправить объявление';
        const address = kind === 'staff' ? 'Получатели · Преподаватели организации'
            : kind === 'support' ? 'Получатели · Администраторы симулятора' : 'Получатель · ' + name;
        main.append(conversationHeader(name, caption, kind === 'administrator'), messageForm(user, inbox.classes, composing, address, send, person));
        if (kind === 'teacher_student') main.prepend(button('К выбору собеседника', pickRecipient, 'cab-link inbox-back'));
        main.querySelector<HTMLElement>('select, textarea')?.focus();
    }
    async function send(payload: Outgoing) {
        const signal = session.signal;
        const oldId = selected;
        const version = paneVersion;
        const result = await accountRequest<{ threadId: string }>('POST', oldId ? threadPath(oldId) + '/reply' : base + '/threads', payload);
        if (signal.aborted) return;
        if (dialog.open && version === paneVersion) { clearPane(); selected = result.threadId; }
        await refresh();
    }
    const { action, attachments } = createMessageActions(base, { eligible, signal: () => session.signal, refresh, close: () => dialog.close(), status });
    function showReports() {
        clearPane();
        reportsOpen = true;
        main.append(el('h3', '', 'Жалобы'));
        if (!inbox?.reports.length) main.append(el('p', 'cab-muted', 'Открытых жалоб нет.'));
        for (const report of inbox?.reports ?? []) {
            const article = el('article', 'inbox-item');
            article.append(el('small', 'inbox-meta', report.orgName + ' · Жалоба от ' + report.reporterName), el('strong', '', report.authorName), el('p', '', report.text));
            attachments(article, report.attachments ?? []);
            const actions = el('div', 'inbox-actions');
            actions.append(action('Закрыть жалобу', 'POST', base + '/reports/' + encodeURIComponent(report.id) + '/resolve'),
                action('Удалить сообщение', 'DELETE', base + '/items/' + encodeURIComponent(report.messageId), 'Удалить это сообщение вместе с вложениями?'));
            article.append(actions);
            main.append(article);
        }
    }
    async function openThread(id: string, polling = false) {
        const user = eligible();
        if (!user || !dialog.open) return;
        if (!polling && selected !== id) { clearPane(); selected = id; drawList(); }
        const token = ++detailRequest;
        try {
            const { thread, messages } = await accountRequest<{ thread: Thread; messages: Item[] }>('GET', threadPath(id));
            if (token !== detailRequest || selected !== id || !dialog.open || !inbox) return;
            status.textContent = '';
            if (renderedThread?.id !== id || renderedThread.canReply !== thread.canReply) {
                const title = threadName(thread);
                main.replaceChildren(conversationHeader(title, audienceOf(thread), !!thread.peerIsAdministrator));
                history = el('div', 'inbox-history');
                history.setAttribute('aria-label', 'История переписки');
                main.append(history);
                const address = personal(thread) ? 'Получатель · ' + title : 'Ответ в общую переписку · ' + audienceOf(thread);
                if (thread.canReply) main.append(messageForm(user, inbox.classes, null, address, send));
                else if (personal(thread)) main.append(el('p', 'inbox-meta', 'Переписка доступна только для чтения.'));
                else if (thread.kind === 'announcement') main.append(button(user.role === 'student' ? 'Написать учителю лично' : 'Написать ученику лично', pickRecipient));
                renderedThread = thread;
                signature = '';
            }
            const next = JSON.stringify(messages);
            if (history && signature !== next) {
                const atBottom = !signature || history.scrollTop + history.clientHeight >= history.scrollHeight - 24;
                signature = next;
                history.replaceChildren(...messages.map(item => {
                    const article = el('article', 'inbox-item');
                    const byline = el('div', 'inbox-byline');
                    if (item.authorIsAdministrator) byline.append(administratorPortrait());
                    byline.append(el('strong', '', item.authorName), el('small', 'inbox-meta', displayTime(item.createdAt)));
                    article.append(byline, el('p', '', item.deleted ? 'Сообщение удалено' : item.text));
                    if (!item.deleted) {
                        attachments(article, item.attachments ?? []);
                        const path = base + '/items/' + encodeURIComponent(item.id);
                        const actions = el('div', 'inbox-actions');
                        if (item.canDelete) actions.append(action('Удалить', 'DELETE', path, 'Удалить сообщение вместе с вложениями?'));
                        if (item.canReport) actions.append(action('Пожаловаться', 'POST', path + '/report', 'Передать это сообщение и вложения администратору на проверку?'));
                        article.append(actions);
                    }
                    return article;
                }));
                if (atBottom) history.scrollTop = history.scrollHeight;
            }
            const last = messages.at(-1);
            if (last && !document.hidden && inbox.threads.some(t => t.id === id && t.unread > 0)) {
                await accountRequest('POST', threadPath(id) + '/read', { messageId: last.id });
                if (token === detailRequest) await refresh(false);
            }
        } catch (error) { if (token === detailRequest) status.textContent = errorText(error); }
    }
    function reset() {
        session.abort();
        session = new AbortController();
        listRequest++;
        inbox = null;
        unread = 0;
        const user = eligible();
        identity.textContent = user ? [user.fullName, user.org?.name].filter(Boolean).join(' · ') : '';
        if (dialog.open) dialog.close();
        clearPane();
        drawList();
        setBadge();
        void refresh();
    }
    document.addEventListener('click', event => {
        if (!(event.target instanceof Element) || !event.target.closest('#inbox-button, [data-inbox-open]') || !eligible()) return;
        initialSelection = true;
        dialog.showModal();
        newMessage.disabled = !inbox;
        if (inbox) { drawList(); if (!main.firstChild) showEmpty(); }
        else main.replaceChildren(el('p', 'cab-muted', 'Загружаем переписки…'));
        void refresh();
    });
    dialog.addEventListener('close', () => {
        if (dialog.open) return;
        listRequest++;
        clearPane();
        inbox = null;
        drawList();
        void refresh();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
    window.addEventListener('focus', () => { void refresh(); });
    window.setInterval(() => { void refresh(); }, 60000);
    onUserChange(reset);
    onProfileChange(reset);
    onSessionExpired(reset);
    reset();
}
