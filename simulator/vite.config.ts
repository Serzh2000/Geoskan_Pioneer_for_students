import fs from 'node:fs';
import { createRequire } from 'node:module';
import { glob } from 'glob';
import { defineConfig, type Plugin } from 'vite';
import path from 'path';
import { blocklyMediaPath } from './public/modules/editor/blockly/media-path.js';
import { isBoardOnlyExample } from './server/example-catalog.js';
import { cityPedestrianAssets } from './tools/city-people/vite-assets.js';
import { petersburgTiles } from './tools/petersburg/vite-tiles.js';

const htmlIncludePattern = /<!--\s*@include\s+(.+?)\s*-->/g;

function resolveHtmlIncludes(source: string, currentFile: string, chain = new Set<string>()): string {
  return source.replace(htmlIncludePattern, (_match, includePath) => {
    const resolvedPath = path.resolve(path.dirname(currentFile), String(includePath).trim());

    if (chain.has(resolvedPath)) {
      throw new Error(`Recursive HTML include detected: ${resolvedPath}`);
    }
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`HTML include not found: ${resolvedPath}`);
    }

    const nextChain = new Set(chain);
    nextChain.add(resolvedPath);
    const included = fs.readFileSync(resolvedPath, 'utf8');
    return resolveHtmlIncludes(included, resolvedPath, nextChain);
  });
}

function htmlIncludesPlugin(rootDir: string): Plugin {
  const fragmentsDir = path.resolve(rootDir, 'fragments');
  const indexFile = path.resolve(rootDir, 'index.html');

  return {
    name: 'html-includes',
    transformIndexHtml(html) {
      return resolveHtmlIncludes(html, indexFile);
    },
    handleHotUpdate(ctx) {
      if (ctx.file.startsWith(fragmentsDir) && ctx.file.endsWith('.html')) {
        ctx.server.ws.send({ type: 'full-reload' });
      }
    }
  };
}

function blocklyMediaPlugin(projectRoot: string): Plugin {
  const packageDir = path.dirname(createRequire(path.join(projectRoot, 'package.json')).resolve('blockly'));
  const { version } = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as { version: string };
  const directory = path.join(packageDir, 'media');
  const extensions: Record<string, string> = {
    '.cur': 'image/x-icon', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml'
  };
  const assets = new Map(fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && Object.hasOwn(extensions, path.extname(entry.name)))
    .map(entry => [blocklyMediaPath(version) + entry.name, {
      source: fs.readFileSync(path.join(directory, entry.name)),
      mime: extensions[path.extname(entry.name)]
    }]));
  return {
    name: 'blockly-media',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const asset = assets.get((req.url ?? '').split('?')[0]);
        if (!asset || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        res.setHeader('Content-Type', asset.mime);
        res.setHeader('Content-Length', asset.source.length);
        res.end(req.method === 'HEAD' ? undefined : asset.source);
      });
    },
    generateBundle() {
      for (const [url, { source }] of assets) this.emitFile({ type: 'asset', fileName: url.slice(1), source });
    }
  };
}

/*
 * The editor's example list and file contents come from /api/files and /api/file-content, which server.ts answers.
 * With only `vite` running (no API server on :3010) those calls failed and the list said "Нет связи". The dev server
 * answers the two itself, from the same folders server.ts reads, so examples work with Vite alone; when the API
 * server is up the answers are identical. Keep the folder lists in step with resolveExamplesRoots() in server.ts.
 */
function examplesApiPlugin(projectRoot: string): Plugin {
  const existing = (candidates: string[]) => [...new Set(candidates.map((candidate) => path.resolve(candidate)))].filter((candidate) => fs.existsSync(candidate));
  const rootsFor = (lang: string) =>
    lang === 'blocks'
      ? existing([path.join(projectRoot, 'examples-blocks')])
      : lang === 'blocks-bricks'
      ? existing([path.join(projectRoot, 'examples-blocks-mini2')])
      : lang === 'python-sdk2'
      ? existing([path.join(projectRoot, 'examples-python-sdk2'), path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_sdk2'), path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_rknn')])
      : lang === 'python'
        ? existing([path.join(projectRoot, 'examples-python'), path.resolve(projectRoot, '..', 'examples', 'python')])
        : existing([path.join(projectRoot, 'examples'), path.resolve(projectRoot, '..', 'examples', 'lua')]);
  // Virtual groups of the SDK2 examples (server.ts: ROS 2 and Swarm Kit programs live in their own folders).
  const virtualGroups: Record<string, string[]> = {
    'ros2/': existing([path.join(projectRoot, 'examples-python-ros2'), path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'ros2')]),
    'swarm/': existing([path.join(projectRoot, 'examples-python-swarm'), path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'swarm')])
  };
  const sendJson = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'examples-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (req.method !== 'GET' || (url.pathname !== '/api/files' && url.pathname !== '/api/file-content')) return next();
        const requested = url.searchParams.get('lang');
        const lang = requested === 'python' || requested === 'python-sdk2' || requested === 'blocks' || requested === 'blocks-bricks' ? requested : 'lua';
        const roots = rootsFor(lang);
        try {
          if (url.pathname === '/api/files') {
            const seen = new Set<string>();
            const files: string[] = [];
            for (const root of roots) {
              for (const file of await glob(`**/*.${lang === 'lua' ? 'lua' : lang === 'blocks' ? 'json' : lang === 'blocks-bricks' ? 'xml' : 'py'}`, { cwd: root, nodir: true })) {
                const normalized = file.split('\\').join('/');
                if (!seen.has(normalized) && !isBoardOnlyExample(lang, normalized)) {
                  seen.add(normalized);
                  files.push(normalized);
                }
              }
            }
            if (lang === 'python-sdk2') {
              for (const [group, groupRoots] of Object.entries(virtualGroups)) {
                for (const root of groupRoots) {
                  for (const file of await glob('**/*.py', { cwd: root, nodir: true })) {
                    const virtual = group + file.split('\\').join('/');
                    if (!seen.has(virtual) && !isBoardOnlyExample(lang, virtual)) {
                      seen.add(virtual);
                      files.push(virtual);
                    }
                  }
                }
              }
            }
            return sendJson(res, 200, files.sort((a, b) => a.localeCompare(b)));
          }
          const relative = url.searchParams.get('path');
          if (!relative) return sendJson(res, 400, { error: 'Path required' });
          if (isBoardOnlyExample(lang, relative)) return sendJson(res, 404, { error: 'File not found' });
          const group = lang === 'python-sdk2' ? Object.keys(virtualGroups).find((prefix) => relative.startsWith(prefix)) : undefined;
          const contentRoots = group ? virtualGroups[group] : roots;
          const contentPath = group ? relative.slice(group.length) : relative;
          for (const root of contentRoots) {
            const file = path.resolve(root, contentPath);
            // A path that climbs out of the examples folder is never served.
            if (file !== root && !file.startsWith(root + path.sep)) continue;
            if (fs.existsSync(file) && fs.statSync(file).isFile()) return sendJson(res, 200, { content: fs.readFileSync(file, 'utf8') });
          }
          return sendJson(res, 404, { error: 'File not found' });
        } catch (error) {
          console.error('[examples-api]', error);
          return sendJson(res, 500, { error: 'Failed to read examples' });
        }
      });
    }
  };
}

export default defineConfig({
  root: 'public',
  // Файлы, которые попадают в сборку как есть (robots.txt, sitemap.xml, значок, картинка превью, Pyodide).
  // Папка public здесь корень приложения, поэтому свою статику держим отдельно.
  publicDir: path.resolve(__dirname, 'static'),
  plugins: [htmlIncludesPlugin(path.resolve(__dirname, 'public')), blocklyMediaPlugin(__dirname), examplesApiPlugin(__dirname), cityPedestrianAssets(__dirname), petersburgTiles(__dirname)],
  build: {
    outDir: '../dist/public',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: { simulator: path.resolve(__dirname, 'public/index.html'), kudrovo: path.resolve(__dirname, 'public/kudrovo.html'),
        pedestrians: path.resolve(__dirname, 'public/pedestrians.html'),
        people: path.resolve(__dirname, 'public/modules/world/people-preview.html'),
        'guest-lessons': path.resolve(__dirname, 'public/guest-lessons.js') },
      output: {
        entryFileNames: chunk => chunk.name === 'guest-lessons' ? 'guest-lessons.js' : 'assets/[name]-[hash].js',
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/three/')) return 'vendor-three';
          if (id.includes('/monaco-editor/')) return 'vendor-monaco';
          if (id.includes('/blockly/')) return 'vendor-blockly';
          if (id.includes('/fengari-web/') || id.includes('/fengari/')) return 'vendor-fengari';
          return 'vendor';
        }
      }
    }
  },
  server: {
    host: '127.0.0.1',
    port: 3011,
    strictPort: true,
    // Only web assets and their dependencies belong to the development file server.
    // Account data and message attachments live outside these directories.
    fs: { allow: ['public', 'static', 'node_modules', 'examples-python/exercises/grader.py'].map(entry => path.resolve(__dirname, entry)) },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3010',
        changeOrigin: true
      },
      '/api-docs': {
        target: 'http://127.0.0.1:3010',
        changeOrigin: true
      }
    }
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './public'),
      'three$': path.resolve(__dirname, './node_modules/three/build/three.module.js'),
      'three': path.resolve(__dirname, './node_modules/three')
    }
  },
  optimizeDeps: {
    include: ['three', 'fengari-web']
  }
});
