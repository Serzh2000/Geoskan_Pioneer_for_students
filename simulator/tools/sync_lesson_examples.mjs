/**
 * The Lua and Python lesson libraries that /api/files serves live outside
 * this project (as siblings of `simulator/` in the repository:
 * `../examples/lua` and `../examples/python`). A deploy that only ships the
 * `simulator/` folder never sees them, and the file browser falls back
 * to this project's own tiny bundled `examples/` set.
 *
 * Run this before packaging a deploy to vendor a fresh copy of both
 * libraries into `simulator/examples/` and `simulator/examples-python/`,
 * which server.ts already checks first. It is a no-op (with a warning) when
 * run somewhere the source folders aren't checked out, e.g. a CI job that
 * only clones this subfolder - the previously vendored copies are left as-is.
 *
 * This only ever adds/overwrites files that exist in the source lesson
 * library; it never deletes. `examples/` also holds a couple of files that
 * are unique to this project (not part of the lesson library), and a lesson
 * removed from the source since the last sync would otherwise vanish from
 * here too - the trade-off is a stale copy can outlive its source.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The deployment archive contains simulator/ alone. Ship the same PDF blob as book/main.pdf
// in Vite's static directory so the course picker also works in an offline installation.
const book = path.resolve(projectRoot, '..', 'book', 'main.pdf');
const bundledBook = path.join(projectRoot, 'static', 'book', 'main.pdf');
if (fs.existsSync(book)) {
    fs.mkdirSync(path.dirname(bundledBook), { recursive: true });
    fs.copyFileSync(book, bundledBook);
} else if (!fs.existsSync(bundledBook)) {
    throw new Error('Missing textbook: expected book/main.pdf or simulator/static/book/main.pdf');
}

const targets = [
    {
        label: 'Lua examples',
        source: path.resolve(projectRoot, '..', 'examples', 'lua'),
        dest: path.join(projectRoot, 'examples')
    },
    {
        label: 'Python examples',
        source: path.resolve(projectRoot, '..', 'examples', 'python'),
        dest: path.join(projectRoot, 'examples-python'),
        // The browser lesson ships its own fixed-image MediaPipe exercise.
        // The book retains the original hardware walkthrough at the same relative path.
        filter: (src) => path.relative(path.resolve(projectRoot, '..', 'examples', 'python'), src)
            !== path.join('PioneerHumanTracking', 'human-tracking.py')
    },
    {
        label: 'Pioneer Mini 2 examples (pioneer_sdk2)',
        source: path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_sdk2'),
        dest: path.join(projectRoot, 'examples-python-sdk2')
    },
    {
        // Нейросети на борту Мини 2 лежат в той же папке примеров, что и pioneer_sdk2.
        label: 'Pioneer Mini 2 neural-network examples (pioneer_rknn)',
        source: path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'pioneer_rknn'),
        dest: path.join(projectRoot, 'examples-python-sdk2'),
        // board-only: примеры, которые в браузере не запустить (потоки с очередями, torch, своя модель) - они только в книге.
        filter: (src) => !src.split(path.sep).includes('board-only')
    },
    {
        // ROS 2 (rclpy + gs_core) для Мини 2 и Базового с Radxa: плоская папка примеров.
        label: 'ROS 2 examples (rclpy, gs_core)',
        source: path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'ros2'),
        dest: path.join(projectRoot, 'examples-python-ros2')
    },
    {
        // Swarm Kit (pioneer_swarm) для Мини 2 и Базового с Radxa: плоская папка примеров; ведущий/ведомый - отдельными файлами.
        label: 'Swarm Kit examples (pioneer_swarm)',
        source: path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'swarm'),
        dest: path.join(projectRoot, 'examples-python-swarm')
    },
    {
        // Проекты Pioneer Bricks (Blockly XML) для редактора блоков Мини 2; Python к ним строит сам редактор.
        label: 'Pioneer Bricks projects (Mini 2 block editor)',
        source: path.resolve(projectRoot, '..', 'examples', 'python-onboard', 'bricks'),
        dest: path.join(projectRoot, 'examples-blocks-mini2', 'bricks'),
        filter: (src) => fs.statSync(src).isDirectory() ? path.basename(src) !== 'python' : src.endsWith('.xml')
    }
];

for (const { label, source, dest, filter } of targets) {
    if (!fs.existsSync(source)) {
        console.warn(`[sync-examples] Skipping ${label}: source not found at ${source}`);
        continue;
    }

    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(source, dest, { recursive: true, ...(filter ? { filter } : {}) });
    console.log(`[sync-examples] Copied ${label}: ${source} -> ${dest}`);
}
