import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type express from 'express';
import { AccountError, hasConsent, type AccountStore, type User } from './accounts.js';
import { MessageFiles, type StoredAttachment } from './message-attachments.js';

export const ADMINISTRATOR_CONTACT = { login: 'teacher', name: 'Корягин Сергей Андреевич' } as const;
const isNamedAdministrator = (user?: User) =>
    user?.role === 'admin' && user.login.toLowerCase() === ADMINISTRATOR_CONTACT.login;

type Kind = 'administrator' | 'teacher_student' | 'support' | 'student' | 'staff' | 'announcement';
type Audience = 'teachers' | 'all' | 'students' | 'class';
type Message = { id: string; authorId: string | null; createdAt: number; text: string; files: StoredAttachment[]; deleted?: boolean };
type Thread = {
    id: string; kind: Kind; orgId: string; contactId?: string; teacherId?: string; administratorId?: string; audience?: Audience; classId?: string;
    title?: string; messages: Message[]; read: Record<string, number>;
};
type Report = { id: string; messageId: string; reporterId: string; createdAt: number };
type Data = { version: 1; threads: Thread[]; reports: Report[]; garbage: StoredAttachment[] };
type Input = { kind?: unknown; studentId?: unknown; teacherId?: unknown; audience?: unknown; classId?: unknown; title?: unknown; text?: unknown; attachments?: unknown };
const ORG_QUOTA = 100 * 1024 * 1024;
const unavailable = () => new AccountError(404, 'Переписка или сообщение недоступны.');
const denied = () => new AccountError(403, 'Нет доступа к этому действию.');
const fileInfo = (file: StoredAttachment) => ({ ...file, url: '/api/messages/files/' + file.id });

function visible(thread: Thread, user: User): boolean {
    const staff = user.role !== 'student';
    const ownOrg = thread.orgId === user.orgId;
    switch (thread.kind) {
        case 'administrator': return user.id === thread.contactId || user.id === thread.administratorId;
        case 'teacher_student': return ownOrg && (user.id === thread.contactId || user.id === thread.teacherId);
        case 'support': return user.role === 'admin' || (ownOrg && staff && user.id === thread.contactId);
        case 'staff': return ownOrg && staff;
        case 'student': return ownOrg && (staff || user.id === thread.contactId);
        case 'announcement':
            if (thread.audience === 'all') return true;
            if (thread.audience === 'teachers') return staff;
            return ownOrg && (thread.messages[0]?.authorId === user.id ||
                (!staff && (thread.audience === 'students' || user.classId === thread.classId)));
    }
}

function locate(data: Data, messageId: string) {
    for (const thread of data.threads) {
        const message = thread.messages.find(item => item.id === messageId);
        if (message) return { thread, message };
    }
    throw unavailable();
}

function forgetMessage(data: Data, message: Message) {
    data.garbage.push(...message.files);
    message.files = [];
    message.text = '';
    message.authorId = null;
    message.deleted = true;
    data.reports = data.reports.filter(report => report.messageId !== message.id);
}

/** One process owns a message file. Serialize read/modify/write, including quota checks and attachment changes. */
export class MessageStore {
    private data: Data = { version: 1, threads: [], reports: [], garbage: [] };
    private writing: Promise<void> = Promise.resolve();
    private firstWrite = true;
    private files: MessageFiles;
    private recent = new Map<string, number[]>();

    constructor(private accounts: AccountStore, private file: string | null, attachmentsDirectory?: string) {
        this.files = new MessageFiles(file ? attachmentsDirectory || path.join(path.dirname(file), 'message-files') : null);
        if (file && existsSync(file)) {
            const data = JSON.parse(readFileSync(file, 'utf8')) as Data;
            if (data.version !== 1 || !Array.isArray(data.threads) || !Array.isArray(data.reports) || !Array.isArray(data.garbage)) {
                throw new Error('Неизвестный формат файла переписки');
            }
            this.data = data;
        }
    }

    private async persist(data: Data) {
        if (this.file) {
            await mkdir(path.dirname(this.file), { recursive: true });
            const temp = this.file + '.' + process.pid + '.tmp';
            try {
                await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
                await rename(temp, this.file);
            } catch (error) {
                await rm(temp, { force: true });
                throw error;
            }
        }
        this.data = data;
    }

    private async collectGarbage() {
        if (this.data.garbage.length) {
            await this.files.remove(this.data.garbage);
            await this.persist({ ...this.data, garbage: [] });
        }
    }

    private change<T>(operation: (data: Data, added: StoredAttachment[]) => T | Promise<T>): Promise<T> {
        const result = this.writing.then(async () => {
            if (this.firstWrite && this.file) {
                // Establish a recoverable snapshot before writing any blobs. A process exit before
                // the next atomic rename can leave uploaded UUIDs unreferenced in the private directory.
                if (!existsSync(this.file)) await this.persist(this.data);
                else {
                    const keep = new Set(this.data.threads.flatMap(t => t.messages.flatMap(m => m.files.map(f => f.id))));
                    await this.files.prune(keep);
                }
                this.firstWrite = false;
            }
            await this.collectGarbage();
            const data = structuredClone(this.data);
            const added: StoredAttachment[] = [];
            let value: T;
            try {
                value = await operation(data, added);
                await this.persist(data);
            } catch (error) {
                await this.files.remove(added);
                throw error;
            }
            // Blobs are already inaccessible. Retain the deletion queue on disk if cleanup fails or the process exits.
            if (data.garbage.length) {
                try { await this.collectGarbage(); }
                catch (error) { console.error('[messages] Не удалось очистить очередь удаления', error); }
            }
            return value;
        });
        this.writing = result.then(() => {}, () => {});
        return result;
    }

    authorize(user: User) {
        if (!this.accounts.findById(user.id)) throw denied();
        if (!hasConsent(user)) throw new AccountError(403, 'Сначала примите актуальные условия обработки данных.');
        if (this.accounts.orgOf(user).blocked) throw new AccountError(403, 'Организация заблокирована.');
    }

    private name(id: string | null | undefined) {
        const author = id ? this.accounts.findById(id) : undefined;
        return isNamedAdministrator(author) ? ADMINISTRATOR_CONTACT.name : author?.fullName || 'Удалённый пользователь';
    }
    private administrator() {
        const user = this.accounts.findByLogin(ADMINISTRATOR_CONTACT.login);
        return user && isNamedAdministrator(user) && !this.accounts.orgOf(user).blocked ? user : undefined;
    }
    private orgName(thread: Thread) { return this.accounts.findOrg(thread.orgId)?.name ?? ''; }
    private canReply(thread: Thread) {
        if (thread.kind === 'announcement') return false;
        if (thread.kind === 'teacher_student' && (!thread.teacherId || this.accounts.findById(thread.teacherId)?.orgId !== thread.orgId)) return false;
        if (thread.kind === 'administrator') {
            const contact = thread.contactId && this.accounts.findById(thread.contactId);
            return !!contact && !this.accounts.orgOf(contact).blocked && !!thread.administratorId
                && this.administrator()?.id === thread.administratorId;
        }
        return !thread.contactId || this.accounts.findById(thread.contactId)?.orgId === thread.orgId;
    }
    private unreadIn(thread: Thread, user: User) {
        return thread.messages.slice(thread.read[user.id] || 0).filter(item => !item.deleted && item.authorId !== user.id).length;
    }
    unread(user: User) {
        this.authorize(user);
        return this.data.threads.reduce((sum, thread) => sum + (visible(thread, user) ? this.unreadIn(thread, user) : 0), 0);
    }
    private summary(thread: Thread, user: User) {
        const last = thread.messages[thread.messages.length - 1];
        const peerId = user.id === thread.contactId ? (thread.teacherId ?? thread.administratorId) : thread.contactId;
        const title = thread.kind === 'administrator' || thread.kind === 'teacher_student' ? this.name(peerId)
            : thread.kind === 'student' ? 'Общий вопрос преподавателям · ' + this.name(thread.contactId)
            : thread.kind === 'support' ? 'Поддержка · ' + this.name(thread.contactId)
            : thread.kind === 'staff' ? 'Учительская' : thread.title || 'Объявление';
        return {
            id: thread.id, kind: thread.kind, title, lastMessageAt: last.createdAt, authorName: last.deleted ? '' : this.name(last.authorId),
            ...(thread.kind === 'teacher_student' ? { peerId, peerRole: peerId === thread.contactId ? 'student' : 'teacher' } : {}),
            ...(thread.kind === 'announcement' ? { audienceLabel: this.announcementAudience(thread) } : {}),
            peerIsAdministrator: thread.kind === 'administrator' && !!peerId && isNamedAdministrator(this.accounts.findById(peerId)),
            preview: last.deleted ? 'Сообщение удалено' : last.text.slice(0, 140) || 'Вложение',
            unread: this.unreadIn(thread, user), canReply: this.canReply(thread), orgName: this.orgName(thread)
        };
    }
    private announcementAudience(thread: Thread): string {
        switch (thread.audience) {
            case 'class': return 'Ученики класса «' + (this.accounts.findClass(thread.classId)?.name ?? 'Удалённый класс') + '»';
            case 'students': return 'Ученики организации «' + this.orgName(thread) + '»';
            case 'teachers': return 'Все преподаватели';
            case 'all': return 'Все пользователи';
            default: return 'Аудитория объявления';
        }
    }
    private mayDelete(thread: Thread, message: Message, user: User) {
        return message.authorId === user.id || (user.role !== 'student' && thread.orgId === user.orgId
            && (thread.kind === 'staff' || thread.kind === 'student' || ['class', 'students'].includes(thread.audience ?? '')));
    }

    inbox(user: User) {
        this.authorize(user);
        const threads = this.data.threads.filter(thread => visible(thread, user)).map(thread => this.summary(thread, user))
            .sort((a, b) => b.lastMessageAt - a.lastMessageAt);
        const reports = user.role === 'admin' ? this.data.reports.map(report => {
            const { thread, message } = locate(this.data, report.messageId);
            return { id: report.id, messageId: message.id, authorName: this.name(message.authorId), reporterName: this.name(report.reporterId),
                orgName: this.orgName(thread), text: message.text, createdAt: report.createdAt, attachments: message.files.map(fileInfo) };
        }) : [];
        const students = user.role === 'student' ? [] : this.accounts.studentsOf(user.orgId).map(item => ({
            id: item.id, name: item.fullName, subtitle: [this.accounts.findClass(item.classId)?.name, item.login].filter(Boolean).join(' · ')
        }));
        const teachers = user.role === 'student' ? this.accounts.staffOf(user.orgId).map(item => ({
            id: item.id, name: this.name(item.id),
            ...(this.accounts.orgOf(user).ownerId === item.id ? { subtitle: 'Руководитель организации' } : {})
        })) : [];
        const classes = user.role === 'student' ? [] : this.accounts.classesOf(user.orgId).map(item => ({ id: item.id, name: item.name }));
        const recipient = this.administrator();
        const existing = recipient && this.data.threads.find(thread => thread.kind === 'administrator'
            && thread.contactId === user.id && thread.administratorId === recipient.id);
        const administrator = recipient && recipient.id !== user.id
            ? { name: ADMINISTRATOR_CONTACT.name, threadId: existing?.id ?? null } : null;
        return { threads, unread: threads.reduce((sum, item) => sum + item.unread, 0), students, teachers, classes, reports, administrator };
    }

    private findThread(data: Data, id: string, user: User) {
        const thread = data.threads.find(item => item.id === id);
        if (!thread || !visible(thread, user)) throw unavailable();
        return thread;
    }

    detail(id: string, user: User) {
        this.authorize(user);
        const thread = this.findThread(this.data, id, user);
        const messages = thread.messages.map(item => ({ id: item.id, authorName: item.deleted ? '' : this.name(item.authorId),
            authorIsAdministrator: !item.deleted && !!item.authorId && isNamedAdministrator(this.accounts.findById(item.authorId)),
            text: item.text, createdAt: item.createdAt, deleted: !!item.deleted, attachments: item.files.map(fileInfo),
            canDelete: !item.deleted && this.mayDelete(thread, item, user),
            canReport: !item.deleted && item.authorId !== user.id && !this.data.reports.some(report => report.messageId === item.id && report.reporterId === user.id) }));
        return { thread: this.summary(thread, user), messages };
    }

    private channel(data: Data, user: User, body: Input): Thread {
        // Old clients use "student". New sends always resolve a pair; existing group threads still open by their stored ID.
        const kind = body.kind === 'student' ? 'teacher_student' : body.kind;
        if (kind !== 'administrator' && kind !== 'support' && kind !== 'staff' && kind !== 'teacher_student' && kind !== 'announcement') throw new AccountError(400, 'Выберите тип переписки.');
        const thread: Thread = { id: randomUUID(), orgId: user.orgId, kind, messages: [], read: {} };
        if (kind === 'administrator') {
            const recipient = this.administrator();
            if (!recipient) throw new AccountError(404, 'Администратор сейчас недоступен.');
            if (user.id === recipient.id) throw denied();
            thread.contactId = user.id;
            thread.administratorId = recipient.id;
        } else if (kind === 'support' || kind === 'staff') {
            if (user.role === 'student' || (user.role === 'admin' && kind === 'support')) throw denied();
            if (kind === 'support') thread.contactId = user.id;
        } else if (kind === 'teacher_student') {
            const fromStudent = user.role === 'student';
            const author = fromStudent ? body.studentId : body.teacherId;
            if (author !== undefined && author !== user.id) throw denied();
            let id = fromStudent ? body.teacherId : body.studentId;
            if (fromStudent && body.kind === 'student' && id === undefined) {
                const staff = this.accounts.staffOf(user.orgId);
                if (staff.length === 1) id = staff[0].id;
            }
            if (typeof id !== 'string' || !id) throw new AccountError(400, fromStudent ? 'Выберите преподавателя для личного сообщения.' : 'Выберите ученика для личного сообщения.');
            const peer = this.accounts.findById(id);
            if (!peer || peer.orgId !== user.orgId || (peer.role === 'student') === fromStudent) throw unavailable();
            thread.contactId = fromStudent ? user.id : peer.id;
            thread.teacherId = fromStudent ? peer.id : user.id;
        } else {
            if (user.role === 'student') throw denied();
            const audience = body.audience;
            if (audience !== 'all' && audience !== 'teachers' && audience !== 'students' && audience !== 'class') throw new AccountError(400, 'Выберите получателей.');
            if (['all', 'teachers'].includes(audience) && user.role !== 'admin') throw denied();
            if (audience === 'class') {
                const group = this.accounts.findClass(body.classId);
                if (!group || group.orgId !== user.orgId) throw unavailable();
                thread.classId = group.id;
            }
            if (body.title !== undefined && (typeof body.title !== 'string' || body.title.trim().length > 120)) throw new AccountError(400, 'Заголовок может содержать до 120 знаков.');
            thread.audience = audience;
            thread.title = typeof body.title === 'string' ? body.title.trim() : '';
        }
        if (kind !== 'announcement') {
            const existing = data.threads.find(item => item.kind === kind && item.contactId === thread.contactId && item.teacherId === thread.teacherId
                && (kind === 'administrator' ? item.administratorId === thread.administratorId : item.orgId === user.orgId));
            if (existing) return existing;
        }
        data.threads.push(thread);
        return thread;
    }

    private checkRate(user: User) {
        const now = Date.now();
        const times = (this.recent.get(user.id) || []).filter(time => time > now - 60_000);
        if (times.length >= 30) throw new AccountError(429, 'Слишком много сообщений. Попробуйте через минуту.');
        times.push(now);
        this.recent.set(user.id, times);
    }

    send(user: User, body: Input, threadId?: string) {
        return this.change(async (data, added) => {
            this.authorize(user);
            const orgId = user.orgId;
            const thread = threadId ? this.findThread(data, threadId, user) : this.channel(data, user, body);
            if (threadId && !this.canReply(thread)) throw denied();
            if (body.text !== undefined && typeof body.text !== 'string') throw new AccountError(400, 'Проверьте текст сообщения.');
            const text = typeof body.text === 'string' ? body.text.trim() : '';
            if (text.length > 2000) throw new AccountError(400, 'Сообщение может содержать до 2000 знаков.');
            if (!text && !(Array.isArray(body.attachments) && body.attachments.length)) throw new AccountError(400, 'Введите сообщение или приложите файл.');
            this.checkRate(user);
            let usedBytes = 0;
            for (const item of data.threads) if (item.orgId === thread.orgId) {
                for (const message of item.messages) for (const file of message.files) usedBytes += file.size;
            }
            const files = await this.files.save(body.attachments, ORG_QUOTA - usedBytes);
            added.push(...files);
            // A profile can change while files are being written.
            this.authorize(user);
            if (user.orgId !== orgId || (threadId && !visible(thread, user))) throw denied();
            if (thread.contactId && !this.canReply(thread)) throw unavailable();
            thread.messages.push({ id: randomUUID(), authorId: user.id, text, createdAt: Date.now(), files });
            return { threadId: thread.id };
        });
    }

    read(user: User, id: string, messageId: unknown) {
        return this.change(data => {
            this.authorize(user);
            const thread = this.findThread(data, id, user);
            const index = thread.messages.findIndex(item => item.id === messageId);
            if (index < 0) throw unavailable();
            thread.read[user.id] = Math.max(thread.read[user.id] || 0, index + 1);
        });
    }

    report(user: User, messageId: string) {
        return this.change(data => {
            this.authorize(user);
            const { message, thread } = locate(data, messageId);
            if (!visible(thread, user) || message.deleted) throw unavailable();
            if (message.authorId === user.id) throw denied();
            if (data.reports.some(item => item.messageId === messageId && item.reporterId === user.id)) return;
            this.checkRate(user);
            data.reports.push({ id: randomUUID(), reporterId: user.id, messageId, createdAt: Date.now() });
        });
    }

    resolve(user: User, reportId: string) {
        return this.change(data => {
            this.authorize(user);
            if (user.role !== 'admin') throw denied();
            if (!data.reports.some(item => item.id === reportId)) throw unavailable();
            data.reports = data.reports.filter(item => item.id !== reportId);
        });
    }

    delete(user: User, messageId: string) {
        return this.change(data => {
            this.authorize(user);
            const { message, thread } = locate(data, messageId);
            if (!(user.role === 'admin' && data.reports.some(item => item.messageId === messageId))) {
                if (!visible(thread, user)) throw unavailable();
                if (!this.mayDelete(thread, message, user)) throw denied();
            }
            forgetMessage(data, message);
            if (thread.kind === 'announcement') data.threads = data.threads.filter(item => item !== thread);
        });
    }

    async download(user: User, fileId: string, response: express.Response) {
        this.authorize(user);
        for (const thread of this.data.threads) for (const item of thread.messages) {
            const file = item.files.find(entry => entry.id === fileId);
            if (file && (visible(thread, user) || (user.role === 'admin' && this.data.reports.some(report => report.messageId === item.id)))) {
                return this.files.serve(file, response);
            }
        }
        throw unavailable();
    }

    purge(userIds: string[], orgId?: string) {
        const removed = new Set(userIds);
        return this.change(data => {
            data.threads = data.threads.filter(thread => {
                const entire = thread.orgId === orgId || (thread.contactId && removed.has(thread.contactId))
                    || (thread.teacherId && removed.has(thread.teacherId))
                    || (thread.administratorId && removed.has(thread.administratorId))
                    || (thread.kind === 'announcement' && thread.messages.some(item => item.authorId && removed.has(item.authorId)));
                for (const message of thread.messages) {
                    if (entire || (message.authorId && removed.has(message.authorId))) forgetMessage(data, message);
                }
                for (const userId of removed) delete thread.read[userId];
                return !entire;
            });
            data.reports = data.reports.filter(item => !removed.has(item.reporterId));
            for (const id of removed) this.recent.delete(id);
        });
    }
}
