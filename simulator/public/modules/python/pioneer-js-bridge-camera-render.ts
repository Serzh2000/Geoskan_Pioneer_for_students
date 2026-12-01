import * as THREE from 'three';
import type { PerspectiveCamera, WebGLRenderer } from 'three';
import { droneMeshes, scene } from '../scene/core/scene-init.js';
import { reportCameraBridgeDebug, resolveConnectedCameraFeed } from './pioneer-js-bridge-camera-shared.js';
import { detectVisibleMarkers, lastMarkerFrame, sealMarkerFrame } from './marker-detection.js';
import { cameraViewsByDrone } from './pioneer-js-bridge-camera-shared.js';
import { bottomCameraOf } from '../drone/camera-views.js';
import { updateLandscapeRange } from '../scene/core/quality.js';
import { captureSizeOf } from '../drone-model/camera-specs.js';
import { hasRadxaModule, radxaCameraOf } from '../drone-model/radxa-module.js';
import { renderWithoutEditorOverlays } from '../scene/core/editor-overlays.js';

// У железной камеры разрешение своё и постоянное, оно не зависит от того, какого размера
// окно у оператора. Раньше кадр подстраивался под основной canvas, и frame.shape менялся
// от раскладки панелей — код ученика с обращением к cv[240][320] ломался на узком окне.
const CAPTURE_WIDTH = 640;
const CAPTURE_HEIGHT = 360;
// 100 -> 33: этот кэш годами держал реальный потолок кадров в get_frame()/get_cv_frame()
// (внутрибраузерный Python) и во внешнем мосте (server/mavlink-bridge.ts,
// CAMERA_FRAME_INTERVAL_MS, снижен туда же и по той же причине) на 10 кадрах/с, хотя сам
// рендер+JPEG-кодирование измерены в пределах ~17мс на синтетическом кадре (реальные
// кадры дешевле) — то есть реальный потолок по стоимости рендера заметно выше 10 к/с.
const FRAME_CACHE_INTERVAL_MS = 33;

export type CameraFramePixels = {
    frameId?: number;
    width: number;
    height: number;
    // Порядок каналов BGR и три байта на пиксель — ровно то, что настоящий cv2.imdecode
    // отдаёт из JPEG'а реальной камеры, поэтому индексация кадра в Python совпадает с железом.
    data: Uint8Array;
};

type FrameCacheEntry = {
    capturedAt: number;
    dataUrl: string | null;
    pixels: CameraFramePixels | null;
};

let captureRenderer: WebGLRenderer | null = null;
let pixelReadCanvas: HTMLCanvasElement | null = null;
const frameCacheByDrone = new Map<string, FrameCacheEntry>();

function syncCaptureRendererSize(renderer: WebGLRenderer, width = CAPTURE_WIDTH, height = CAPTURE_HEIGHT) {
    renderer.setSize(width, height, false);
}

function ensureCaptureRenderer() {
    // Размер выставляет renderDroneFpvFrame по камере: у каждой камеры свой формат кадра.
    if (captureRenderer) return captureRenderer;

    const canvas = document.createElement('canvas');
    captureRenderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, preserveDrawingBuffer: true });
    captureRenderer.shadowMap.enabled = false;
    captureRenderer.outputColorSpace = THREE.SRGBColorSpace;
    captureRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    captureRenderer.toneMappingExposure = 1.18;
    syncCaptureRendererSize(captureRenderer);
    return captureRenderer;
}

function getDroneFpvCamera(droneId: string): PerspectiveCamera | null {
    const mesh = droneMeshes[droneId];
    if (!mesh) return null;
    // Базовый с pioneer_sdk2: единственная камера - Radxa 8M 219 в кронштейне модуля, смотрит вниз. Передней камеры нет:
    // кадра нет (в окне камеры NO SIGNAL, в Python get_cv_frame у CameraType.MAIN сообщает об этом).
    if (hasRadxaModule(mesh)) return cameraViewsByDrone[droneId] === 'bottom' ? radxaCameraOf(mesh) : null;
    if (cameraViewsByDrone[droneId] === 'bottom') return bottomCameraOf(mesh);
    return mesh.getObjectByName('fpv_camera') as PerspectiveCamera | null;
}

function renderDroneFpvFrame(droneId: string): HTMLCanvasElement | null {
    const renderer = ensureCaptureRenderer();
    const fpvCamera = getDroneFpvCamera(droneId);
    const droneMesh = droneMeshes[droneId];
    if (!renderer || !scene || !fpvCamera || !droneMesh) {
        return null;
    }

    // Формат кадра у каждой камеры свой: OV2640 и Radxa 8M 219 - 640x480, прежние камеры - 640x360.
    updateLandscapeRange(fpvCamera,scene);
    const captureSize = captureSizeOf(fpvCamera);
    syncCaptureRendererSize(renderer, captureSize.width, captureSize.height);
    const canvas = renderer.domElement;
    fpvCamera.aspect = Math.max(1, canvas.width) / Math.max(1, canvas.height);
    fpvCamera.updateProjectionMatrix();

    droneMesh.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);

    const previousVisibility = droneMesh.visible;
    droneMesh.visible = false;
    try {
        renderWithoutEditorOverlays(scene, () => renderer.render(scene, fpvCamera));
        // What cv2.aruco.detectMarkers will report for this frame.
        detectVisibleMarkers(droneId, fpvCamera, canvas.width, canvas.height);
        sealMarkerFrame(droneId);
    } finally {
        droneMesh.visible = previousVisibility;
    }
    return canvas;
}

// WebGL-канвас не отдаёт getImageData, поэтому кадр переносится в 2D-контекст: заодно
// строки приходят сверху вниз, а не снизу вверх, как это делает сырой gl.readPixels.
function readCanvasBgrPixels(canvas: HTMLCanvasElement): CameraFramePixels | null {
    const width = Math.max(1, canvas.width);
    const height = Math.max(1, canvas.height);

    if (!pixelReadCanvas) {
        pixelReadCanvas = document.createElement('canvas');
    }
    if (pixelReadCanvas.width !== width || pixelReadCanvas.height !== height) {
        pixelReadCanvas.width = width;
        pixelReadCanvas.height = height;
    }

    const context = pixelReadCanvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;

    context.clearRect(0, 0, width, height);
    context.drawImage(canvas, 0, 0);
    const rgba = context.getImageData(0, 0, width, height).data;

    const bgr = new Uint8Array(width * height * 3);
    for (let src = 0, dst = 0; dst < bgr.length; src += 4, dst += 3) {
        bgr[dst] = rgba[src + 2];
        bgr[dst + 1] = rgba[src + 1];
        bgr[dst + 2] = rgba[src];
    }
    return { width, height, data: bgr };
}

function readFreshCacheEntry(id: string): FrameCacheEntry | null {
    const cached = frameCacheByDrone.get(id);
    if (!cached) return null;
    return Date.now() - cached.capturedAt < FRAME_CACHE_INTERVAL_MS ? cached : null;
}

// Кадр берётся только у камеры, которая реально к чему-то подключена: это тот же
// признак «нет сигнала», из-за которого настоящий SDK возвращает None.
function captureFreshFpvCanvas(id: string): HTMLCanvasElement | null {
    if (!resolveConnectedCameraFeed(id)) return null;

    const canvas = renderDroneFpvFrame(id);
    if (!canvas) {
        reportCameraBridgeDebug('H5', 'FPV frame capture failed because render dependencies are unavailable', {
            droneId: id,
            hasScene: Boolean(scene),
            hasMesh: Boolean(droneMeshes[id]),
            hasFpvCamera: Boolean(getDroneFpvCamera(id))
        });
        return null;
    }
    return canvas;
}

/**
 * A fresh camera frame as JPEG bytes for the external bridge. Unlike toDataURL
 * this encodes off the main thread and skips base64 (a third more bytes to
 * upload, and one more decode on the server).
 */
export function captureDroneCameraFrameBlob(id: string, quality = 0.65): Promise<Blob | null> {
    const canvas = captureFreshFpvCanvas(id);
    if (!canvas) return Promise.resolve(null);
    // Chrome defers toBlob's encoding to idle time, and a hidden tab gets idle
    // time about once a second: measured ~1040 ms per frame there against ~25 ms
    // for toDataURL. With external Python the tab is usually hidden (behind IDLE
    // and the cv2 window), so there the synchronous encoder is the fast one.
    if (document.hidden) {
        return Promise.resolve(dataUrlToBlob(canvas.toDataURL('image/jpeg', quality)));
    }
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality));
}

function dataUrlToBlob(dataUrl: string): Blob | null {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/jpeg' });
}

export function captureDroneCameraFrameDataUrl(id: string): string | null {
    const cached = readFreshCacheEntry(id);
    if (cached?.dataUrl) return cached.dataUrl;

    const canvas = captureFreshFpvCanvas(id);
    if (!canvas) return null;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    frameCacheByDrone.set(id, { capturedAt: Date.now(), dataUrl, pixels: null });
    return dataUrl;
}

export function captureDroneCameraFramePixels(id: string): CameraFramePixels | null {
    const cached = readFreshCacheEntry(id);
    if (cached?.pixels) return cached.pixels;

    const canvas = captureFreshFpvCanvas(id);
    if (!canvas) return null;

    const pixels = readCanvasBgrPixels(canvas);
    if (!pixels) return null;
    pixels.frameId = lastMarkerFrame(id);

    frameCacheByDrone.set(id, { capturedAt: Date.now(), dataUrl: null, pixels });
    return pixels;
}

export function setDroneCameraView(id: string, view: string): boolean {
    if (view !== 'front' && view !== 'bottom') return false;
    // Камера вызывает это перед каждым кадром: кэш кадра сбрасывается, только когда вид действительно сменился.
    if (cameraViewsByDrone[id] === view) return true;
    cameraViewsByDrone[id] = view;
    frameCacheByDrone.delete(id);
    return true;
}
