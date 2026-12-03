import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { MessageFiles, type StoredAttachment } from '../server/message-attachments.js';

const upload = (name: string, source: string | Buffer, program?: StoredAttachment['program']) => ({
    name, data: Buffer.from(source).toString('base64'), ...(program ? { program } : {})
});

describe('вложения учебной переписки', () => {
    let directory: string;
    let store: MessageFiles;
    beforeEach(async () => {
        directory = await mkdtemp(path.join(tmpdir(), 'pioneer-message-files-'));
        store = new MessageFiles(directory);
    });
    afterEach(() => rm(directory, { recursive: true, force: true }));

    test.each([
        ['программа.lua', 'print("Привет")', 'lua'],
        ['program.py', 'MZ = 42\nprint(MZ)', 'python'],
        ['workspace.json', '{"blocks":{"languageVersion":0,"blocks":[]}}', 'blocks'],
        ['workspace.xml', '<?xml version="1.0"?><xml xmlns="https://developers.google.com/blockly/xml"><project name="урок"/></xml>', 'bricks']
    ] as const)('сохраняет %s, выдаёт скачиванием после перезапуска и удаляет', async (name, source, program) => {
        const [file] = await store.save([upload(name, source, program)], Buffer.byteLength(source));
        expect(file).toMatchObject({ name, program, size: Buffer.byteLength(source) });
        expect(await readdir(directory)).toEqual([file.id]);
        const restarted = new MessageFiles(directory);
        const app = express().get('/file', (_req, res) => restarted.serve(file, res));
        const response = await request(app).get('/file').expect(200);
        expect(response.headers['content-disposition']).toMatch(/^attachment;/);
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['cache-control']).toContain('no-store');
        expect(response.text).toBe(source);
        await restarted.remove([file]);
        await request(app).get('/file').expect(404);
    });

    test('очищает EXIF фотографии и сохраняет её видимую ориентацию', async () => {
        const bytes = await sharp({ create: { width: 3, height: 5, channels: 3, background: 'white' } })
            .withMetadata({ orientation: 6 }).withExif({ IFD0: { Artist: 'Camera owner' } }).jpeg().toBuffer();
        expect((await sharp(bytes).metadata()).exif).toBeDefined();
        const [file] = await store.save([upload('фото.jpg', bytes)], 5 * 1024 * 1024);
        const saved = await readFile(path.join(directory, file.id));
        expect(file).toMatchObject({ size: saved.length, type: 'image/jpeg' });
        const meta = await sharp(saved).metadata();
        expect(meta).toMatchObject({ width: 5, height: 3 });
        expect(meta.exif).toBeUndefined();
        expect(meta.orientation).toBeUndefined();
    });

    test('принимает PNG, WebP и PDF и сверяет их содержимое', async () => {
        const image = sharp({ create: { width: 1, height: 1, channels: 3, background: 'blue' } });
        const pdf = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n';
        const [png, webp, document] = await store.save([
            upload('scan.png', await image.clone().png().toBuffer()),
            upload('picture.webp', await image.clone().webp().toBuffer()),
            upload('lesson.pdf', pdf + 'xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n')
        ], 100_000);
        expect([png.type, webp.type, document.type]).toEqual(['image/png', 'image/webp', 'application/pdf']);
        for (const name of ['wrong.png', 'wrong.txt', 'wrong.pdf']) {
            const data = await readFile(path.join(directory, webp.id));
            await expect(store.save([upload(name, data)], Infinity)).rejects.toMatchObject({ status: 400 });
        }
    });

    test('отклоняет неподдерживаемые типы, неверную разметку, двоичные файлы и несовместимый редактор', async () => {
        const rejected = [
            upload('note.html', '<p>hello</p>'), upload('note.txt', '<html>hi</html>'), upload('chart.xml', '<svg/>'),
            upload('doc.xml', '<root><end></root>'), upload('doc.xml', '<!DOCTYPE a><a/>'),
            upload('doc.json', '{'), upload('blocks.json', '[]', 'blocks'), upload('wrong.txt', 'x', 'lua'),
            upload('bricks.xml', '<project/>', 'bricks'), upload('file.pdf', '%PDF-1.4\n%%EOF'),
            upload('file.py', Buffer.from([0xff])), upload('file.txt', Buffer.from([0x50, 0x4b, 3, 4])),
            upload('../file.py', 'print(1)'), upload('x.txt', ''), { name: 'x.txt', data: 'xx!?' }
        ];
        for (const input of rejected) await expect(store.save([input], Infinity)).rejects.toMatchObject({ status: 400 });
        expect(await readdir(directory)).toEqual([]);
    });

    test('проверяет лимиты и отменяет запись предыдущих файлов при отказе', async () => {
        const fiveMiB = 5 * 1024 * 1024;
        const lesson = upload('x.txt', 'test');
        expect(await store.save(undefined, 0)).toEqual([]);
        await expect(store.save(Array(4).fill(lesson), Infinity)).rejects.toMatchObject({ status: 400 });
        await expect(store.save([lesson, lesson], 7)).rejects.toMatchObject({ status: 413 });
        await expect(store.save([lesson, upload('big.txt', 'x'.repeat(fiveMiB + 1))], Infinity)).rejects.toMatchObject({ status: 413 });
        expect(await readdir(directory)).toEqual([]);
        const [max] = await store.save([upload('max.txt', 'x'.repeat(fiveMiB))], fiveMiB);
        expect(max.size).toBe(fiveMiB);
    });

    test('в памяти одноимённые файлы отдельных сообщений остаются независимыми', async () => {
        const memory = new MessageFiles(null);
        const [first, second] = await memory.save([upload('code.py', '1'), upload('code.py', '2')], 2);
        expect(first.id).not.toBe(second.id);
        await memory.prune(new Set([second.id]));
        await memory.remove([first, first]);
        const app = express().get('/1', (_req, res) => memory.serve(first, res))
            .get('/2', (_req, res) => memory.serve(second, res));
        await request(app).get('/1').expect(404);
        await request(app).get('/2').expect(200, '2');
    });

    test('после прерванной записи очищает только файлы вложений без записи в переписке', async () => {
        const [keep, orphan] = await store.save([upload('a.txt', '1'), upload('b.txt', '2')], 2);
        const subdir = randomUUID();
        const link = randomUUID();
        await mkdir(path.join(directory, subdir));
        await writeFile(path.join(directory, 'notes.txt'), 'keep');
        // Directory junctions also work without Windows symlink privileges.
        await symlink(path.join(directory, subdir), path.join(directory, link), 'junction');
        await new MessageFiles(directory).prune(new Set([keep.id]));
        expect((await readdir(directory)).sort()).toEqual([keep.id, subdir, link, 'notes.txt'].sort());
        await expect(readFile(path.join(directory, orphan.id))).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(new MessageFiles(path.join(directory, 'missing')).prune(new Set())).resolves.toBeUndefined();
    });
});
