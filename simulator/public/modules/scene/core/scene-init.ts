import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DroneOrbitControls } from './DroneOrbitControls.js';
import { FreeFlyControls } from './FreeFlyControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { setupEnvironment } from '../../environment/index.js';
import { applyTransformControlsUxTheme } from './transform-controls-style.js';
import { initOrientationWidget, updateOrientationWidget } from './orientation-widget.js';
import { setCameraMode, setFreeCameraSubMode } from './camera-mode-state.js';

export let scene: THREE.Scene;
export let camera: THREE.PerspectiveCamera;
export let renderer: THREE.WebGLRenderer;
export let controls: DroneOrbitControls;
export let freeFlyControls: FreeFlyControls;

export let transformControl: TransformControls;
export let transformHelper: THREE.Object3D;
export let raycaster: THREE.Raycaster;
export let mouse: THREE.Vector2;
export let selectionHelper: THREE.BoxHelper;

export let canvasContainer: HTMLElement;
export const droneMeshes: Record<string, THREE.Object3D> = {};
export interface DroneTrailVisuals {
    path: THREE.Line;
    particles: THREE.Points;
    lineGeometry: THREE.BufferGeometry;
    pointsGeometry: THREE.BufferGeometry;
}
export const droneTrails: Record<string, DroneTrailVisuals> = {};

export let is3DActive = false;
export let selectedObject: THREE.Object3D | null = null;
export let multiSelectedObjects: THREE.Object3D[] = [];
export const pointerDownPos = new THREE.Vector2();
export let isHittingGizmo = false;
let canvasResizeObserver: ResizeObserver | null = null;
let sceneThemeListenerAttached = false;
let reflectionTarget: THREE.WebGLRenderTarget | null = null;

const orbitTargetBounds = new THREE.Box3();
const orbitTargetCenter = new THREE.Vector3();

type SceneTheme = 'light' | 'dark';

function getSceneTheme(): SceneTheme {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function getSceneThemePalette(): { background: number; fog: number } {
    if (getSceneTheme() === 'dark') {
        return {
            background: 0x263440,
            fog: 0x263440
        };
    }

    return {
        background: 0xf5f6f8,
        fog: 0xf5f6f8
    };
}

function applySceneTheme(): void {
    if (!scene) return;

    const { background, fog } = getSceneThemePalette();
    scene.background = new THREE.Color(background);

    if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(fog);
    } else {
        scene.fog = new THREE.FogExp2(fog, 0.008);
    }
}

function ensureSceneThemeListener(): void {
    if (sceneThemeListenerAttached || typeof window === 'undefined') return;

    window.addEventListener('app-theme-change', () => {
        applySceneTheme();
    });
    sceneThemeListenerAttached = true;
}

export function setSelectedObject(obj: THREE.Object3D | null) {
    selectedObject = obj;

    if (obj) {
        if (!multiSelectedObjects.includes(obj)) {
            multiSelectedObjects = [obj];
        }
    } else {
        multiSelectedObjects = [];
    }
}

export function toggleMultiSelectObject(obj: THREE.Object3D) {
    const index = multiSelectedObjects.indexOf(obj);
    if (index === -1) {
        multiSelectedObjects.push(obj);
    } else {
        multiSelectedObjects.splice(index, 1);
    }
    
    if (multiSelectedObjects.length === 1) {
        selectedObject = multiSelectedObjects[0];
    } else if (multiSelectedObjects.length === 0) {
        selectedObject = null;
    } else {
        // Если выбрано много, основным считается последний выбранный (для инфопанели)
        selectedObject = multiSelectedObjects[multiSelectedObjects.length - 1];
    }
}

export function setIsHittingGizmo(val: boolean) {
    isHittingGizmo = val;
}

export function focusOrbitControlsOnObject(obj: THREE.Object3D | null, applyViewChange = true) {
    if (!controls || !obj) return;
    if (applyViewChange) {
        setCameraMode('free'); setFreeCameraSubMode('orbit');
        (window as any).setCameraMode?.('free');
        (window as any).setCameraFreeSubMode?.('orbit');
        // The next frame must preserve this explicit focus when leaving a tracking view.
        camera.userData.preserveOrbitOnEntry = true;
        camera.fov = 50;
    }

    obj.updateWorldMatrix(true, true);
    orbitTargetBounds.setFromObject(obj);

    if (orbitTargetBounds.isEmpty()) {
        obj.getWorldPosition(orbitTargetCenter);
    } else {
        orbitTargetBounds.getCenter(orbitTargetCenter);
    }

    controls.setTarget(orbitTargetCenter, true, false);
    if (applyViewChange && !orbitTargetBounds.isEmpty() && obj.userData.type !== 'ground' && obj.name !== 'Ground') {
        const radius = orbitTargetBounds.getSize(new THREE.Vector3()).length() / 2;
        const verticalFov = THREE.MathUtils.degToRad(camera.fov) / 2;
        const limitingFov = Math.min(verticalFov, Math.atan(Math.tan(verticalFov) * camera.aspect));
        // Frame the complete object even inside a narrow scene viewport.
        const distance = Math.max(obj.userData.droneModel ? controls.minRadius : 1.2, radius * 1.12 / Math.sin(limitingFov));
        controls.maxRadius = Math.max(120, distance);
        controls.radius = distance;
        camera.far = Math.max(camera.far, distance + radius + 40);
        controls.elevation = Math.PI / 5;
    }
    if (applyViewChange) { camera.updateProjectionMatrix(); controls.update(); }
}

export function focusCityLocation(map:THREE.Object3D, [x,y]:[number,number]) {
    if(!controls) return;
    const target=new THREE.Object3D();
    target.position.copy(map.localToWorld(new THREE.Vector3(x,y,10)));
    focusOrbitControlsOnObject(target);
    controls.radius=190;
    controls.elevation=Math.PI/4;
    controls.update();
}

function configureTransformHelperVisuals(helper: THREE.Object3D) {
    helper.renderOrder = 10000;
    helper.frustumCulled = false;
    helper.traverse((node: any) => {
        node.renderOrder = 10000;
        node.frustumCulled = false;
        const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
        materials.forEach((material: THREE.Material & { depthTest?: boolean; depthWrite?: boolean; toneMapped?: boolean }) => {
            material.depthTest = false;
            material.depthWrite = false;
            if ('toneMapped' in material) material.toneMapped = false;
        });
    });
}

export function syncViewportDependentSceneVisuals() {
    if (!renderer) return;
    updateOrientationWidget(camera);
}

export function initScene(container: HTMLElement) {
    canvasContainer = container;
    canvasResizeObserver?.disconnect();
    
    scene = new THREE.Scene();
    applySceneTheme();

    const width = canvasContainer.clientWidth || window.innerWidth;
    const height = canvasContainer.clientHeight || window.innerHeight;
    const aspect = width / height;
    
    camera = new THREE.PerspectiveCamera(50, aspect, 0.025, 300);
    camera.position.set(3.4, -5.2, 3.8);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 1);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    reflectionTarget?.dispose();
    reflectionTarget = pmrem.fromScene(room, 0.04);
    scene.environment = reflectionTarget.texture;
    scene.environmentIntensity = 0.35;
    room.dispose();
    pmrem.dispose();
    
    canvasContainer.innerHTML = '';
    canvasContainer.appendChild(renderer.domElement);

    controls = new DroneOrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 1);
    controls.update();
    // The compass swings this orbit camera when an axis is clicked.
    initOrientationWidget(canvasContainer, controls);
    controls.rotateSpeed = 2.0;
    controls.zoomSpeed = 1.2;
    controls.panSpeed = 0.8;
    
    controls.enabled = false; 

    controls.addEventListener('change', () => {
        // Убрано сверхподробное логирование вращения камеры
    });

    freeFlyControls = new FreeFlyControls(camera, renderer.domElement);
    freeFlyControls.enabled = false;

    transformControl = new TransformControls(camera, renderer.domElement);
    transformControl.size = 1.15;
    transformControl.visible = false;
    transformControl.enabled = true;
    transformControl.setSpace('world');
    
    transformHelper = (transformControl as any).getHelper ? (transformControl as any).getHelper() : (transformControl as unknown as THREE.Object3D);
    configureTransformHelperVisuals(transformHelper);
    applyTransformControlsUxTheme(transformControl, transformHelper);
    // editorOnly: камеры дрона этого не видят (scene/core/editor-overlays.ts).
    transformHelper.userData.editorOnly = true;
    scene.add(transformHelper);
    transformHelper.visible = false;
    (window as any).transformControl = transformControl;

    const dummy = new THREE.Object3D();
    dummy.name = 'selection_dummy';
    scene.add(dummy);
    selectionHelper = new THREE.BoxHelper(dummy, 0xff6b00);
    if (selectionHelper.material && !Array.isArray(selectionHelper.material)) {
        selectionHelper.material.depthTest = false;
    }
    selectionHelper.visible = false;
    selectionHelper.renderOrder = 9999;
    selectionHelper.userData.editorOnly = true;
    scene.add(selectionHelper);

    setupEnvironment(scene);

    raycaster = new THREE.Raycaster();
    mouse = new THREE.Vector2();

    is3DActive = true;
    ensureSceneThemeListener();
    syncViewportDependentSceneVisuals();

    if (typeof ResizeObserver !== 'undefined') {
        canvasResizeObserver = new ResizeObserver(() => {
            onWindowResize();
        });
        canvasResizeObserver.observe(canvasContainer);
    }
}

export function onWindowResize() {
    if (!canvasContainer || !camera || !renderer) return;
    const width = Math.max(1, canvasContainer.clientWidth);
    const height = Math.max(1, canvasContainer.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    syncViewportDependentSceneVisuals();
}
