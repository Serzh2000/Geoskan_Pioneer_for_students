import type { AccountUser } from './account.js';
import type { ProgramFormat } from './message-program.js';

export type Channel = 'support' | 'student' | 'staff' | 'announcement';
export const channelNames: Record<Channel, string> = { support: 'Поддержка', student: 'Вопрос учителю', staff: 'Учительская', announcement: 'Объявление' };
export type Recipient = { id: string; name: string };
type PendingFile = { file: File; program?: ProgramFormat };
export type Outgoing = {
    kind?: Channel; studentId?: string; audience?: string; classId?: string; title?: string; text: string;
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

export function messageForm(user: AccountUser, students: Recipient[], classes: Recipient[], initial: Channel | null, submit: (payload: Outgoing) => Promise<void>) {
    const form = el('form', 'inbox-form');
    const fields = el('fieldset');
    const status = el('p', 'inbox-error');
    status.setAttribute('role', 'alert');
    const group = el('div', 'inbox-fields');
    const kinds: Channel[] = user.role === 'student' ? ['student'] : user.role === 'admin'
        ? ['announcement', 'staff', 'student'] : ['support', 'student', 'staff', 'announcement'];
    const channel = selectField('Канал', kinds.map(id => ({ id, name: channelNames[id] })));
    const student = selectField('Ученик', students);
    const audiences = [{ id: 'students', name: 'Ученики организации' }, ...(classes.length ? [{ id: 'class', name: 'Класс' }] : [])];
    if (user.role === 'admin') audiences.unshift({ id: 'all', name: 'Все пользователи' }, { id: 'teachers', name: 'Все учителя' });
    const audience = selectField('Получатели', audiences);
    const classroom = selectField('Класс', classes);
    const title = el('input', 'cab-input');
    title.maxLength = 120;
    title.placeholder = 'Коротко о главном';
    const titleLabel = el('label', 'inbox-field', 'Тема (по желанию)');
    titleLabel.append(title);
    function choose() {
        titleLabel.hidden = channel.input.value !== 'announcement';
        student.field.hidden = channel.input.value !== 'student' || user.role === 'student';
        student.input.required = !student.field.hidden;
        audience.field.hidden = channel.input.value !== 'announcement';
        classroom.field.hidden = audience.field.hidden || audience.input.value !== 'class';
    }
    if (initial) {
        channel.input.value = kinds.includes(initial) ? initial : kinds[0];
        channel.input.onchange = audience.input.onchange = choose;
        choose();
        group.append(channel.field, student.field, audience.field, classroom.field, titleLabel);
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
    fields.append(group, body, list, files, actions);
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
            if (initial) {
                payload.kind = channel.input.value as Channel;
                if (!titleLabel.hidden) payload.title = title.value.trim();
                if (!student.field.hidden) payload.studentId = student.input.value;
                if (!audience.field.hidden) payload.audience = audience.input.value;
                if (!classroom.field.hidden) payload.classId = classroom.input.value;
            }
            await submit(payload);
        } catch (error) { err(error); }
        finally { fields.disabled = false; }
    };
    return form;
}
