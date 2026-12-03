import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Response } from 'express';
import { SaxesParser } from 'saxes';
import sharp from 'sharp';
import { AccountError } from './accounts.js';

type Program = 'lua' | 'python' | 'blocks' | 'bricks';
export interface StoredAttachment {
    id: string;
    name: string;
    type: string;
    size: number;
    program?: Program;
}

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 24_000_000;
const fileId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const imageFormats = new Map([['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.png', 'png'], ['.webp', 'webp']]);
const programFormats = new Map<Program, string>([['lua', '.lua'], ['python', '.py'], ['blocks', '.json'], ['bricks', '.xml']]);
const textFormats = new Map([['.lua', 'text/plain'], ['.py', 'text/plain'], ['.txt', 'text/plain'], ['.json', 'application/json'], ['.xml', 'application/xml']]);
const invalid = (message: string) => new AccountError(400, message);

function validXml(text: string, bricks: boolean): void {
    const xml = new SaxesParser({ xmlns: true });
    let root = true;
    xml.on('doctype', () => { throw invalid('XML с DTD не поддерживается.'); });
    xml.on('opentag', (tag) => {
        if ((bricks && root && tag.local !== 'xml') || ['html', 'svg', 'script'].includes(tag.local.toLowerCase())
            || tag.uri === 'http://www.w3.org/2000/svg' || tag.uri === 'http://www.w3.org/1999/xhtml') {
            throw invalid('Формат XML не подходит для учебной программы.');
        }
        root = false;
    });
    xml.write(text).close();
}

function checkText(bytes: Buffer, ext: string, program?: Program): void {
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (/(?![\t\n\r\f])\p{Cc}/u.test(text)) throw invalid('Ожидается текстовый файл UTF-8.');
        if (ext === '.json') {
            const workspace = JSON.parse(text);
            // Blockly serializes an empty workspace as {}.
            if (program === 'blocks' && (!workspace || Array.isArray(workspace) || typeof workspace !== 'object'
                || (Object.keys(workspace).length > 0 && !Array.isArray(workspace.blocks?.blocks)))) {
                throw invalid('Ожидается проект Blockly.');
            }
        } else if (ext === '.xml') {
            validXml(text, program === 'bricks');
        } else if (/^\s*(?:<[!?a-z]|%PDF-)/iu.test(text)) {
            throw invalid('Содержимое файла не похоже на текст программы.');
        }
    } catch (error) {
        if (error instanceof AccountError) throw error;
        throw invalid('Проверьте кодировку UTF-8 и формат файла.');
    }
}

function validPdf(bytes: Buffer): boolean {
    if (!/^%PDF-(?:1\.[0-7]|2\.0)\b/.test(bytes.subarray(0, 12).toString('ascii'))) return false;
    const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(bytes.subarray(-1024).toString('latin1'));
    if (!trailer) return false;
    const xref = Number(trailer[1]);
    return xref > 0 && xref < bytes.length && /^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(bytes.subarray(xref, xref + 48).toString('latin1'));
}

async function prepare(input: unknown): Promise<{ file: StoredAttachment; bytes: Buffer }> {
    if (!input || typeof input !== 'object') throw invalid('Неверный формат вложения.');
    const { name, data, program } = input as { name?: unknown; data?: unknown; program?: Program };
    if (typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > 180
        || /[\p{Cc}<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/u.test(name)) throw invalid('Недопустимое имя файла.');
    const ext = path.extname(name).toLowerCase();
    if (program !== undefined && programFormats.get(program) !== ext) throw invalid('Формат программы не соответствует файлу.');
    if (typeof data !== 'string' || !data) throw invalid('Вложение пусто.');
    if (data.length > 4 * Math.ceil(MAX_BYTES / 3)) throw new AccountError(413, 'Файл больше 5 МБ.');
    let bytes: Buffer = Buffer.from(data, 'base64');
    if (bytes.toString('base64') !== data) throw invalid('Некорректное содержимое вложения.');
    if (bytes.length > MAX_BYTES) throw new AccountError(413, 'Файл больше 5 МБ.');
    const format = imageFormats.get(ext);
    let type: string;
    if (format) {
        try {
            const image = sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' });
            const info = await image.metadata();
            if (info.format !== format || (info.pages ?? 1) > 1) throw invalid('Загрузите одиночное изображение выбранного формата.');
            // Preserve display orientation before discarding EXIF, GPS and other metadata.
            bytes = await image.autoOrient().toBuffer();
        } catch (error) {
            if (error instanceof AccountError) throw error;
            throw invalid('Изображение повреждено или слишком велико.');
        }
        type = 'image/' + format;
    } else if (ext === '.pdf') {
        if (!validPdf(bytes)) throw invalid('Файл не похож на PDF.');
        type = 'application/pdf';
    } else {
        const mime = textFormats.get(ext);
        if (!mime) throw invalid('Этот тип вложения не поддерживается.');
        checkText(bytes, ext, program);
        type = mime;
    }
    if (bytes.length > MAX_BYTES) throw new AccountError(413, 'Файл после обработки больше 5 МБ.');
    return { file: { id: randomUUID(), name, type, size: bytes.length, ...(program ? { program } : {}) }, bytes };
}

export class MessageFiles {
    private readonly memory = new Map<string, Buffer>();
    constructor(private readonly directory: string | null) {}

    private diskPath(id: string): string {
        if (!fileId.test(id)) throw new AccountError(404, 'Вложение не найдено.');
        return path.join(this.directory!, id);
    }

    async save(inputs: unknown, remainingBytes: number): Promise<StoredAttachment[]> {
        if (inputs === undefined) return [];
        if (!Array.isArray(inputs) || inputs.length > 3) throw invalid('К сообщению можно приложить до трёх файлов.');
        const saved: StoredAttachment[] = [];
        try {
            for (const input of inputs) {
                const { file, bytes } = await prepare(input);
                if (!(remainingBytes >= file.size)) throw new AccountError(413, 'Квота на вложения исчерпана.');
                remainingBytes -= file.size;
                if (this.directory) {
                    await mkdir(this.directory, { recursive: true, mode: 0o700 });
                    const handle = await open(this.diskPath(file.id), 'wx', 0o600);
                    saved.push(file);
                    try { await handle.writeFile(bytes); } finally { await handle.close(); }
                } else {
                    this.memory.set(file.id, bytes);
                    saved.push(file);
                }
            }
            return saved;
        } catch (error) {
            await this.remove(saved);
            throw error;
        }
    }

    async remove(files: StoredAttachment[]): Promise<void> {
        for (const file of files) {
            if (this.directory) await rm(this.diskPath(file.id), { force: true });
            else this.memory.delete(file.id);
        }
    }

    async prune(keepIds: ReadonlySet<string>): Promise<void> {
        if (!this.directory) {
            for (const id of this.memory.keys()) if (!keepIds.has(id)) this.memory.delete(id);
            return;
        }
        let entries;
        try {
            entries = await readdir(this.directory, { withFileTypes: true });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
            throw error;
        }
        for (const entry of entries) {
            if (entry.isFile() && fileId.test(entry.name) && !keepIds.has(entry.name)) {
                await rm(this.diskPath(entry.name), { force: true });
            }
        }
    }

    async serve(file: StoredAttachment, res: Response): Promise<void> {
        let bytes: Buffer | undefined;
        try {
            bytes = this.directory ? await readFile(this.diskPath(file.id)) : this.memory.get(file.id);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (!bytes) throw new AccountError(404, 'Вложение не найдено.');
        res.attachment(file.name).type(file.type).set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, no-store').send(bytes);
    }
}
