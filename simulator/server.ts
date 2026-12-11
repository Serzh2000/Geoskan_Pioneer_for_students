import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import { glob } from 'glob';
import { createServer, type Server } from 'node:http';
import path from 'path';
import { rateLimit } from 'express-rate-limit';
import { fileURLToPath } from 'url';
import { AccountStore, ensureTeacher, registerAccountRoutes, resolveAccountsFile } from './server/accounts.js';
import { AttemptLog, resolveAttemptsFile } from './server/attempts.js';
import { MetricsLog, resolveMetricsFile } from './server/metrics.js';
import { GuestSessions, guestLessonPaths } from './server/guest-sessions.js';
import { isAutopilotSourceWritable, registerAutopilotSourceRoutes } from './server/autopilot-source.js';
import { registerExternalPythonBridgeRoutes } from './server/external-python-bridge.js';
import { registerMavlinkBridgeRoutes, stopAllMavlinkBridges } from './server/mavlink-bridge.js';
import { precompressedStatic, staticHeaders } from './server/static-compressed.js';
import { isBoardOnlyExample, rememberPublishedExamples } from './server/example-catalog.js';
import { readExampleFile } from './server/example-files.js';
import { requireLocalAccess } from './server/local-access.js';

dotenv.config();

type ProcessWithPackaging = NodeJS.Process & {
    pkg?: unknown;
    resourcesPath?: string;
};

export interface StartServerOptions {
    port?: number;
    host?: string;
    packaged?: boolean;
    serveStaticUi?: boolean;
    vitePort?: number;
    /** Dedicated local demo storage. Only a loopback listener can enable it. */
    localDemoDirectory?: string;
}

export interface StartedServer {
    app: express.Express;
    close: () => Promise<void>;
    port: number;
    url: string;
}

const processWithPackaging = process as ProcessWithPackaging;
const currentFilePath = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFilePath);
const runtimeDir = path.dirname(process.execPath);
const resourcesDir = processWithPackaging.resourcesPath;
const isDistBuild = path.basename(currentDir) === 'dist';
const projectRoot = isDistBuild ? path.resolve(currentDir, '..') : currentDir;

function resolveFirstExistingPath(candidates: string[]): string {
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
}

function resolvePublicPath(): string {
    return resolveFirstExistingPath([
        ...(resourcesDir ? [path.join(resourcesDir, 'public')] : []),
        path.join(runtimeDir, 'public'),
        path.join(currentDir, 'public'),
        path.join(projectRoot, 'public'),
        path.join(projectRoot, 'dist', 'public')
    ]);
}

type ScriptLanguage = 'lua' | 'python';

function dedupeExistingPaths(candidates: string[]): string[] {
    const seen = new Set<string>();
    const roots: string[] = [];
    for (const candidate of candidates) {
        const resolved = path.resolve(candidate);
        if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
        seen.add(resolved);
        roots.push(resolved);
    }
    return roots.length > 0 ? roots : [path.resolve(candidates[0])];
}

// All of these can hold examples at once in a dev checkout (this project's own
// `examples/`, plus the full lesson library one level up); a packaged build
// only ever has one. Every existing candidate is kept, not just the first
// match, so `/api/files` can offer the whole set instead of whichever
// directory happens to be checked first.
function resolveExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples')] : []),
        path.join(runtimeDir, 'examples'),
        path.join(projectRoot, 'examples'),
        path.resolve(projectRoot, '..', 'examples', 'lua')
    ]);
}

// Mirrors resolveExamplesRoots(), but for the Python lesson library (examples/python next to examples/lua).
function resolvePythonExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-python')] : []),
        path.join(runtimeDir, 'examples-python'),
        path.join(projectRoot, 'examples-python'),
        path.resolve(projectRoot, '..', 'examples', 'python')
    ]);
}

// Programs for Pioneer Mini 2 (pioneer_sdk2): the book's onboard examples.
function resolvePythonSdk2ExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-python-sdk2')] : []),
        path.join(runtimeDir, 'examples-python-sdk2'),
        path.join(projectRoot, 'examples-python-sdk2'),
        path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_sdk2'),
        path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_rknn')
    ]);
}

// Block programs (Blockly workspace JSON) for the block editor: examples-blocks/<group>/<name>.json.
function resolveBlocksExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-blocks')] : []),
        path.join(runtimeDir, 'examples-blocks'),
        path.join(projectRoot, 'examples-blocks')
    ]);
}

// Projects of Pioneer Bricks (Blockly XML) for the Mini 2 block editor: examples-blocks-mini2/<group>/<name>.xml.
function resolveBricksExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-blocks-mini2')] : []),
        path.join(runtimeDir, 'examples-blocks-mini2'),
        path.join(projectRoot, 'examples-blocks-mini2')
    ]);
}

// ROS 2 programs (rclpy + gs_core) are part of SDK2: listed in the SDK2 examples under the virtual group `ros2/`.
// A missing or empty folder simply adds nothing.
function resolvePythonRos2ExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-python-ros2')] : []),
        path.join(runtimeDir, 'examples-python-ros2'),
        path.join(projectRoot, 'examples-python-ros2'),
        path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'ros2')
    ]);
}

const ROS2_EXAMPLES_GROUP = 'ros2/';

// Swarm Kit programs (pioneer_swarm) are part of SDK2 too: the virtual group `swarm/` of the SDK2 examples.
function resolvePythonSwarmExamplesRoots(): string[] {
    return dedupeExistingPaths([
        ...(resourcesDir ? [path.join(resourcesDir, 'examples-python-swarm')] : []),
        path.join(runtimeDir, 'examples-python-swarm'),
        path.join(projectRoot, 'examples-python-swarm'),
        path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'swarm')
    ]);
}

const SWARM_EXAMPLES_GROUP = 'swarm/';

type ExamplesSet = ScriptLanguage | 'python-sdk2' | 'blocks' | 'blocks-bricks';

function parseExamplesSet(value: unknown): ExamplesSet {
    return value === 'python' || value === 'python-sdk2' || value === 'blocks' || value === 'blocks-bricks' ? value : 'lua';
}

function examplesExtension(lang: ExamplesSet): string {
    if (lang === 'lua') return 'lua';
    if (lang === 'blocks-bricks') return 'xml';
    return lang === 'blocks' ? 'json' : 'py';
}

function examplesRootsFor(lang: ExamplesSet, luaRoots: string[], pythonRoots: string[]): string[] {
    if (lang === 'python-sdk2') return resolvePythonSdk2ExamplesRoots();
    if (lang === 'blocks') return resolveBlocksExamplesRoots();
    if (lang === 'blocks-bricks') return resolveBricksExamplesRoots();
    return lang === 'python' ? pythonRoots : luaRoots;
}

function resolveAutopilotParametersPath(): string {
    return path.join(projectRoot, 'pio-classic-newopt-stable-1.6.7178-1.properties');
}

// Внешний Python-мост высокочастотен по самой своей природе, причём с ОБЕИХ сторон:
//   * вкладка браузера опрашивает /events и /state каждые 100-250мс
//     (public/modules/python/external-bridge.ts) — это до ~20 запросов/сек на одну
//     привязку дрона;
//   * внешний скрипт/IDLE шлёт команды через POST /event потоком (go_to_local_point в
//     цикле, set_manual_speed, led_control).
// Оба потока идут с одного и того же локального IP, то есть делят один счётчик лимитера.
// Общий лимит 30/60с такой трафик выедает примерно за полторы секунды, после чего сервер
// начинает отвечать 429 уже на всё, включая приём команд. При этом и Python-hook
// (python_bridge/pioneer_browser_bridge_runtime.py глушит любые HTTP-ошибки), и браузерный
// поллинг (тихий catch) ошибки не показывают — снаружи это выглядит как «дрон не реагирует,
// и нигде нет ни одной ошибки». Поэтому весь префикс моста выведен из-под общего лимитера и
// получает собственный, кратно более щедрый (но всё ещё конечный) лимит.
export const EXTERNAL_BRIDGE_ROUTE_PREFIX = '/api/external-python-bridge';

// Основной rate-limit на чувствительные API: MAVLink-мост, запись
// параметров автопилота. Не защищает от целенаправленной атаки, но резко снижает ущерб
// от автоматического перебора/скана и от одного случайного скрипта, заваливающего сервер
// запросами. Порог настраивается через RATE_LIMIT_MAX (запросов за RATE_LIMIT_WINDOW_MS).
export function createSensitiveRouteLimiter() {
    return rateLimit({
        windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
        limit: Number(process.env.RATE_LIMIT_MAX ?? 30),
        standardHeaders: true,
        legacyHeaders: false,
        // req.path не включает префикс монтирования ('/api'), поэтому сравниваем полный
        // путь через baseUrl + path — иначе EXTERNAL_BRIDGE_ROUTE_PREFIX (полный путь с
        // /api) не совпал бы никогда и skip не сработал бы ни разу.
        skip: (req) => `${req.baseUrl}${req.path}`.startsWith(EXTERNAL_BRIDGE_ROUTE_PREFIX),
        message: { ok: false, error: 'Слишком много запросов. Подождите немного и попробуйте снова.' }
    });
}

// Отдельный лимит для внешнего Python-моста — см. комментарий у
// EXTERNAL_BRIDGE_ROUTE_PREFIX. 6000/60с (=100/сек) с запасом покрывает наблюдаемые
// ~20 запросов/сек на привязку дрона плюс поток команд от внешнего скрипта, но всё ещё
// ограничивает настоящий флуд. Настраивается отдельными переменными окружения, чтобы
// не трогать общий RATE_LIMIT_MAX.
export function createExternalBridgeLimiter() {
    return rateLimit({
        windowMs: Number(process.env.BRIDGE_RATE_LIMIT_WINDOW_MS ?? 60_000),
        limit: Number(process.env.BRIDGE_RATE_LIMIT_MAX ?? 6000),
        standardHeaders: true,
        legacyHeaders: false,
        message: { ok: false, error: 'Слишком много запросов к внешнему мосту. Подождите немного и попробуйте снова.' }
    });
}

function resolveLocalFeatures(options: StartServerOptions, packaged: boolean) {
    const development = options.serveStaticUi === false && options.vitePort !== undefined;
    return {
        vitePort: development ? options.vitePort : undefined,
        bridgesEnabled: development || packaged || process.env.LOCAL_BRIDGES_ENABLED === '1',
        autopilotWritable: isAutopilotSourceWritable(process.env, { distBuild: isDistBuild, packaged, development })
    };
}

async function configureApp(app: express.Express, options: StartServerOptions, packagedRuntime: boolean, local: ReturnType<typeof resolveLocalFeatures>): Promise<AccountStore> {
    const vitePort = options.vitePort ?? 3001;
    const demoDirectory = options.localDemoDirectory;
    const publicPath = demoDirectory ? path.join(projectRoot, 'dist', 'local-demo-ui') : resolvePublicPath();
    const luaExamplesRoots = resolveExamplesRoots();
    const pythonExamplesRoots = resolvePythonExamplesRoots();
    const autopilotParametersPath = resolveAutopilotParametersPath();
    const shouldServeStaticUi = options.serveStaticUi ?? (isDistBuild || packagedRuntime);

    // The published service is reached through the host's loopback reverse proxy.
    // Direct and demo servers keep the socket address unless explicitly configured.
    const proxyHops = process.env.TRUST_PROXY_HOPS;
    const published = !demoDirectory && process.env.PIONEER_PREBUILT === '1';
    app.set('trust proxy', proxyHops === undefined ? (published ? 'loopback' : false) : Number(proxyHops));
    if (demoDirectory) app.use('/api', requireLocalAccess({ enabled: true, vitePort: local.vitePort, disabledError: '' }));
    app.use(['/api/mavlink-bridge', EXTERNAL_BRIDGE_ROUTE_PREFIX], requireLocalAccess({
        enabled: local.bridgesEnabled,
        vitePort: local.vitePort,
        disabledError: 'Мост доступен только при локальном запуске симулятора.'
    }));

    const allowedOrigins = process.env.CORS_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean);
    if (allowedOrigins?.length) app.use(cors({ origin: allowedOrigins }));
    const parseJson = express.json({ limit: '10mb' });
    // Messaging authenticates first and has route-specific limits for program and image attachments.
    app.use((req, res, next) => /^\/api\/messages(?:\/|$)/i.test(req.path) ? next() : parseJson(req, res, next));
    // Accounts have their own limiter on the login routes; the shared /api limiter below would throttle progress sync.
    const storageEnv = demoDirectory ? {} : process.env;
    const accountsFile = demoDirectory ? path.join(demoDirectory, 'accounts.json') : resolveAccountsFile(projectRoot);
    const accountStore = new AccountStore(accountsFile, storageEnv, demoDirectory ? { promoteLegacyTeacher: false } : undefined);
    const attempts = new AttemptLog(resolveAttemptsFile(accountsFile, storageEnv));
    if (demoDirectory) {
        const { seedLocalDemo } = await import('./server/local-demo-data.js');
        await seedLocalDemo(accountStore, attempts);
    } else {
        await ensureTeacher(accountStore);
    }
    const demoMode = demoDirectory ? (local.vitePort ? 'dev_demo' : 'demo') : undefined;
    const lessonSitemap = path.join(shouldServeStaticUi ? publicPath : path.join(projectRoot, 'static'), 'sitemap-lessons.xml');
    const guestSessions = new GuestSessions(path.join(path.dirname(accountsFile), 'guest-sessions'), undefined, guestLessonPaths(lessonSitemap));
    registerAccountRoutes(app, accountStore, attempts, new MetricsLog(resolveMetricsFile(accountsFile, storageEnv)), undefined, demoMode, guestSessions);
    app.use('/api', createSensitiveRouteLimiter());
    app.use(EXTERNAL_BRIDGE_ROUTE_PREFIX, createExternalBridgeLimiter());

    // `lang` picks which lesson library (and file extension) to search; the
    // editor sends the language it currently has selected, so switching to
    // Python never offers a Lua script and vice versa. Defaults to Lua for
    // callers that predate this parameter.
    app.get('/api/files', async (req: express.Request, res: express.Response) => {
        const lang = parseExamplesSet(req.query.lang);
        const roots = examplesRootsFor(lang, luaExamplesRoots, pythonExamplesRoots);
        const extension = examplesExtension(lang);
        console.log(`Listing ${lang} files in:`, roots.join(', '));

        try {
            const seen = new Set<string>();
            const allFiles: string[] = [];
            for (const root of roots) {
                const files = await glob(`**/*.${extension}`, { cwd: root, nodir: true });
                for (const filePath of files) {
                    const normalized = filePath.replace(/\\/g, '/');
                    // Earlier roots (this project's own examples/) win on a name collision.
                    if (seen.has(normalized) || isBoardOnlyExample(lang, normalized)) continue;
                    seen.add(normalized);
                    allFiles.push(normalized);
                }
            }
            if (lang === 'python-sdk2') {
                for (const root of resolvePythonRos2ExamplesRoots()) {
                    const files = await glob('**/*.py', { cwd: root, nodir: true });
                    for (const filePath of files) {
                        const virtual = ROS2_EXAMPLES_GROUP + filePath.replace(/\\/g, '/');
                        if (seen.has(virtual) || isBoardOnlyExample(lang, virtual)) continue;
                        seen.add(virtual);
                        allFiles.push(virtual);
                    }
                }
            }
            if (lang === 'python-sdk2') {
                for (const root of resolvePythonSwarmExamplesRoots()) {
                    const files = await glob('**/*.py', { cwd: root, nodir: true });
                    for (const filePath of files) {
                        const virtual = SWARM_EXAMPLES_GROUP + filePath.replace(/\\/g, '/');
                        if (seen.has(virtual) || isBoardOnlyExample(lang, virtual)) continue;
                        seen.add(virtual);
                        allFiles.push(virtual);
                    }
                }
            }
            allFiles.sort((a, b) => a.localeCompare(b));
            rememberPublishedExamples(lang, seen);
            res.set('Cache-Control', 'private, max-age=60').json(allFiles);
        } catch (error) {
            console.error('Glob error:', error);
            res.status(500).json({ error: 'Failed to list files' });
        }
    });

    app.get('/api/file-content', async (req: express.Request, res: express.Response) => {
        const relativePath = req.query.path;
        if (typeof relativePath !== 'string' || !relativePath) {
            return res.status(400).json({ error: 'Path required' });
        }
        const lang = parseExamplesSet(req.query.lang);
        if (isBoardOnlyExample(lang, relativePath)) return res.status(404).json({ error: 'File not found' });
        const isRos2Example = lang === 'python-sdk2' && relativePath.startsWith(ROS2_EXAMPLES_GROUP);
        const isSwarmExample = lang === 'python-sdk2' && relativePath.startsWith(SWARM_EXAMPLES_GROUP);
        const roots = isSwarmExample ? resolvePythonSwarmExamplesRoots()
            : isRos2Example ? resolvePythonRos2ExamplesRoots() : examplesRootsFor(lang, luaExamplesRoots, pythonExamplesRoots);
        const rootRelativePath = isSwarmExample ? relativePath.slice(SWARM_EXAMPLES_GROUP.length)
            : isRos2Example ? relativePath.slice(ROS2_EXAMPLES_GROUP.length) : relativePath;

        try {
            const content = await readExampleFile(roots, rootRelativePath, examplesExtension(lang), lang);
            if (content !== undefined) return res.json({ content });
        } catch (error) {
            console.error('Failed to read file content:', error);
            return res.status(500).json({ error: 'Failed to read file' });
        }

        return res.status(404).json({ error: 'File not found' });
    });

    registerAutopilotSourceRoutes(app, {
        filePath: autopilotParametersPath,
        writable: local.autopilotWritable,
        vitePort: local.vitePort
    });
    if (local.bridgesEnabled) {
        registerExternalPythonBridgeRoutes(app);
        registerMavlinkBridgeRoutes(app);
    }

    if (shouldServeStaticUi) {
        console.log(`Serving static files from: ${publicPath}`);
        // Older links to the development courtyard now open the regular simulator.
        app.get('/pedestrians.html', (_req, res) => res.redirect(302, '/'));
        // Готовые .br/.gz из сборки, если браузер умеет сжатие; хэшированные файлы кэшируются на год.
        app.use(precompressedStatic(publicPath));
        app.use(express.static(publicPath, { setHeaders: (res, file) => staticHeaders(res, file, publicPath) }));
        // Файл сборки, которого нет (вкладка со старой версией просит удалённый чанк), — это 404, а не страница приложения:
        // иначе браузер получает HTML вместо скрипта и ошибка выглядит как сбой синтаксиса или MIME-типа.
        app.get(/^\/(?:assets|vendor|fonts)\/.*/, (_req: express.Request, res: express.Response) => { res.status(404).type('text').send('Not found'); });
        app.get(/^\/(?!api).*/, (_req: express.Request, res: express.Response) => {
            res.sendFile(path.join(publicPath, 'index.html'));
        });
    } else {
        app.get('/', (_req: express.Request, res: express.Response) => {
            res.redirect(302, `http://${options.host ?? 'localhost'}:${vitePort}/`);
        });
    }

    // Last-resort safety net, registered after every route. Express 5 (unlike
    // Express 4) already forwards a rejected promise from an async handler to
    // `next(err)` on its own, and a synchronous throw has always been caught
    // by Express's router — so nothing upstream needs an explicit wrapper for
    // that to work. This middleware does not replace the more specific
    // local try/catch error handling already present in individual routes
    // (e.g. /api/autopilot-parameters); it only catches whatever slips past
    // those, so one bad request can't crash the whole (unauthenticated,
    // publicly reachable) process.
    const handleUnhandledError: express.ErrorRequestHandler = (err, _req, res, next) => {
        if (res.headersSent) {
            next(err);
            return;
        }
        console.error('Unhandled error while processing request:', err);
        res.status(500).json({ ok: false, error: 'Internal server error.' });
    };
    app.use(handleUnhandledError);
    return accountStore;
}

export async function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
    const packagedRuntime = options.packaged ?? (Boolean(processWithPackaging.pkg) || Boolean(resourcesDir));
    const defaultPort = isDistBuild || packagedRuntime ? 1234 : 3000;
    const port = options.port ?? Number(process.env.PORT ?? defaultPort);
    const local = resolveLocalFeatures(options, packagedRuntime);
    const localFeaturesEnabled = local.bridgesEnabled || local.autopilotWritable;
    const host = options.host ?? (localFeaturesEnabled || options.localDemoDirectory ? '127.0.0.1' : undefined);
    if (options.localDemoDirectory && host !== '127.0.0.1' && host !== '::1') throw new Error('Демонстрационные кабинеты требуют локального адреса.');
    const app = express();
    let ready = false;
    app.use((_req, res, next) => {
        if (ready) next();
        else res.set('Retry-After', '1').status(503).send('Симулятор запускается.');
    });

    const server = await new Promise<Server>((resolve, reject) => {
        const listeningServer = createServer(app);
        listeningServer.once('error', reject);
        listeningServer.once('listening', () => {
            listeningServer.off('error', reject);
            resolve(listeningServer);
        });
        listeningServer.listen(port, host);
    });

    let accounts: AccountStore;
    try {
        accounts = await configureApp(app, options, packagedRuntime, local);
        ready = true;
    } catch (error) {
        await new Promise<void>(resolve => server.close(() => resolve()));
        throw error;
    }
    const addressInfo = server.address();
    const actualPort = typeof addressInfo === 'object' && addressInfo ? addressInfo.port : port;
    const urlHost = host?.includes(':') ? `[${host}]` : (host ?? 'localhost');
    const url = `http://${urlHost}:${actualPort}`;
    console.log(`Server running at ${url}`);

    return {
        app,
        port: actualPort,
        url,
        close: async () => {
            stopAllMavlinkBridges();
            await new Promise<void>((resolve, reject) => {
                server.close((error) => error ? reject(error) : resolve());
            });
            await accounts.flushPending();
        }
    };
}

const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === currentFilePath;

if (startedDirectly) {
    startServer().catch((error) => {
        console.error('Failed to start server:', error);
        process.exit(1);
    });
}
