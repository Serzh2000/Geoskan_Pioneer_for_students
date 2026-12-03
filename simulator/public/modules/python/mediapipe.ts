type Point = { x: number; y: number; z: number; visibility: number };
type Landmarker = { detect(input: HTMLCanvasElement): { landmarks: Point[][] } };
type Runtime = {
    loadPackage(name: string): Promise<unknown>;
    registerJsModule(name: string, value: object): void;
    runPythonAsync(source: string): Promise<unknown>;
};
type PythonImage = { getBuffer(type: 'u8'): { data: Uint8Array; release(): void } };

const vendor = '/vendor/mediapipe';
let landmarker: Promise<Landmarker> | undefined;
let moduleRetry = 0;
const installed = new WeakMap<Runtime, Promise<void>>();

function prepareLandmarker() {
    landmarker ??= (async () => {
        const entry = new URL(`${vendor}/vision_bundle.mjs?attempt=${moduleRetry}`, window.location.origin).href;
        const vision = await import(/* @vite-ignore */ entry).catch(error => {
            moduleRetry += 1;
            throw error;
        });
        const files = await vision.FilesetResolver.forVisionTasks(`${vendor}/wasm`);
        return await vision.PoseLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: `${vendor}/pose_landmarker_lite.task`, delegate: 'CPU' },
            runningMode: 'IMAGE',
            numPoses: 1
        });
    })().catch(error => {
        landmarker = undefined;
        throw error;
    });
    return landmarker;
}

function canvasContext(width: number, height: number) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D недоступен');
    return context;
}

async function readDemoImage() {
    const response = await fetch('/pose-demo/standing-person.jpg');
    if (!response.ok) throw new Error(`Учебный кадр: HTTP ${response.status}`);
    const bitmap = await createImageBitmap(await response.blob());
    try {
        const { width, height } = bitmap;
        const context = canvasContext(width, height);
        context.drawImage(bitmap, 0, 0);
        return [width, height, context.getImageData(0, 0, width, height).data];
    } finally {
        bitmap.close();
    }
}

const pythonModule = `
import json
import numpy as np
from _pioneer_pose_browser import read_frame, infer_pose

def read_demo_image():
    """Учебная фотография в RGB, массив uint8."""
    width, height, rgba = read_frame().to_py()
    return np.frombuffer(rgba, dtype=np.uint8).reshape(height, width, 4)[:, :, :3].copy()

def estimate_pose(image):
    """Одна поза в RGB-кадре. Возвращает ориентиры или пустой список."""
    frame = np.asarray(image)
    if frame.ndim != 3 or frame.shape[2] != 3 or frame.dtype != np.uint8 or not frame.size:
        raise ValueError("Ожидается непустой RGB-массив uint8 высота × ширина × 3.")
    height, width, _ = frame.shape
    return json.loads(infer_pose(np.ascontiguousarray(frame), width, height))
`;

export async function ensureMediaPipe(pyodide: Runtime) {
    let task = installed.get(pyodide);
    if (!task) {
        task = (async () => {
            const [detector, demo] = await Promise.all([prepareLandmarker(), readDemoImage(), pyodide.loadPackage('numpy')]);
            pyodide.registerJsModule('_pioneer_pose_browser', {
                read_frame: () => demo,
                infer_pose(frame: PythonImage, width: number, height: number) {
                    const context = canvasContext(width, height);
                    const image = context.createImageData(width, height);
                    const buffer = frame.getBuffer('u8');
                    try {
                        for (let src = 0, dest = 0; dest < image.data.length; src += 3, dest += 4) {
                            image.data[dest] = buffer.data[src];
                            image.data[dest + 1] = buffer.data[src + 1];
                            image.data[dest + 2] = buffer.data[src + 2];
                            image.data[dest + 3] = 255;
                        }
                    } finally {
                        buffer.release();
                    }
                    context.putImageData(image, 0, 0);
                    return JSON.stringify(detector.detect(context.canvas).landmarks[0] ?? []);
                }
            });
            await pyodide.runPythonAsync(`
def _install_pioneer_pose():
    import sys
    import types
    module = types.ModuleType("mediapipe", "Учебное подмножество MediaPipe в браузере.")
    exec(${JSON.stringify(pythonModule)}, module.__dict__)
    sys.modules["mediapipe"] = module
    sys.modules["pioneer_mediapipe"] = module
_install_pioneer_pose()
del _install_pioneer_pose
`);
        })().catch(error => {
            installed.delete(pyodide);
            throw new Error('Не удалось подготовить MediaPipe. Повторите запуск.', { cause: error });
        });
        installed.set(pyodide, task);
    }
    await task;
}
