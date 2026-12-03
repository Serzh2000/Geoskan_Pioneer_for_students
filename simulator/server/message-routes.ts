import express from 'express';
import { AccountError, type AccountStore, type User } from './accounts.js';

export function registerMessageRoutes(
    app: express.Express, accounts: AccountStore,
    authenticate: (req: express.Request, res: express.Response) => User
) {
    const router = express.Router();
    router.use((req, res, next) => {
        res.set('Cache-Control', 'private, no-store');
        const user = authenticate(req, res);
        accounts.messaging.authorize(user);
        res.locals.actor = user;
        next();
    });
    const actor = (res: express.Response): User => res.locals.actor;
    const uploads = express.json({ limit: '21mb' }); // Three 5 MiB files after base64 encoding.
    router.get('/', (_req, res) => { res.json(accounts.messaging.inbox(actor(res))); });
    router.get('/unread', (_req, res) => { res.json({ unread: accounts.messaging.unread(actor(res)) }); });
    router.post('/threads', uploads, async (req, res) => {
        res.status(201).json(await accounts.messaging.send(actor(res), req.body || {}));
    });
    router.get('/threads/:id', (req, res) => { res.json(accounts.messaging.detail(String(req.params.id), actor(res))); });
    router.post('/threads/:id/reply', uploads, async (req, res) => {
        res.status(201).json(await accounts.messaging.send(actor(res), req.body || {}, String(req.params.id)));
    });
    router.post('/threads/:id/read', express.json({ limit: '1kb' }), async (req, res) => {
        await accounts.messaging.read(actor(res), String(req.params.id), req.body?.messageId);
        res.json({ ok: true });
    });
    router.post('/items/:id/report', async (req, res) => {
        await accounts.messaging.report(actor(res), String(req.params.id));
        res.json({ ok: true });
    });
    router.delete('/items/:id', async (req, res) => {
        await accounts.messaging.delete(actor(res), String(req.params.id));
        res.json({ ok: true });
    });
    router.post('/reports/:id/resolve', async (req, res) => {
        await accounts.messaging.resolve(actor(res), String(req.params.id));
        res.json({ ok: true });
    });
    router.get('/files/:id', async (req, res) => { await accounts.messaging.download(actor(res), String(req.params.id), res); });
    const handleError: express.ErrorRequestHandler = (error, _req, res, next) => {
        if (error instanceof AccountError) res.status(error.status).json({ error: error.message });
        else if (error.type === 'entity.too.large') res.status(413).json({ error: 'Вложения превышают допустимый размер.' });
        else if (error.type === 'entity.parse.failed') res.status(400).json({ error: 'Не удалось прочитать сообщение.' });
        else next(error);
    };
    router.use(handleError);
    app.use('/api/messages', router);
}
