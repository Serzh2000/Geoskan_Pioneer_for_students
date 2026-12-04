import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { once } from 'node:events';

const host = '127.0.0.1';
const port = 3014;
const localDemoDirectory = fileURLToPath(new URL('../data/local-demo/', import.meta.url));

async function runDemo() {
    const { startServer } = await import('../dist/server.js');
    const server = await startServer({ host, port, serveStaticUi: true, localDemoDirectory });
    console.log(`Ученик: ${server.url}/?demo=student\nУчитель: ${server.url}/?demo=teacher\nАдминистратор: ${server.url}/?demo=admin`);
    let stopping = false;
    async function stop() {
        if (stopping) return;
        stopping = true;
        try {
            await server.close();
        } catch (error) {
            console.error('Не удалось остановить локальное демо.', error);
            process.exitCode = 1;
        }
    }
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
}

try {
    if (process.argv.includes('--check-port')) {
        // Check before Vite replaces the public assets of another running demo.
        const probe = createServer();
        probe.listen(port, host);
        await once(probe, 'listening');
        await new Promise(resolve => probe.close(resolve));
    } else {
        await runDemo();
    }
} catch (error) {
    if (error.code === 'EADDRINUSE') {
        console.error(`Не удалось запустить локальное демо. Адрес ${host}:${port} уже занят.`);
    } else {
        console.error('Не удалось запустить локальное демо.', error);
    }
    process.exitCode = 1;
}
