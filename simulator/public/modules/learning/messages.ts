import { accountRequest, getUser, isSessionExpired, onProfileChange, onSessionExpired, onUserChange } from './account.js';
import { button, channelNames, el, messageForm, type Channel, type Outgoing, type Recipient } from './message-form.js';
import type { ProgramFormat } from './message-program.js';

type Attachment = { id: string; name: string; program?: ProgramFormat };
type Thread = { id: string; title: string; kind: Channel; lastMessageAt: number; authorName: string; orgName?: string; preview: string; unread: number; canReply: boolean };
type Item = { id: string; authorName: string; createdAt: number; text: string; deleted: boolean; canDelete: boolean; canReport: boolean; attachments: Attachment[] };
type Report = { id: string; messageId: string; authorName: string; reporterName: string; orgName: string; text: string; attachments: Attachment[] };
type Inbox = { threads: Thread[]; unread: number; students: Recipient[]; classes: Recipient[]; reports: Report[] };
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
    const newMessage = button('Написать', () => compose(), 'cab-btn cab-btn--primary');
    sidebar.append(newMessage, list);
    layout.append(sidebar, main);
    dialog.append(header, status, layout);
    document.body.append(dialog);
    let session = new AbortController();
    let selected: string | null = null;
    let inbox: Inbox | null = null;
    let unread = 0;
    let listRequest = 0;
    let detailRequest = 0;
    let renderedId = '';
    let history: HTMLElement | null = null;
    let signature = '';
    let reportsOpen = false;
    let composing = false;
    function clearPane() {
        selected = null;
        history = null;
        renderedId = signature = '';
        reportsOpen = composing = false;
        detailRequest++;
        main.replaceChildren();
        status.textContent = '';
    }
    function setBadge() {
        const count = unread;
        const visible = Boolean(eligible());
        const railCount = document.getElementById('inbox-rail-count');
        const railDescription = document.getElementById('inbox-rail-description');
        if (railCount && railDescription) {
            railCount.hidden = !visible || !count;
            railCount.textContent = count > 99 ? '99+' : String(count);
            railDescription.textContent = railCount.hidden ? '' : 'Непрочитанных сообщений: ' + count;
        }
        document.querySelectorAll<HTMLElement>('#inbox-button, [data-inbox-open]').forEach(node => {
            node.hidden = !visible;
            node.setAttribute('aria-label', count ? 'Сообщения, непрочитанных ' + count : 'Сообщения');
            const badge = node.querySelector<HTMLElement>('.inbox-badge');
            if (badge) { badge.textContent = count > 99 ? '99+' : String(count); badge.hidden = count === 0; }
        });
    }
    function errorText(error: unknown) {
        return error instanceof Error ? error.message : 'Не удалось загрузить переписку.';
    }
    function showEmpty() {
        const hasThreads = Boolean(inbox?.threads.length);
        main.append(el('h3', '', hasThreads ? 'Выберите переписку' : 'Пока нет сообщений'));
        if (!hasThreads) main.append(el('p', 'cab-muted', 'Нажмите «Написать», чтобы начать разговор.'));
    }
    function drawList() {
        if (!inbox) return;
        list.replaceChildren();
        for (const thread of inbox.threads) {
            const row = button('', () => { void openThread(thread.id); }, 'inbox-row');
            row.setAttribute('aria-current', String(selected === thread.id));
            const meta = el('span', 'inbox-meta', channelNames[thread.kind] + (thread.orgName ? ' · ' + thread.orgName : ''));
            const prefix = channelNames[thread.kind] + ' · ';
            const name = thread.title?.startsWith(prefix) ? thread.title.slice(prefix.length) : thread.title;
            const title = el('strong', '', name || channelNames[thread.kind]);
            row.append(meta, title, el('span', 'inbox-preview', [thread.authorName, thread.preview].filter(Boolean).join(' · ')));
            if (thread.unread) row.append(el('span', 'inbox-count', String(thread.unread)));
            list.append(row);
        }
        if (inbox.reports?.length) list.prepend(button('Жалобы · ' + inbox.reports.length, showReports));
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
            inbox = data;
            newMessage.disabled = false;
            unread = data.unread;
            setBadge();
            if (!dialog.open) return;
            drawList();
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
    function compose(kind?: Channel) {
        const user = eligible();
        if (!inbox || !user) return;
        clearPane();
        composing = true;
        drawList();
        main.append(el('h3', '', 'Новое сообщение'), messageForm(user, inbox.students, inbox.classes, kind ?? (user.role === 'admin' ? 'announcement' : user.role === 'teacher' ? 'support' : 'student'), send));
    }
    async function send(payload: Outgoing) {
        const signal = session.signal;
        const oldId = selected;
        const result = await accountRequest<{ threadId: string }>('POST', oldId ? threadPath(oldId) + '/reply' : base + '/threads', payload);
        if (signal.aborted) return;
        if (dialog.open && oldId === selected) { clearPane(); selected = result.threadId; }
        await refresh();
    }
    function action(name: string, method: string, path: string, confirmText?: string) {
        const node = button(name, async () => {
            if (confirmText && !window.confirm(confirmText)) return;
            const signal = session.signal;
            node.disabled = true;
            try {
                await accountRequest(method, path);
                if (!signal.aborted) await refresh();
            } catch (error) { if (!signal.aborted) status.textContent = errorText(error); }
            finally { node.disabled = false; }
        }, 'cab-link');
        return node;
    }
    function attachments(parent: HTMLElement, files: Attachment[]) {
        for (const file of files) {
            const line = el('div', 'inbox-file');
            async function retrieve(open: boolean) {
                const user = eligible();
                if (!user) return;
                const signal = session.signal;
                try {
                    const response = await fetch(base + '/files/' + encodeURIComponent(file.id), { headers: { 'X-Pioneer-User': user.id }, cache: 'no-store', signal });
                    if (!response.ok) throw new Error('Вложение недоступно.');
                    const blob = await response.blob();
                    signal.throwIfAborted();
                    if (open && file.program) {
                        const { openMessageProgram } = await import('./message-program.js');
                        const content = await blob.text();
                        signal.throwIfAborted();
                        if (await openMessageProgram(file.name, file.program, content, signal)) {
                            const [{ closeStudentCabinet }, { closeTeacherPanel }] = await Promise.all([import('./student-cabinet.js'), import('./teacher-panel.js')]);
                            signal.throwIfAborted();
                            dialog.close();
                            closeStudentCabinet();
                            closeTeacherPanel();
                            if (!document.querySelector('#editor-panel.active')) (window as Window & { openPanel?: (id: string) => void }).openPanel?.('editor-panel');
                        }
                    } else {
                        const link = el('a');
                        link.href = URL.createObjectURL(blob);
                        link.download = file.name;
                        link.click();
                        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
                    }
                } catch (error) { if (!signal.aborted) status.textContent = errorText(error); }
            }
            line.append(button(file.name, () => { void retrieve(false); }, 'cab-link'));
            if (file.program) line.append(button('Открыть в редакторе', () => { void retrieve(true); }));
            parent.append(line);
        }
    }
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
            if (renderedId !== id) {
                main.replaceChildren(el('h3', '', thread.title || channelNames[thread.kind]));
                history = el('div', 'inbox-history');
                history.setAttribute('aria-label', 'История переписки');
                main.append(history);
                if (thread.canReply) main.append(messageForm(user, inbox.students, inbox.classes, null, send));
                else if (user.role !== 'admin') main.append(button(user.role === 'student' ? 'Задать вопрос учителю' : 'Написать в поддержку', () => compose(user.role === 'student' ? 'student' : 'support')));
                renderedId = id;
            }
            const next = JSON.stringify(messages);
            if (history && signature !== next) {
                const atBottom = !signature || history.scrollTop + history.clientHeight >= history.scrollHeight - 24;
                signature = next;
                history.replaceChildren(...messages.map(item => {
                    const article = el('article', 'inbox-item');
                    article.append(el('strong', '', item.authorName), el('small', 'inbox-meta', displayTime(item.createdAt)), el('p', '', item.deleted ? 'Сообщение удалено' : item.text));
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
        list.replaceChildren();
        setBadge();
        void refresh();
    }
    document.addEventListener('click', event => {
        if (!(event.target instanceof Element) || !event.target.closest('#inbox-button, [data-inbox-open]') || !eligible()) return;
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
        list.replaceChildren();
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
