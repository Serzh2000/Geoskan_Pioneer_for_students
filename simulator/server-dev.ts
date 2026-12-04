import { startServer } from './server.js';
import { fileURLToPath } from 'node:url';
import { developmentDemoDirectory } from './server/local-demo-data.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

startServer({
    port: 3010,
    host: '127.0.0.1',
    vitePort: 3011,
    localDemoDirectory: developmentDemoDirectory(projectRoot, process.env),
    packaged: false,
    serveStaticUi: false
}).catch((error) => {
    console.error('Failed to start dev server:', error);
    process.exit(1);
});
