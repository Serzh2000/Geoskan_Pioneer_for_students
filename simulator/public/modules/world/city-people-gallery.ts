import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { loadCityPedestrian, type AnimatedPedestrian, type PedestrianAnimation } from './animated-pedestrian.js';
import { loadCityPeopleCatalog, type CityAgeGroup, type CityPedestrianItem } from './city-pedestrian-catalog.js';

const ages: Record<CityAgeGroup, string> = { child: 'Дети', teen: 'Подростки', adult: 'Взрослые', elder: 'Пожилые' };
const builds: Record<string, string> = { slim: 'Стройное', medium: 'Среднее', full: 'Полное', athletic: 'Спортивное', stocky: 'Коренастое' };
const motionLabels: Record<PedestrianAnimation, string> = {
    idle: 'Стоять', walk: 'Идти', run: 'Бежать', wait: 'Ждать', talk: 'Разговаривать', sit: 'Сидеть', phone: 'Говорить по телефону'
};
const speeds = { walk: 1.35, run: 2.7 };

type OptionValue = readonly [string, string];

export async function startCityPeopleGallery(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const hud = document.getElementById('hud')!;
    hud.textContent = 'Загружается каталог пешеходов…';
    const catalog = await loadCityPeopleCatalog().catch(() => undefined);
    if (!catalog) {
        hud.textContent = 'Каталог недоступен. ';
        const pilot = document.createElement('a');
        pilot.href = '?pilot';
        pilot.textContent = 'Открыть пилотную галерею';
        hud.append(pilot);
        renderer.render(scene, camera);
        return;
    }

    const panel = document.createElement('section');
    panel.id = 'city-people-gallery';
    panel.setAttribute('aria-label', 'Каталог пешеходов');
    panel.innerHTML = '<div class="city-gallery__filters"></div><div class="city-gallery__pagination"></div>' +
        '<div class="city-gallery__result" role="status" aria-live="polite"></div>';
    document.body.append(panel);
    const filters = panel.querySelector('.city-gallery__filters')!;
    const navigation = panel.querySelector('.city-gallery__pagination')!;
    const result = panel.querySelector('.city-gallery__result')!;
    const stage = new THREE.Group();
    scene.add(stage);
    scene.background = new THREE.Color(0xd7e2ea);
    const fill = new THREE.DirectionalLight(0xfff6ed, 2);
    fill.position.set(4, -7, 4);
    scene.add(fill);

    function select(parent: Element, id: string, label: string, options: readonly OptionValue[]) {
        const container = document.createElement('label');
        container.textContent = label;
        const input = document.createElement('select');
        input.id = id;
        for (const [value, name] of options) input.add(new Option(name, value));
        container.append(input);
        parent.append(container);
        return input;
    }

    const sex = select(filters, 'gallery-sex', 'Пол', [['', 'Все'], ['female', 'Женский'], ['male', 'Мужской']]);
    const age = select(filters, 'gallery-age', 'Возраст', [['', 'Все'], ...Object.entries(ages)]);
    const names = (key: 'build' | 'wardrobe') => Array.from(new Set(catalog.items.map(item => item[key]))).sort();
    const build = select(filters, 'gallery-build', 'Телосложение', [['', 'Все'], ...names('build').map(name => [name, builds[name] ?? name] as const)]);
    const wardrobe = select(filters, 'gallery-wardrobe', 'Одежда', [['', 'Вся'], ...names('wardrobe').map(name => [name, name] as const)]);
    const motion = select(filters, 'gallery-motion', 'Движение', Object.entries(motionLabels));
    const focus = select(filters, 'gallery-focus', 'План', [['', 'Все фигуры']]);
    const previous = document.createElement('button'), next = document.createElement('button'), pause = document.createElement('button');
    previous.type = next.type = pause.type = 'button';
    previous.textContent = 'Назад'; next.textContent = 'Далее'; pause.textContent = 'Пауза';
    const pageLabel = document.createElement('output');
    const pilot = document.createElement('a'), crowd = document.createElement('a');
    pilot.href = '?pilot'; pilot.textContent = 'Пилот: шесть фигур';
    crowd.href = '?crowd=200&map=kudrovo'; crowd.textContent = 'Кудрово: 200 фигур';
    const courtyard = document.createElement('a');
    courtyard.href = '/pedestrians.html'; courtyard.textContent = 'Двор на Областной';
    navigation.append(previous, pageLabel, next, pause, pilot, crowd, courtyard);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI * .495;
    controls.minDistance = .6;
    controls.maxDistance = 24;
    const listings = [...catalog.items].sort((a, b) => a.id.localeCompare(b.id));
    const actors: Array<{ item: CityPedestrianItem; actor: AnimatedPedestrian }> = [];
    let page = 0, token = 0, playing = true;
    const pageSize = () => innerWidth < 650 ? 2 : 6;
    const spacing = 1.32;
    let displayed: CityPedestrianItem[] = [];

    function frame() {
        const width = Math.max(1, displayed.length - 1) * spacing;
        const distance = Math.max(3.3, (width + 1.3) / (2 * camera.aspect * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
        const selected = displayed.findIndex(item => item.id === focus.value);
        const x = selected < 0 ? 0 : (selected - (displayed.length - 1) / 2) * spacing;
        controls.target.set(x, 0, .87);
        camera.position.set(x + distance * .05, selected < 0 ? -distance : -3.1, 1.55);
        controls.update();
    }

    async function refresh() {
        const request = ++token, size = pageSize();
        const subset = listings.filter(item => (!sex.value || item.sex === sex.value) &&
            (!age.value || item.ageGroup === age.value) && (!build.value || item.build === build.value) &&
            (!wardrobe.value || item.wardrobe === wardrobe.value));
        const pages = Math.max(1, Math.ceil(subset.length / size));
        page = Math.min(page, pages - 1);
        const items = subset.slice(page * size, (page + 1) * size);
        displayed = items;
        focus.replaceChildren(new Option('Все фигуры', ''), ...items.map(item => new Option(item.id, item.id)));
        previous.disabled = page === 0;
        next.disabled = page + 1 === pages;
        pageLabel.textContent = `Страница ${page + 1} из ${pages} · ${subset.length} из ${listings.length}`;
        for (const { actor } of actors.splice(0)) actor.dispose();
        result.textContent = items.length ? 'Загружаются фигуры…' : 'Нет персонажей с такими параметрами.';
        panel.dataset.ids = '';
        frame();
        if (!items.length) return;
        const settled = await Promise.allSettled(items.map(async (item, index) => {
            const actor = await loadCityPedestrian(item);
            if (request !== token) { actor.dispose(); return; }
            actor.root.position.x = (index - (items.length - 1) / 2) * spacing;
            actor.root.rotation.z = -Math.PI * .38;
            stage.add(actor.root);
            actors.push({ item, actor });
        }));
        if (request !== token) return;
        const failures = settled.filter(outcome => outcome.status === 'rejected').length;
        panel.dataset.ids = items.filter(item => actors.some(entry => entry.item === item)).map(item => item.id).join(',');
        result.textContent = items.map(item => `${item.id} · ${item.age} л. · ${item.height.toFixed(2)} м`).join('    ') +
            (failures ? `    Не загрузилось: ${failures}` : '');
    }

    for (const control of [sex, age, build, wardrobe]) control.addEventListener('change', () => { page = 0; void refresh(); });
    focus.onchange = frame;
    previous.onclick = () => { page--; void refresh(); };
    next.onclick = () => { page++; void refresh(); };
    pause.onclick = () => { playing = !playing; pause.textContent = playing ? 'Пауза' : 'Продолжить'; };
    let size = pageSize();
    addEventListener('resize', () => {
        renderer.setSize(innerWidth, innerHeight);
        camera.aspect = innerWidth / innerHeight;
        camera.updateProjectionMatrix();
        if (size !== pageSize()) { size = pageSize(); page = 0; void refresh(); }
        else frame();
    });
    hud.hidden = true;
    let last = performance.now();
    renderer.setAnimationLoop(time => {
        const dt = Math.max(0, (time - last) / 1000);
        last = time;
        controls.update();
        const action = motion.value as PedestrianAnimation;
        const speed = action === 'walk' ? speeds.walk : action === 'run' ? speeds.run : 0;
        for (const { actor } of actors) actor.update(action, speed, playing ? dt : 0);
        renderer.render(scene, camera);
    });
    await refresh();
}
