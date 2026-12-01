import * as THREE from 'three';
import type { FreeFlyControls } from './FreeFlyControls.js';
import type { DroneOrbitControls } from './DroneOrbitControls.js';
import { getFreeCameraSubMode } from './camera-mode-state.js';
import { fixedMapView, groundOverview } from './ground-overview.js';
import { DRONE_DIMENSIONS } from '../../core/drone-dimensions.js';
import { droneModelProfile } from '../../core/drone-models.js';
import { DRONE_CAMERA_NEAR } from '../../drone-model/camera-specs.js';

const largeMapSettings = new WeakMap<THREE.PerspectiveCamera, { radius:number; target:number }>();

let lastCameraMode: string | null = null;
let lastFreeSubMode: string | null = null;
const initializedViews = new WeakSet<THREE.PerspectiveCamera>();
// Следящая камера «Дрон»: где был дрон в прошлом кадре - фокус едет вместе с ним.
const lastFollowedPosition = new THREE.Vector3();
let followedDrone: THREE.Object3D | null = null;

/** Доля пути к цели за кадр, не зависящая от частоты кадров: rate - «скорость» в 1/с. */
function smoothing(rate: number, dt: number) {
    return 1 - Math.exp(-rate * Math.max(0, Math.min(dt, 0.1)));
}

function droneViewTarget(drone: THREE.Object3D) {
    const { height } = DRONE_DIMENSIONS[droneModelProfile(drone.userData.droneModel).id];
    const target = drone.position.clone();
    target.z += height / 2;
    return target;
}

function droneViewDistance(drone: THREE.Object3D, camera: THREE.PerspectiveCamera, widths: number) {
    const { width, depth, height } = DRONE_DIMENSIONS[droneModelProfile(drone.userData.droneModel).id];
    const halfFov = THREE.MathUtils.degToRad(camera.fov) / 2;
    const centralThird = Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect) / 3);
    const fitDistance = Math.hypot(width, depth, height) / (2 * Math.sin(centralThird));
    return Math.max(width * widths, fitDistance);
}

function frameDroneOrbit(controls: DroneOrbitControls, camera: THREE.PerspectiveCamera, drone: THREE.Object3D, widths: number) {
    controls.setTarget(droneViewTarget(drone), false, false);
    controls.radius = droneViewDistance(drone, camera, widths);
    controls.azimuth = Math.atan2(-2.8, 1.8);
    controls.elevation = Math.PI / 6;
    controls.update();
}

export function updateCamera(
    camera: THREE.PerspectiveCamera,
    droneMesh: THREE.Object3D | null,
    controls: DroneOrbitControls | any,
    mode: string,
    freeFlyControls?: FreeFlyControls,
    dt = 0,
    environment?: THREE.Object3D,
    /** A zero-sized viewport or null (drawing held) defers the startup view. */
    viewport?: HTMLElement | null
) {
    if (!camera) return;
    const reach = fixedMapView(environment?.parent)?.reach;
    const previous = largeMapSettings.get(camera);
    if (reach && controls) {
        if (!previous) largeMapSettings.set(camera, { radius: controls.maxRadius, target: controls.maxTargetDistance });
        controls.maxRadius = reach * 3;
        controls.maxTargetDistance = reach * 1.1;
    } else if (previous) {
        if (controls) { controls.maxRadius = previous.radius; controls.maxTargetDistance = previous.target; }
        largeMapSettings.delete(camera);
    }
    // Первый вызов (dt = 0) - сразу на место, дальше - плавно, одинаково при 30 и 144 кадрах/с.
    const frameDt = dt > 0 ? dt : 1;

    const freeSubMode = getFreeCameraSubMode();
    const isOrbit = mode === 'free' && freeSubMode === 'orbit';
    const desiredFov = mode === 'fpv' ? 75 : 50;
    // At altitude the orbit can still be centimetres from its subject. Keep it
    // in front of the near plane while retaining depth precision in a wide view.
    const nearBase = isOrbit ? Math.min(controls?.radius ?? Infinity, camera.position.z)
        : mode === 'drone' && droneMesh ? camera.position.distanceTo(droneMesh.position) : camera.position.z;
    const desiredNear = mode === 'fpv' ? DRONE_CAMERA_NEAR
        : mode === 'drone' ? Math.min(.3, Math.max(.01, nearBase * .01))
        : Math.max(.025, nearBase * .01);
    if (camera.fov !== desiredFov || camera.near !== desiredNear) {
        camera.fov = desiredFov;
        camera.near = desiredNear;
        camera.updateProjectionMatrix();
    }

    const overlay = document.getElementById('fpv-overlay');
    const isTransforming = (window as any).isTransforming || false;
    const isFlying = mode === 'free' && freeSubMode === 'fly';
    const isFollowing = mode === 'drone' && Boolean(droneMesh);
    const needsInitialView = !initializedViews.has(camera);
    const initialOrbit = needsInitialView && (mode === 'drone' || isOrbit) && !camera.userData.preserveOrbitOnEntry;
    if (needsInitialView && !initialOrbit) initializedViews.add(camera);
    const viewportWidth = initialOrbit ? viewport?.clientWidth ?? 0 : 0;
    const viewportHeight = initialOrbit ? viewport?.clientHeight ?? 0 : 0;
    const canFrameDrone = viewport === undefined || (viewportWidth > 0 && viewportHeight > 0);

    if (controls) {
        // «Дрон» - та же орбита, только фокус привязан к дрону: вращать и приближать можно, сдвигать - нет.
        controls.enabled = (isOrbit || isFollowing) && !isTransforming && (!initialOrbit || canFrameDrone);
        controls.panEnabled = !isFollowing;
    }
    if (freeFlyControls) {
        if (isFlying && !freeFlyControls.enabled) {
            // Just switched into fly mode - pick up from wherever the
            // camera already is instead of snapping to a default facing.
            freeFlyControls.syncFromCamera();
        }
        freeFlyControls.enabled = (isFlying && !isTransforming);
    }

    if (overlay) overlay.style.opacity = mode === 'fpv' ? '1' : '0';

    if (!droneMesh) {
        // Fallback to ground view if no drone selected
        if (mode !== 'free') {
            moveToGroundOverview(camera, environment, frameDt);
        } else if (isFlying && freeFlyControls) {
            freeFlyControls.update(dt);
        } else if (controls) {
            controls.tick?.(dt);
            controls.update();
        }
        lastCameraMode = mode;
        return;
    }

    if (initialOrbit && controls) {
        if (!canFrameDrone) return;
        // The render loop has already put the model at its restored position.
        // Frame once, when the scene actually has a viewport, then leave the orbit to the user.
        if (viewportWidth > 0 && viewportHeight > 0) {
            camera.aspect = viewportWidth / viewportHeight;
            camera.updateProjectionMatrix();
        }
        frameDroneOrbit(controls, camera, droneMesh, 5.4);
        if (isFollowing) {
            followedDrone = droneMesh;
            lastFollowedPosition.copy(droneMesh.position);
        } else {
            lastFreeSubMode = freeSubMode;
        }
        initializedViews.add(camera);
        lastCameraMode = mode;
        return;
    }

    if (mode === 'drone') {
        const entering = lastCameraMode !== 'drone' || followedDrone !== droneMesh;
        if (entering) {
            // Наклонный вид сзади-сбоку, как раньше; дальше его можно вращать и приближать.
            followedDrone = droneMesh;
            lastFollowedPosition.copy(droneMesh.position);
            if (controls) frameDroneOrbit(controls, camera, droneMesh, 6.7);
        } else if (controls) {
            // Фокус едет за дроном; ракурс и расстояние остаются такими, как их выставил ученик.
            controls.target.add(droneMesh.position.clone().sub(lastFollowedPosition));
            lastFollowedPosition.copy(droneMesh.position);
            controls.tick?.(dt);
            controls.update();
        }
    } else if (mode === 'fpv') {
        const fpvCamera = droneMesh.getObjectByName('fpv_camera') as THREE.PerspectiveCamera | null;
        if (fpvCamera) {
            droneMesh.updateMatrixWorld(true);
            const camWorldPos = new THREE.Vector3();
            fpvCamera.getWorldPosition(camWorldPos);
            const camWorldRot = new THREE.Quaternion();
            fpvCamera.getWorldQuaternion(camWorldRot);

            const k = smoothing(40, frameDt);
            camera.position.lerp(camWorldPos, k);
            camera.quaternion.slerp(camWorldRot, k);
        }
    } else if (mode === 'ground') {
        // Режим "Земля" - плавный переход к виду сверху
        moveToGroundOverview(camera, environment, frameDt);
    } else if (mode === 'free') {
        const enteringFree = lastCameraMode !== 'free';

        if (enteringFree && lastCameraMode === 'drone' && controls && !camera.userData.preserveOrbitOnEntry) {
            // Из «Дрон» в «Свободно» - тот же ракурс, без прыжка: орбита уже настроена.
            controls.syncSphericalFromCamera();
        } else if (enteringFree && !camera.userData.preserveOrbitOnEntry) {
            // Start in a three-quarter view centred on the selected aircraft,
            // regardless of which free sub-mode is about to take over.
            const targetPos = droneViewTarget(droneMesh);
            if (controls) controls.setTarget(targetPos, false, false);
            camera.position.copy(targetPos).addScaledVector(new THREE.Vector3(3.4, -5.2, 3.8).normalize(), droneViewDistance(droneMesh, camera, 6.7));
            camera.up.set(0, 0, 1);
            if (controls) {
                controls.syncSphericalFromCamera();
                controls.update();
            }
            if (freeFlyControls) freeFlyControls.syncFromCamera();
        } else if (!enteringFree && isOrbit && freeSubMode !== lastFreeSubMode && controls && !camera.userData.preserveOrbitOnEntry) {
            // Coming back from "Полёт": re-centre the orbit target in front
            // of wherever the free-fly camera ended up, instead of jumping
            // back to whatever the target was before flying took over.
            // Камера смотрит вдоль своей -Z (раньше здесь брали +Y - фокус уезжал вбок).
            const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
            controls.setTarget(camera.position.clone().addScaledVector(forward, 6), true, false);
        }
        camera.userData.preserveOrbitOnEntry = false;

        if (isOrbit && controls) {
            controls.tick?.(dt);
            controls.update();
        } else if (isFlying && freeFlyControls) {
            freeFlyControls.update(dt);
        }

        lastFreeSubMode = freeSubMode;
    }

    lastCameraMode = mode;
}

function moveToGroundOverview(camera: THREE.PerspectiveCamera, environment: THREE.Object3D | undefined, dt: number) {
    const overview = groundOverview(camera, environment);
    if (camera.far < overview.far) { camera.far = overview.far; camera.updateProjectionMatrix(); }
    camera.position.lerp(overview.position, smoothing(3, dt));
    // Направляем камеру строго вниз на центр сцены
    const m = new THREE.Matrix4();
    m.lookAt(camera.position, overview.target, new THREE.Vector3(0, 1, 0));
    camera.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(m), smoothing(6, dt));
}
