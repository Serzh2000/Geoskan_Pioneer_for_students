import * as THREE from 'three';
import { tablerIcon, type TablerIconName } from '../ui/icons/tabler.js';
import { renderWithoutEditorOverlays } from '../scene/core/editor-overlays.js';
import { scanMarkers, type ProjectedMarker } from '../python/marker-detection.js';
import { MARKER_DICTIONARIES } from '../environment/obstacles/marker-dictionaries.js';
import { hasRadxaModule, radxaCameraOf } from '../drone-model/radxa-module.js';
import { updateLandscapeRange } from '../scene/core/quality.js';
import { createBottomCamera } from '../drone-model/camera-specs.js';

/*
 * Small picture-in-picture windows in the viewport showing what the current
 * drone's cameras see: the front camera (fpv_camera at the ESP32 lens - the
 * very frame Camera.get_frame()/cv2 get in Python) and a camera looking
 * straight down from under the drone, where the optical-flow sensor looks.
 *
 * The downward window also marks the ArUco/AprilTag markers it sees, the way cv2.aruco draws a detection: the outline,
 * the marker's own axes (X red, Y green, Z blue), its number and dictionary, and where it is relative to the camera.
 *
 * They are drawn into the main canvas with the scissor test right after the
 * main view (no second WebGL context), reusing the shadow maps the main pass
 * just rendered. The windows' bodies are transparent holes in the DOM that
 * mark where to draw.
 */

type ViewId = 'front' | 'bottom';

const VIEWS: Record<ViewId, { title: string; hint: string; icon: TablerIconName }> = {
    front: {
        title: 'Передняя камера',
        hint: 'Камера модуля ESP32: этот кадр получают Camera.get_frame() и cv2 в Python',
        icon: 'video'
    },
    bottom: {
        title: 'Нижняя камера',
        hint: 'Смотрит прямо вниз, туда же, куда датчик оптического потока',
        icon: 'camera-down'
    }
};
const ORDER: ViewId[] = ['front', 'bottom'];
const STORAGE_KEY = 'geoskan_camera_views_v1';
const BOTTOM_CAMERA_NAME = 'bottom_camera';
const SKY_COLOR = 0xaebdc8;

/** Windows that mark the markers they see. */
const MARKER_VIEWS: ReadonlySet<ViewId> = new Set<ViewId>(['bottom']);
/** Width of the virtual camera frame the detection thresholds (minimum marker size) are expressed in, like a real frame. */
const DETECTION_FRAME_WIDTH = 640;
/** The scene is walked for marker sheets at most this often; the sheets themselves are read fresh every frame. */
const SHEET_LIST_MAX_AGE_MS = 400;
/** Whether a marker is hidden changes slowly; the outline itself is reprojected every frame. */
const OCCLUSION_MAX_AGE_MS = 250;

const open: Record<ViewId, boolean> = { front: false, bottom: false };
// Окно, которое перетащили, стоит там, куда его поставили: левый верхний
// угол в пикселях от левого верхнего угла вьюпорта. null — окно в стопке
// под компасом.
type Position = { x: number; y: number };
const positions: Record<ViewId, Position | null> = { front: null, bottom: null };
let root: HTMLDivElement | null = null;
let dock: HTMLDivElement | null = null;
const slots = new Map<ViewId, HTMLElement>();
const clearColor = new THREE.Color();

function icon(name: TablerIconName, size = 15) {
    return tablerIcon(name).replace('width="24" height="24"', `width="${size}" height="${size}"`);
}

function loadState() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        for (const id of ORDER) {
            open[id] = saved[id] === true;
            const position = saved.positions?.[id];
            positions[id] = position && Number.isFinite(position.x) && Number.isFinite(position.y)
                ? { x: position.x, y: position.y }
                : null;
        }
    } catch {
        // Private mode or blocked storage: start with the windows closed.
    }
}

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...open, positions }));
    } catch {
        // Not critical - the windows just will not be remembered.
    }
}

// Окно внутри вьюпорта целиком: иначе его часть легла бы за край холста и
// там не нарисовалась.
function clampPosition(view: HTMLElement, position: Position): Position {
    if (!root) return position;
    const maxX = Math.max(0, root.clientWidth - view.offsetWidth);
    const maxY = Math.max(0, root.clientHeight - view.offsetHeight);
    return {
        x: Math.min(Math.max(0, position.x), maxX),
        y: Math.min(Math.max(0, position.y), maxY)
    };
}

function placeView(id: ViewId) {
    if (!root || !dock) return;
    const view = root.querySelector<HTMLElement>(`[data-view="${id}"]`);
    if (!view) return;
    const position = positions[id];
    if (!position) {
        view.classList.remove('is-floating');
        view.style.left = '';
        view.style.top = '';
        if (view.parentElement !== dock) dock.appendChild(view);
        return;
    }
    if (view.parentElement !== root) root.appendChild(view);
    view.classList.add('is-floating');
    const clamped = view.hidden ? position : clampPosition(view, position);
    view.style.left = `${clamped.x}px`;
    view.style.top = `${clamped.y}px`;
}

function render() {
    if (!root) return;
    for (const id of ORDER) {
        const view = root.querySelector<HTMLElement>(`[data-view="${id}"]`)!;
        view.hidden = !open[id];
        const toggle = root.querySelector<HTMLButtonElement>(`[data-toggle="${id}"]`)!;
        toggle.setAttribute('aria-pressed', String(open[id]));
        placeView(id);
    }
}

// Перетаскивание за заголовок; двойной щелчок по заголовку возвращает окно
// в стопку под компасом.
function installDragging(view: HTMLElement, id: ViewId) {
    const head = view.querySelector<HTMLElement>('.scene-camera-view__head')!;
    head.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || (event.target as HTMLElement).closest('button') || !root) return;
        event.preventDefault();
        const rootRect = root.getBoundingClientRect();
        const viewRect = view.getBoundingClientRect();
        const grab = { x: event.clientX - viewRect.left, y: event.clientY - viewRect.top };
        positions[id] = { x: viewRect.left - rootRect.left, y: viewRect.top - rootRect.top };
        placeView(id);
        view.classList.add('is-dragging');

        // Движение и отпускание — на window: указатель может уйти с
        // заголовка быстрее, чем окно за ним успеет, и тогда без захвата
        // окно «отпустило» бы мышь посреди перетаскивания.
        const move = (moveEvent: PointerEvent) => {
            const rect = root!.getBoundingClientRect();
            positions[id] = clampPosition(view, { x: moveEvent.clientX - rect.left - grab.x, y: moveEvent.clientY - rect.top - grab.y });
            placeView(id);
        };
        const stop = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            view.classList.remove('is-dragging');
            saveState();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
    });
    head.addEventListener('dblclick', (event) => {
        if ((event.target as HTMLElement).closest('button')) return;
        positions[id] = null;
        saveState();
        placeView(id);
    });
}

function setOpen(id: ViewId, value: boolean) {
    open[id] = value;
    saveState();
    render();
}

function ensureUi(host: HTMLElement) {
    // The textbook moves the live scene between hosts. A detached host still
    // owns its UI; recreating it every frame leaks windows and observers.
    if (root) {
        if (root.parentElement !== host) host.appendChild(root);
        return;
    }
    loadState();
    root = document.createElement('div');
    root.className = 'scene-camera-views';
    root.innerHTML = `
        <div class="scene-camera-views__dock">
        <div class="scene-camera-views__toggles" role="group" aria-label="Окна камер дрона">
            ${ORDER.map((id) => `<button type="button" class="scene-camera-views__toggle" data-toggle="${id}"
                aria-pressed="false" aria-label="${VIEWS[id].title}" title="${VIEWS[id].title}">${icon(VIEWS[id].icon, 16)}</button>`).join('')}
        </div>
        ${ORDER.map((id) => `
            <section class="scene-camera-view" data-view="${id}" aria-label="${VIEWS[id].title}" hidden>
                <header class="scene-camera-view__head" title="${VIEWS[id].hint}. Перетащите окно за заголовок; двойной щелчок вернёт его на место.">
                    <span class="scene-camera-view__icon" aria-hidden="true">${icon(VIEWS[id].icon, 14)}</span>
                    <span class="scene-camera-view__title">${VIEWS[id].title}</span>
                    ${id === 'front' ? `<button type="button" class="scene-camera-view__btn" data-fullscreen aria-label="Смотреть с этой камеры на весь экран" title="На весь экран (режим FPV)">${icon('maximize', 14)}</button>` : ''}
                    <button type="button" class="scene-camera-view__btn" data-close="${id}" aria-label="Закрыть окно «${VIEWS[id].title}»">${icon('x', 14)}</button>
                </header>
                <div class="scene-camera-view__body" data-slot="${id}"><span class="scene-camera-view__empty">Нет изображения</span>${MARKER_VIEWS.has(id)
                    ? '<svg class="scene-camera-view__ar" aria-hidden="true"></svg><div class="scene-camera-view__ar-info" aria-live="off"></div>' : ''}</div>
            </section>`).join('')}
        </div>`;
    root.addEventListener('click', (event) => {
        const target = event.target as HTMLElement;
        const toggle = target.closest<HTMLElement>('[data-toggle]');
        if (toggle) setOpen(toggle.dataset.toggle as ViewId, !open[toggle.dataset.toggle as ViewId]);
        const close = target.closest<HTMLElement>('[data-close]');
        if (close) setOpen(close.dataset.close as ViewId, false);
        if (target.closest('[data-fullscreen]')) (window as any).setCameraMode?.('fpv');
    });
    // Clicks on the windows are not clicks in the scene.
    root.addEventListener('pointerdown', (event) => event.stopPropagation());
    dock = root.querySelector<HTMLDivElement>('.scene-camera-views__dock');
    slots.clear();
    for (const id of ORDER) {
        slots.set(id, root.querySelector<HTMLElement>(`[data-slot="${id}"]`)!);
        installDragging(root.querySelector<HTMLElement>(`[data-view="${id}"]`)!, id);
    }
    host.appendChild(root);
    render();
    // Вьюпорт сузился (панель редактора, окно браузера) — окна остаются внутри.
    new ResizeObserver(() => ORDER.forEach(placeView)).observe(root);
}

const AXIS_COLORS = { x: '#ef4444', y: '#4ade80', z: '#60a5fa' } as const;
const OUTLINE = '#22d3ee';

const fmt = (value: number) => (value >= 0 ? '+' : '−') + Math.abs(value).toFixed(2);
const svgLine = (a: [number, number], b: [number, number], color: string, width = 2) =>
    `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;

/**
 * Draws what cv2.aruco would report over the window: for each marker the outline with its first corner marked, the
 * axes with their letters, the number next to it, and below the image the dictionary, number and position (tvec).
 */
function drawMarkers(slot: HTMLElement, markers: ProjectedMarker[], width: number, height: number, scale: number) {
    const svg = slot.querySelector<SVGSVGElement>('.scene-camera-view__ar');
    const info = slot.querySelector<HTMLElement>('.scene-camera-view__ar-info');
    if (!svg || !info) return;
    if (!markers.length) {
        if (svg.childElementCount) svg.replaceChildren();
        if (info.childElementCount) info.replaceChildren();
        return;
    }
    const px = (p: [number, number]): [number, number] => [p[0] * scale, p[1] * scale];
    let shapes = '';
    for (const marker of markers) {
        const corners = marker.corners.map(px);
        shapes += `<polygon points="${corners.map(c => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ')}" fill="rgba(34,211,238,.14)" stroke="${OUTLINE}" stroke-width="2" stroke-linejoin="round"/>`;
        shapes += `<rect x="${(corners[0][0] - 3).toFixed(1)}" y="${(corners[0][1] - 3).toFixed(1)}" width="6" height="6" fill="#ef4444"/>`;
        if (marker.axes) {
            const origin = px(marker.axes.origin);
            for (const axis of ['x', 'y', 'z'] as const) {
                const end = px(marker.axes[axis]);
                shapes += svgLine(origin, end, AXIS_COLORS[axis], 2.5);
                shapes += `<text x="${(end[0] + (end[0] >= origin[0] ? 4 : -10)).toFixed(1)}" y="${(end[1] + 4).toFixed(1)}" fill="${AXIS_COLORS[axis]}" class="scene-camera-view__ar-axis">${axis.toUpperCase()}</text>`;
            }
        }
        const top = Math.min(...corners.map(c => c[1])), left = Math.min(...corners.map(c => c[0]));
        shapes += `<text x="${Math.max(2, left).toFixed(1)}" y="${Math.max(11, top - 4).toFixed(1)}" class="scene-camera-view__ar-id">ID ${marker.id}</text>`;
    }
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.innerHTML = shapes;

    const lines = markers.slice(0, 2).map((marker) => {
        const kind = MARKER_DICTIONARIES[marker.dictionary].kind === 'aruco' ? 'ArUco' : 'AprilTag';
        const [x, y, z] = marker.position;
        return `<span><b>${kind} ${marker.dictionary.replace(/^DICT_/, '')} · ID ${marker.id}</b><br>x ${fmt(x)} y ${fmt(y)} z ${fmt(z)} м</span>`;
    });
    if (markers.length > 2) lines.push(`<span>ещё ${markers.length - 2}</span>`);
    const html = lines.join('');
    if (info.innerHTML !== html) info.innerHTML = html;
}

function updateMarkerOverlay(id: ViewId, slot: HTMLElement, camera: THREE.PerspectiveCamera, width: number, height: number) {
    const frameWidth = DETECTION_FRAME_WIDTH;
    const frameHeight = Math.round(frameWidth / camera.aspect);
    drawMarkers(slot, scanMarkers(camera, frameWidth, frameHeight, { maxSheetAgeMs: SHEET_LIST_MAX_AGE_MS, maxOcclusionAgeMs: OCCLUSION_MAX_AGE_MS }), width, height, width / frameWidth);
}

/** A camera under the drone looking straight down, image top = drone's nose. */
export function bottomCameraOf(mesh: THREE.Object3D) {
    let camera = mesh.getObjectByName(BOTTOM_CAMERA_NAME) as THREE.PerspectiveCamera | undefined;
    if (!camera) {
        camera = createBottomCamera(mesh.userData.droneModel);
        mesh.add(camera);
    }
    return camera;
}

function cameraFor(id: ViewId, mesh: THREE.Object3D) {
    // Базовый с pioneer_sdk2: единственная камера - Radxa 8M 219 в кронштейне модуля, смотрит вниз. Передней камеры у
    // такой сборки нет, поэтому окно «Передняя камера» показывает NO SIGNAL (режим FPV на сцене это не касается).
    if (hasRadxaModule(mesh)) return id === 'bottom' ? radxaCameraOf(mesh) ?? undefined : undefined;
    return id === 'front'
        ? mesh.getObjectByName('fpv_camera') as THREE.PerspectiveCamera | undefined
        : bottomCameraOf(mesh);
}

/**
 * Draws the open camera windows for `droneMesh` on top of the frame that
 * was just rendered. Call right after the main renderer.render().
 */
export function renderCameraViews(renderer: THREE.WebGLRenderer, scene: THREE.Scene, droneMesh: THREE.Object3D | null | undefined) {
    const host = renderer.domElement.parentElement;
    if (!host?.isConnected) return;
    ensureUi(host);
    if (!droneMesh || (!open.front && !open.bottom) || document.hidden) return;

    const canvasRect = renderer.domElement.getBoundingClientRect();
    const size = renderer.getSize(new THREE.Vector2());
    const previousAutoUpdate = renderer.shadowMap.autoUpdate;
    const previousVisible = droneMesh.visible;
    const previousAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    const previousClear = clearColor.clone();

    try {
        renderer.shadowMap.autoUpdate = false;
        // The drone's own body would fill the view from inside it.
        droneMesh.visible = false;
        droneMesh.updateMatrixWorld(true);
        renderer.setScissorTest(true);

        for (const id of ORDER) {
            const slot = slots.get(id);
            if (!open[id] || !slot) continue;
            const camera = cameraFor(id, droneMesh);
            slot.classList.toggle('is-empty', !camera);
            const radxa = hasRadxaModule(droneMesh);
            const empty = slot.querySelector<HTMLElement>('.scene-camera-view__empty');
            const emptyText = id === 'front' && radxa ? 'NO SIGNAL' : 'Нет изображения';
            if (empty && empty.textContent !== emptyText) empty.textContent = emptyText;
            const title = slot.closest('section')?.querySelector<HTMLElement>('.scene-camera-view__title');
            const titleText = id === 'bottom' && radxa ? 'Камера Radxa (вниз)' : VIEWS[id].title;
            if (title && title.textContent !== titleText) title.textContent = titleText;
            // Окно показывает кадр в формате камеры (4:3 у OV2640 и Radxa 8M 219, иначе 16:9), а не растягивает его.
            const capture = camera?.userData.capture as { width: number; height: number } | undefined;
            const ratio = capture ? `${capture.width} / ${capture.height}` : '';
            if (slot.style.aspectRatio !== ratio) slot.style.aspectRatio = ratio;
            if (!camera) continue;

            const rect = slot.getBoundingClientRect();
            const x = rect.left - canvasRect.left;
            const y = canvasRect.bottom - rect.bottom;
            if (rect.width < 2 || rect.height < 2 || x < 0 || y < 0 || x + rect.width > size.x || y + rect.height > size.y) continue;

            updateLandscapeRange(camera,scene);
            camera.aspect = rect.width / rect.height;
            camera.updateProjectionMatrix();
            renderer.setScissor(x, y, rect.width, rect.height);
            renderer.setViewport(x, y, rect.width, rect.height);
            // The main canvas has no sky (it clears to transparent over the page's
            // background); a camera image gets a plain overcast sky instead,
            // the same in both UI themes.
            renderer.setClearColor(scene.background instanceof THREE.Color ? scene.background : SKY_COLOR, 1);
            renderWithoutEditorOverlays(scene, () => renderer.render(scene, camera));
            if (MARKER_VIEWS.has(id)) updateMarkerOverlay(id, slot, camera, rect.width, rect.height);
        }
    } finally {
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, size.x, size.y);
        renderer.setClearColor(previousClear, previousAlpha);
        renderer.shadowMap.autoUpdate = previousAutoUpdate;
        droneMesh.visible = previousVisible;
    }
}
