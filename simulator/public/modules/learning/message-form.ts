import type { AccountUser } from './account.js';
import type { ProgramFormat } from './message-program.js';

export type Channel = 'support' | 'student' | 'staff' | 'announcement' | 'administrator' | 'teacher_student';
export const channelNames: Record<Channel, string> = { support: 'Обращение в поддержку', student: 'Общий вопрос преподавателям', staff: 'Учительская', announcement: 'Объявление', administrator: 'Личная переписка', teacher_student: 'Личная переписка' };
export type Recipient = { id: string; name: string; subtitle?: string };
type PendingFile = { file: File; program?: ProgramFormat };
export type Outgoing = {
    kind?: Channel; studentId?: string; teacherId?: string; audience?: string; classId?: string; title?: string; text: string;
    attachments: Array<{ name: string; data: string; program?: ProgramFormat }>;
};

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
}
export function button(label: string, fn: () => void, cls = 'cab-btn cab-btn--sm'): HTMLButtonElement {
    const node = el('button', cls, label);
    node.type = 'button';
    node.addEventListener('click', fn);
    return node;
}
function selectField(label: string, entries: Recipient[]) {
    const field = el('label', 'inbox-field', label);
    const input = el('select', 'cab-input');
    for (const entry of entries) input.add(new Option(entry.name, entry.id));
    field.append(input);
    return { field, input };
}
function readBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.readAsDataURL(file);
    });
}

export function messageForm(user: AccountUser, classes: Recipient[], initial: Channel | null, address: string,
    submit: (payload: Outgoing) => Promise<void>, recipient?: Recipient) {
    const form = el('form', 'inbox-form');
    const fields = el('fieldset');
    const status = el('p', 'inbox-error');
    status.setAttribute('role', 'alert');
    const group = el('div', 'inbox-fields');
    const audiences = [...(classes.length ? [{ id: 'class', name: 'Ученики класса' }] : []), { id: 'students', name: 'Все ученики организации' }];
    if (user.role === 'admin') audiences.push({ id: 'teachers', name: 'Все преподаватели симулятора' }, { id: 'all', name: 'Все пользователи симулятора' });
    const audience = selectField('Получатели', audiences);
    const classroom = selectField('Класс', classes);
    const title = el('input', 'cab-input');
    title.maxLength = 120;
    title.placeholder = 'Коротко о главном';
    const titleLabel = el('label', 'inbox-field', 'Тема (по желанию)');
    titleLabel.append(title);
    const to = el('label', 'inbox-field inbox-recipient');
    const toText = el('span', '', address);
    if (initial === 'announcement') {
        const choose = () => {
            classroom.field.hidden = audience.input.value !== 'class';
            const name = classroom.field.hidden ? audience.input.selectedOptions[0]?.text : classroom.input.selectedOptions[0]?.text;
            toText.textContent = classroom.field.hidden ? 'Получатели · ' + name : 'Получатели · Класс «' + name + '»';
        };
        audience.input.onchange = classroom.input.onchange = choose;
        choose();
        group.append(audience.field, classroom.field, titleLabel);
    }
    const body = el('textarea', 'cab-input');
    body.maxLength = 2000;
    body.rows = initial ? 5 : 2;
    body.setAttribute('aria-label', initial ? 'Сообщение' : 'Ответ');
    body.placeholder = initial ? 'Напишите сообщение…' : 'Напишите ответ…';
    const files = el('input');
    files.type = 'file';
    files.multiple = true;
    files.hidden = true;
    files.accept = '.png,.jpg,.jpeg,.webp,.pdf,.lua,.py,.json,.xml,.txt';
    const pending: PendingFile[] = [];
    const list = el('div', 'inbox-pending');
    function add(items: PendingFile[]) {
        if (pending.length + items.length > 3) throw new Error('Можно приложить до трёх файлов.');
        if (items.some(item => item.file.size > 5 * 1024 * 1024)) throw new Error('Размер одного файла ограничен 5 МБ.');
        pending.push(...items);
        status.textContent = '';
        drawFiles();
    }
    function drawFiles() {
        list.replaceChildren(...pending.map((item, index) => button(item.file.name + ' ×', () => {
            pending.splice(index, 1);
            drawFiles();
        })));
    }
    const err = (error: unknown) => { status.textContent = error instanceof Error ? error.message : 'Не удалось отправить сообщение.'; };
    files.onchange = () => {
        try { add(Array.from(files.files ?? [], file => ({ file }))); } catch (error) { err(error); }
        files.value = '';
    };
    const actions = el('div', 'inbox-actions');
    const attachProgram = button('Моя программа', async () => {
        attachProgram.disabled = true;
        try { add([await (await import('./message-program.js')).currentProgram()]); } catch (error) { err(error); }
        finally { attachProgram.disabled = false; }
    });
    attachProgram.title = 'Приложить программу из редактора';
    const send = el('button', 'cab-btn cab-btn--primary', 'Отправить');
    send.type = 'submit';
    actions.append(attachProgram, button('Файл', () => files.click()), send);
    to.append(toText, body);
    fields.append(group, to, list, files, actions);
    form.append(fields, status);
    form.onsubmit = async event => {
        event.preventDefault();
        if (fields.disabled || attachProgram.disabled) return;
        if (!body.value.trim() && !pending.length) { err(new Error('Введите текст или приложите файл.')); body.focus(); return; }
        fields.disabled = true;
        status.textContent = '';
        try {
            const attachments = await Promise.all(pending.map(async ({ file, program }) => ({ name: file.name, data: await readBase64(file), program })));
            if (!form.isConnected) return;
            const payload: Outgoing = { text: body.value.trim(), attachments };
            if (initial) payload.kind = initial;
            if (initial === 'teacher_student' && recipient) {
                if (user.role === 'student') payload.teacherId = recipient.id;
                else payload.studentId = recipient.id;
            } else if (initial === 'announcement') {
                payload.title = title.value.trim();
                payload.audience = audience.input.value;
                if (!classroom.field.hidden) payload.classId = classroom.input.value;
            }
            await submit(payload);
        } catch (error) { err(error); }
        finally { fields.disabled = false; }
    };
    return form;
}
