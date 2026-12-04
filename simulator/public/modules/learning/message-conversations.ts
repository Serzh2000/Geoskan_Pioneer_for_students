import { button, channelNames, el, type Channel, type Recipient } from './message-form.js';

export type Thread = { id: string; title: string; kind: Channel; lastMessageAt: number; authorName: string; orgName?: string; preview: string; unread: number; canReply: boolean; peerIsAdministrator?: boolean; peerRole?: 'teacher' | 'student'; peerId?: string; audienceLabel?: string };

export const personal = (thread: Thread) => thread.kind === 'teacher_student' || thread.kind === 'administrator';
export function audienceOf(thread: Thread) {
    if (thread.kind === 'teacher_student') return 'Личная переписка · ' + (thread.peerRole === 'student' ? 'Ученик' : 'Преподаватель');
    if (thread.kind === 'administrator') return thread.peerIsAdministrator ? 'Личная переписка с администратором' : 'Личная переписка';
    if (thread.kind === 'student') return 'Видят ученик и преподаватели организации';
    if (thread.kind === 'staff') return 'Видят преподаватели организации';
    if (thread.kind === 'support') return 'Видят автор обращения и администраторы';
    return thread.audienceLabel || 'Объявление для группы';
}
export function threadName(thread: Thread) {
    return (thread.kind === 'student' ? thread.title?.replace(/^Вопрос учителю · /, '') : thread.title) || channelNames[thread.kind];
}

export function administratorPortrait() {
    const image = el('img', 'inbox-portrait');
    image.src = '/images/sergey-koryagin.webp';
    image.alt = '';
    return image;
}

export function conversationHeader(name: string, caption: string, withPortrait: boolean) {
    const header = el('header', 'inbox-conversation-head');
    if (withPortrait) header.append(administratorPortrait());
    const text = el('div');
    text.append(el('h3', '', name), el('span', 'inbox-meta', caption));
    header.append(text);
    return header;
}

export function renderThreadList(list: HTMLElement, threads: Thread[], contactId: string | null | undefined, selected: string | null, openThread: (id: string) => void) {
    const conversations = threads.filter(t => t.id !== contactId);
    const privateThreads = conversations.filter(personal);
    const commonThreads = conversations.filter(t => !personal(t));
    for (const thread of [...privateThreads, ...commonThreads]) {
        if (thread === privateThreads[0]) list.append(el('h4', 'inbox-group-title', 'Личные диалоги'));
        if (thread === commonThreads[0]) list.append(el('h4', 'inbox-group-title', 'Общие сообщения'));
        const row = button('', () => { void openThread(thread.id); }, 'inbox-row');
        row.setAttribute('aria-current', String(selected === thread.id));
        const meta = el('span', 'inbox-meta', audienceOf(thread));
        const title = el('strong', '', threadName(thread));
        row.append(title, meta, el('span', 'inbox-preview', [thread.authorName, thread.preview].filter(Boolean).join(' · ')));
        if (thread.unread) row.append(el('span', 'inbox-count', String(thread.unread)));
        list.append(row);
    }
}

export function recipientPicker(main: HTMLElement, title: string, isStudent: boolean, recipients: () => Recipient[], select: (person: Recipient) => void) {
    const noun = isStudent ? 'преподавателя' : 'ученика';
    const search = el('input', 'cab-input');
    search.type = 'search';
    search.placeholder = 'Имя или фамилия';
    const label = el('label', 'inbox-field', 'Найти ' + noun);
    label.append(search);
    const names = el('div', 'inbox-directory');
    const redraw = () => {
        const query = search.value.trim().toLocaleLowerCase('ru');
        const people = recipients().filter(person => [person.name, person.subtitle].filter(Boolean).join(' ').toLocaleLowerCase('ru').includes(query))
            .sort((left, right) => left.name.localeCompare(right.name, 'ru'));
        names.replaceChildren(...people.map(person => {
            const result = button(person.name, () => {
                select(person);
            }, 'inbox-person');
            if (person.subtitle) result.append(el('small', 'inbox-meta', person.subtitle));
            return result;
        }));
        if (!people.length) names.append(el('p', 'cab-muted', query ? 'Никого не нашли по этому запросу.' : 'Доступных собеседников пока нет.'));
    };
    search.addEventListener('input', redraw);
    main.append(el('h3', '', title), label, names);
    redraw();
    search.focus();
    return redraw;
}
export function updateInboxBadge(visible: boolean, count: number) {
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
