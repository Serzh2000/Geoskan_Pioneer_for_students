import * as THREE from 'three';
import { loadAnimatedPedestrian, loadCityPedestrian, pedestrianCastHeight, pedestrianCastVariant, type AnimatedPedestrian } from './animated-pedestrian.js';
import { createBakedCrowd } from './pedestrian-crowd-lod.js';
import { civilianAppearance } from './person-appearance.js';
import { seededRandom } from '../environment/training/geography.js';
import { loadCityPeopleCatalog } from './city-pedestrian-catalog.js';
import { ell, merged } from './person-model.js';

/** Repeatable GPU test using the same assets, motion mixer and instancing as the city renderer. */
export async function startCrowdPreview(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const hud = document.getElementById('hud')!;
    const query = new URLSearchParams(location.search), city = query.get('map') === 'kudrovo';
    hud.textContent = 'Загружаем массовку…';
    const stage = new THREE.Group();
    if (city) {
        const environment = await import('../environment/index.js');
        const { prepareKudrovo } = await import('../environment/kudrovo/loader.js');
        await prepareKudrovo();
        scene.clear();
        scene.background = new THREE.Color(0xd7e2ea);
        environment.setupEnvironment(scene);
        environment.envGroup.add(environment.createSceneObjectByType('map-kudrovo')!);
        stage.position.set(-377, -405, 0); // OSM w54512684, inside the football pitch.
        const credit = document.createElement('a');
        credit.href = 'https://www.openstreetmap.org/copyright';
        credit.textContent = '© участники OpenStreetMap';
        Object.assign(credit.style, { position: 'fixed', bottom: '8px', left: '8px', background: '#fff', color: '#234', padding: '4px' });
        document.body.append(credit);
    } else {
        scene.background = new THREE.Color(0xd7e2ea);
    }
    scene.add(stage);
    const count = query.get('crowd') === '300' ? 300 : 200, heroes = 4, seed = 4417;
    const random = seededRandom(seed), group = createBakedCrowd(stage, count);
    const catalog = await loadCityPeopleCatalog().catch(() => undefined);
    const library = catalog?.items.slice().sort((a, b) => a.id.localeCompare(b.id));
    const fallback = new THREE.InstancedMesh(merged([
        ell(.11, .11, .115, 0, 0, 1.55, 0xc59a7d),
        ell(.12, .19, .28, 0, 0, 1.15, 0x64778b),
        ell(.065, .069, .42, 0, -.09, .43, 0x48515c),
        ell(.065, .069, .42, 0, .09, .43, 0x48515c)
    ]), new THREE.MeshStandardMaterial({ vertexColors: true }), count);
    fallback.name = 'Резервные силуэты';
    fallback.count = 0;
    fallback.frustumCulled = false;
    stage.add(fallback);
    const matrix = new THREE.Matrix4(), scales = new THREE.Vector3();
    const profiles = ['Schoolkid', 'Adult', 'Elder', 'Teen', 'Adult', 'Adult'] as const;
    const actors = Array.from({ length: count }, (_, i) => {
        const j = i % 6, item = library?.[(i * 53) % library.length], sex = item?.sex ?? (j < 3 ? 'female' : 'male');
        const palette = Math.floor(random() * 10);
        const ordinal = j < 4 ? palette : 2 * Math.floor(palette / 2) + (j - 4);
        const profile = item ? { child: 'Schoolkid', teen: 'Teen', adult: 'Adult', elder: 'Elder' }[item.ageGroup] as typeof profiles[number] : profiles[j];
        const look = civilianAppearance(profile, sex, ordinal);
        const root = new THREE.Group(), row = Math.floor(i / 20);
        let column = i % 20;
        if (i < heroes) column += 8;
        else if (i >= 8 && i < 8 + heroes) column -= 8;
        root.position.set((column - 9.5)*1.25 + (random()-.5)*.42, row*1.75 + random()*.4, 0);
        root.rotation.z = -1.35 + (random() - .5) * .72;
        return { root, look, item, mode: i % 7 === 0 ? 'run' as const : i % 5 === 0 ? 'idle' as const : 'walk' as const,
            tier: row < 5 ? 'mid' as const : 'far' as const, phase: random() * Math.PI * 2,
            hero: undefined as AnimatedPedestrian | undefined, showsCatalog: false };
    });
    await Promise.allSettled(actors.slice(0, heroes).map(async actor => {
        const variant = pedestrianCastVariant(actor.look) ?? 0;
        actor.hero = actor.item ? await loadCityPedestrian(actor.item, 1, actor.look) :
            await loadAnimatedPedestrian(actor.look.sex, pedestrianCastHeight(actor.look.sex, variant), variant, actor.look);
        actor.root.add(actor.hero.root);
        stage.add(actor.root);
    }));
    camera.fov = 43;
    camera.position.copy(stage.position).add(new THREE.Vector3(0, -22, count===300?11:8));
    camera.lookAt(stage.position.x, stage.position.y + (count===300?10:7), 1.1);
    camera.updateProjectionMatrix();
    const nav = document.createElement('a');
    nav.href = '?animated';
    nav.textContent = library ? 'Полный каталог' : 'Пилот: шесть фигур';
    if (!library) nav.href = '?pilot';
    Object.assign(nav.style, { position:'fixed', top:'8px', right:'8px', background:'#172028', color:'white', padding:'7px' });
    document.body.append(nav);
    const samples: number[] = [];
    let warmup = 0, last = 0, time = 0, done = false;
    const started = performance.now();
    renderer.setAnimationLoop(now => {
        const elapsed = now - last, dt = last ? Math.min(.1, elapsed / 1000) : 0;
        time += dt;
        last = now;
        group.begin();
        fallback.count = 0;
        let fallbackCount = 0;
        for (const actor of actors) {
            const speed = actor.mode === 'walk' ? 1.35 : actor.mode === 'run' ? 2.7 : 0;
            if (actor.hero) {
                actor.hero.update(actor.mode, speed, dt);
                actor.showsCatalog = !!actor.item;
                continue;
            }
            const phase = actor.phase + time * (actor.mode === 'run' ? 8 : 4.5);
            if (group.add(actor.look, actor.root, 1, actor.mode, phase, actor.tier, actor.item)) {
                actor.showsCatalog = !!actor.item;
            } else {
                actor.showsCatalog = false;
                fallbackCount++;
                if (!group.add(actor.look, actor.root, 1, actor.mode, phase, actor.tier)) {
                    const height = actor.item?.height ?? pedestrianCastHeight(actor.look.sex, pedestrianCastVariant(actor.look) ?? 0);
                    matrix.compose(actor.root.position, actor.root.quaternion, scales.setScalar(height / 1.66));
                    fallback.setMatrixAt(fallback.count++, matrix);
                }
            }
        }
        if (fallback.count) fallback.instanceMatrix.needsUpdate = true;
        group.end();
        renderer.render(scene, camera);
        if (done) return;
        if (fallbackCount && now - started < 120_000) {
            hud.textContent = `Загружаются модели для массовки · резерв: ${fallbackCount}`;
            return;
        }
        if (++warmup <= 45) return;
        samples.push(elapsed);
        if (samples.length === 180) {
            const sorted = [...samples].sort((a, b) => a - b);
            const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
            const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4()
                .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(stage.matrixWorld));
            const bounds = new THREE.Sphere();
            const inView = actors.filter(actor => {
                const height = actor.item?.height ?? pedestrianCastHeight(actor.look.sex, pedestrianCastVariant(actor.look) ?? 0);
                bounds.center.copy(actor.root.position).z += height / 2;
                bounds.radius = height * .75; // Include the full stride and arm swing.
                return frustum.intersectsSphere(bounds);
            });
            const cityModels = new Set(inView.flatMap(actor => actor.showsCatalog && actor.item ? [actor.item.id] : []));
            const result = {
                city, seed, visible: inView.length, heroes: inView.filter(a => a.hero).length, appearances: new Set(inView.map(a => a.look.id)).size,
                catalogModels: library?.length ?? 0, renderedCatalogModels: cityModels.size, fallback: fallbackCount,
                mid: inView.filter(a => !a.hero && a.tier === 'mid').length,
                far: inView.filter(a => !a.hero && a.tier === 'far').length, samples: samples.length,
                width: renderer.domElement.width, height: renderer.domElement.height, pixelRatio: renderer.getPixelRatio(),
                gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                fps: 1000 * samples.length / samples.reduce((a, b) => a + b, 0),
                medianMs: sorted[89], p95Ms: sorted[170], calls: renderer.info.render.calls,
                triangles: renderer.info.render.triangles
            };
            hud.textContent = `${result.visible} человек · ${result.fps.toFixed(1)} FPS · p95 ${result.p95Ms.toFixed(1)} мс` +
                (fallbackCount ? ` · резерв: ${fallbackCount}` : '');
            hud.dataset.benchmark = JSON.stringify(result);
            done = true;
        }
    });
}
