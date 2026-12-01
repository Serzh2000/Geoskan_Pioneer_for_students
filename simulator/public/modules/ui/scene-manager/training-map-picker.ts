import {
    DEFAULT_TRAINING_DENSITY, generateTrainingLayout, randomTrainingSeed, TRAINING_GENERATOR_VERSION,
    TRAINING_PROFILE_LABELS, TRAINING_PROFILES, type TrainingLayout, type TrainingProfile
} from '../../environment/training/layout.js';

function drawPlan(canvas: HTMLCanvasElement, plan: TrainingLayout) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    const scale = (height - 24) / plan.size;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(scale, 0, 0, -scale, width / 2, height / 2);
    const half = plan.size / 2;
    ctx.fillStyle = '#cbd7b4';
    ctx.fillRect(-half, -half, plan.size, plan.size);
    ctx.fillStyle = '#e0e6c9';
    ctx.fillRect(-plan.corridorHalfWidth, -half, plan.corridorHalfWidth * 2, plan.size);
    const line = (points: { x: number; y: number }[], colour: string, width: number, filled = false) => {
        ctx.beginPath();
        points.forEach(({ x, y }, i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
        if (filled) {
            ctx.fillStyle = colour;
            ctx.fill();
        } else {
            ctx.strokeStyle = colour;
            ctx.lineWidth = Math.max(1 / scale, width);
            ctx.stroke();
        }
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(-half, -half, plan.size, plan.size);
    ctx.clip();
    ctx.lineJoin = 'round';
    for (const water of plan.water) line(water.points, '#639bb2', water.width, water.kind === 'lake');
    for (const path of [...plan.paths].reverse()) {
        line(path.points, path.kind === 'rail' ? '#655d55' : path.kind === 'footpath' ? '#a5a391' : '#6d7479', path.width);
    }
    for (const prop of plan.objects) {
        ctx.fillStyle = prop.type === 'aruco' || prop.type === 'pad' ? '#244a73' :
            prop.type === 'tree' ? '#55795c' : prop.type === 'building' || prop.type === 'house' ? '#875e49' : '#8d8263';
        const r = Math.max((prop.type === 'aruco' || prop.type === 'pad' ? 2 : .7) / scale, prop.radius * .45);
        ctx.fillRect(prop.x - r, prop.y - r, r * 2, r * 2);
    }
    ctx.restore();
}

/** Both editor entry points apply the very same plan that was drawn. */
export function openTrainingMapPicker(type: string, apply: (plan: TrainingLayout) => boolean, replacing: boolean) {
    const profile = type.slice(9) as TrainingProfile;
    if (!type.startsWith('training-') || !TRAINING_PROFILES.includes(profile)) return;
    const dialog = document.querySelector<HTMLDialogElement>('#training-map-picker');
    if (!dialog || dialog.open) return;
    const get = <T extends HTMLElement>(name: string) => dialog.querySelector<T>(`#training-map-${name}`)!;
    const seed = get<HTMLInputElement>('seed'), size = get<HTMLInputElement>('size'), density = get<HTMLInputElement>('density');
    const confirm = get<HTMLButtonElement>('apply'), copy = get<HTMLButtonElement>('copy'), reroll = get<HTMLButtonElement>('reroll');
    const canvas = get<HTMLCanvasElement>('plan'), status = get('status');
    const controller = new AbortController(), listen = { signal: controller.signal };
    const readyText = replacing ? 'При применении карта на сцене будет заменена.' : '';
    const previousFocus = document.activeElement as HTMLElement | null;
    let plan: TrainingLayout | undefined, timer: number | undefined, lastSeed = randomTrainingSeed();

    get('profile').textContent = TRAINING_PROFILE_LABELS[profile];
    seed.value = String(lastSeed);
    size.value = '600';
    density.value = String(Math.round(DEFAULT_TRAINING_DENSITY * 100));
    const refresh = (delay = 160) => {
        window.clearTimeout(timer);
        plan = undefined;
        confirm.disabled = true;
        const seedValue = Number(seed.value.trim()), sizeValue = size.valueAsNumber;
        const validSeed = /^\d+$/.test(seed.value.trim()) && seedValue === (seedValue >>> 0);
        const validSize = Number.isInteger(sizeValue) && sizeValue >= 40 && sizeValue <= 600;
        seed.setAttribute('aria-invalid', String(!validSeed));
        size.setAttribute('aria-invalid', String(!validSize));
        copy.disabled = !validSeed;
        get('density-value').textContent = `${density.value}%`;
        status.textContent = !validSeed ? 'Введите целое число от 0 до 4 294 967 295.' :
            !validSize ? 'Введите размер от 40 до 600 м.' : 'Строим план…';
        if (!validSeed || !validSize) return;
        lastSeed = seedValue;
        timer = window.setTimeout(() => {
            try {
                const next = generateTrainingLayout({ profile, seed: seedValue, size: sizeValue,
                    density: Number(density.value) / 100, generatorVersion: TRAINING_GENERATOR_VERSION });
                drawPlan(canvas, next);
                plan = next;
                confirm.disabled = false;
                status.textContent = readyText;
            } catch {
                status.textContent = 'Не удалось построить план. Выберите другой вариант.';
            }
        }, delay);
    };
    for (const field of [seed, size, density]) field.addEventListener('input', () => refresh(), listen);
    reroll.addEventListener('click', () => {
        seed.value = String(randomTrainingSeed(lastSeed));
        refresh(0);
    }, listen);
    copy.addEventListener('click', async () => {
        const value = seed.value.trim();
        try {
            await navigator.clipboard.writeText(value);
            if (dialog.open && !controller.signal.aborted && seed.value.trim() === value) status.textContent = 'Сид скопирован.';
        } catch {
            if (!dialog.open || controller.signal.aborted) return;
            seed.focus();
            seed.select();
            status.textContent = 'Сид выделен. Нажмите Ctrl+C, чтобы скопировать.';
        }
    }, listen);
    const close = () => {
        window.clearTimeout(timer);
        controller.abort();
        dialog.close();
        previousFocus?.focus();
    };
    confirm.addEventListener('click', () => {
        if (!plan) return;
        try {
            if (apply(plan)) { close(); return; }
        } catch {
            // Keep the current variant available for retry.
        }
        status.textContent = 'Не удалось применить карту. Попробуйте ещё раз.';
    }, listen);
    get('close').addEventListener('click', close, listen);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, listen);
    if (dialog.parentElement !== document.body) document.body.append(dialog);
    dialog.showModal();
    seed.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    canvas.getContext('2d')?.reset?.();
    refresh(0);
}
