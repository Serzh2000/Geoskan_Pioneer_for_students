/** Capture the same mapped lawn and crossing at 1:1 pixels before/after a material change. */
const { chromium } = require('playwright-core');
const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const assert = require('node:assert/strict');
const plan = require('../public/assets/maps/kudrovo/kudrovo-plan.json');

function groundViews() {
    const views = {};
    for (const kind of ['asphalt','paving_stones','bricks','concrete:plates','gravel','compacted','wood','sand']) {
        const segments = [];
        for (const road of plan.roads.filter(r => !r.covered && !r.bridge && r.surface === kind)) {
            for (const line of road.surfaceLines ?? road.lines) {
                for (let i=1; i<line.length; i++) {
                    const [x,y]=line[i-1], [xx,yy]=line[i], length=Math.hypot(xx-x,yy-y);
                    if (length >= 5) segments.push({x:(xx+x)/2+612,y:(yy+y)/2+383, length, width:road.width });
                }
            }
        }
        const site = segments.sort((a,b) => Math.min(20,b.length)*b.width - Math.min(20,a.length)*a.width)[0];
        if (site) views[kind.replace(':','-')] = [[site.x,site.y,3.25],[site.x,site.y,0]];
    }
    const parking=plan.zones.find(z=>z.kind==='parking' && z.rings[0].length===5);
    const ring=parking.rings[0].slice(0,4);
    const x=ring.reduce((s,p)=>s+p[0]/4,612), y=ring.reduce((s,p)=>s+p[1]/4,383);
    views.parking=[[x,y,14],[x,y,0]];
    const bank=plan.water.find(w=>w.kind==='reservoir' && w.rings).rings[0][0];
    views.shore=[[bank[0]+612,bank[1]+383,9],[bank[0]+612,bank[1]+383,0]];
    return views;
}

async function main() {
    const output = process.argv[2];
    if (!output) throw Error('Provide an output directory');
    await mkdir(output, { recursive: true });
    const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist'] });
    try {
        const page = await browser.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1 });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', msg => {
            if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) errors.push(msg.location().url + ' ' + msg.text());
        });
        const url = new URL('modules/environment/map-preview.html', process.env.SIMULATOR_URL || 'http://127.0.0.1:5188/');
        if (process.argv.includes('--reference-ground')) {
            // Select the original baked-ground path while retaining the exact same city, camera and WebGL context.
            await page.route(/\/kudrovo\/surfaces\.(?:ts|js)(?:\?.*)?$/, async route => {
                const response = await route.fetch();
                const source = await response.text();
                const reference = source.replace(/(function addGround\([^)]*\)\s*\{)/, '$1\ndetailedCity = false;');
                assert.notEqual(reference, source, 'Reference ground switch missing');
                await route.fulfill({ response, body: reference });
            });
        }
        await page.goto(url.href);
        await page.waitForFunction(() => window.ready);
        await page.evaluate(() => MP.loadKudrovo());
        const laneX = 612+(-327.1-309.1)/2, laneY=383+(679.7+646.2)/2;
        const views = {
            'lane-lines': [[laneX,laneY,26],[laneX,laneY,0]],
            'lane-lines-oblique': [[laneX-7,laneY+14,9],[laneX,laneY,0]],
            'crossing': [[263.9, 1106.5, 12], [263.9, 1106.5, 0]],
            'crossing-oblique': [[267.2, 1095.8, 8.4], [263.9, 1106.5, 0]],
            'lawn': [[299.3, 1093.8, 2.5], [299.3, 1093.8, 0]],
            'lawn-oblique': [[299.3, 1091.4, 1.5], [299.3, 1094, 0]],
            'block-50m': [[1015, 1064, 50], [915, 960, 18]],
            'block-100m': [[1015, 1064, 100], [915, 960, 18]],
            ...groundViews()
        };
        const results = {};
        for (const [name, view] of Object.entries(views)) {
            if (process.argv.includes('--lanes-only') && !name.startsWith('lane-lines')) continue;
            const metrics = await page.evaluate(async ({view:[eye, target],name}) => {
                MP.look(eye, target);
                if (name==='lane-lines') {
                    MP.camera.up.set(18,-33.5,0).normalize();
                    MP.camera.lookAt(...target);
                    MP.camera.updateMatrixWorld();
                }
                if (MP.scene.getObjectByName('Кудрово · дорожная разметка')) {
                    // Wait for the shared detail texture to decode before capturing a static view.
                    for (let i = 0; i < 180; i++) {
                        if (!performance.getEntriesByType('resource').every(r => !r.name.includes('lawn-detail'))) break;
                        await new Promise(requestAnimationFrame);
                    }
                }
                for (let i = 0; i < 4; i++) {
                    await new Promise(requestAnimationFrame);
                    MP.renderer.render(MP.scene, MP.camera);
                }
                const v = new MP.THREE.Vector3();
                const pixels = [];
                // Sample perpendicular to the stripes drawn on Oblastnaya, through their centre line.
                for (let i = 0; i <= 800; i++) {
                    const t = (i - 400) / 100;
                    v.set(263.9 - Math.sin(-1.214) * t, 1106.5 + Math.cos(-1.214) * t, .01).project(MP.camera);
                    pixels.push([Math.round((v.x + 1) * innerWidth / 2), Math.round((1 - v.y) * innerHeight / 2)]);
                }
                return { pixels, stats: MP.stats(), png: MP.renderer.domElement.toDataURL().split(',')[1] };
            }, {view,name});
            const png = Buffer.from(metrics.png,'base64');
            await writeFile(path.join(output, name + '.png'), png);
            const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
            const grey = (x, y) => {
                const i = (y * info.width + x) * info.channels;
                return data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722;
            };
            results[name] = { view, stats: metrics.stats };
            if (name === 'lane-lines') {
                // Across the central carriageway, 5.7 m wide: excludes kerbs, covers both lane dividers.
                const medians = [], p90 = [];
                for (const left of [416,502]) {
                    const transitions = [];
                    // Scan the interiors of two successive dashes on each divider (58 scanlines per divider).
                    for (const top of [120,350]) for (let y=top; y<top+29; y++) {
                        const values = Array.from({length:36},(_,i)=>grey(left+i,y));
                        const low = values.slice(0,7).sort((a,b)=>a-b)[3];
                        const contrast = Math.max(...values) - low;
                        assert.ok(contrast > 40,'Expected road paint at the sampled coordinates');
                        const end = values.findIndex(v=>v>=low+.9*contrast);
                        const start = values.slice(0,end).findLastIndex(v=>v<=low+.1*contrast);
                        assert.ok(start>=0 && end>start,'Incomplete road-to-paint transition');
                        transitions.push(end-start-1);
                    }
                    transitions.sort((a,b)=>a-b);
                    medians.push(transitions[Math.floor(transitions.length*.5)]);
                    p90.push(transitions[Math.floor(transitions.length*.9)]);
                }
                results[name].leadingEdgesPx={median:medians,p90,scanlinesPerDivider:58};
                if (process.argv.includes('--verify')) assert.ok(Math.max(...p90)<=2,
                    'Both neighbouring lane markings must have a sharp leading edge');
                if (process.argv.includes('--verify')) {
                    const motion = await page.evaluate(() => {
                        const camera = MP.camera, start = camera.position.clone();
                        const metresPerPixel = 2*start.z*Math.tan(camera.fov*Math.PI/360)/innerHeight;
                        const right = new MP.THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
                        const strip = document.createElement('canvas');
                        strip.width=140; strip.height=12;
                        const ctx = strip.getContext('2d',{willReadFrequently:true});
                        const frames=[];
                        try {
                            for (let step=0;step<=16;step++) {
                                camera.position.copy(start).addScaledVector(right,metresPerPixel*step/16);
                                MP.renderer.render(MP.scene,camera);
                                ctx.drawImage(MP.renderer.domElement,410,132,140,12,0,0,140,12);
                                const rgba = ctx.getImageData(0,0,140,12).data;
                                const cols = Array.from({length:140},(_,x)=>{
                                    let sum=0;
                                    for(let y=0;y<12;y++) sum+=rgba[4*(x+140*y)+1];
                                    return sum/12;
                                });
                                frames.push([4,90].map(left=>{
                                    const floor=cols.slice(left,left+8).reduce((s,n)=>s+n,0)/8;
                                    let ink=0,moment=0;
                                    for(let x=left+9;x<left+34;x++) {
                                        const weight=Math.max(0,cols[x]-floor-10);
                                        ink+=weight; moment+=weight*x;
                                    }
                                    return {ink,center:moment/ink};
                                }));
                            }
                        } finally {
                            camera.position.copy(start);
                            MP.renderer.render(MP.scene,camera);
                        }
                        return [0,1].map(j=>{
                            const ink=frames.map(f=>f[j].ink), c=frames[0][j].center;
                            return {brightnessRange:(Math.max(...ink)-Math.min(...ink))/ink[0],
                                maxCenterErrorPx:Math.max(...frames.map((f,i)=>Math.abs(f[j].center-(c-i/16))))};
                        });
                    });
                    for (const mark of motion) assert.ok(mark.brightnessRange<.15 && mark.maxCenterErrorPx<.65,
                        'Lane divider lost coverage while the camera moved one pixel: '+JSON.stringify(mark));
                    results[name].subpixelMotion = motion;
                }
            }
            if (name === 'crossing') {
                const profile = metrics.pixels.map(([x, y]) => grey(x, y));
                const sorted = profile.slice().sort((a,b) => a-b);
                const low = sorted[80], high = sorted[720];
                const edges = [];
                let start = -1;
                for (let i = 0; i < profile.length; i++) {
                    const mid = profile[i] > low + .1*(high-low) && profile[i] < high - .1*(high-low);
                    if (mid && start < 0) start = i;
                    if (!mid && start >= 0) {
                        if (start > 0 && (profile[start-1] < (high+low)/2) !== (profile[i] < (high+low)/2)) edges.push(i-start);
                        start = -1;
                    } else if (!mid && i && Math.abs(profile[i]-profile[i-1]) > .8*(high-low)) edges.push(0);
                }
                edges.sort((a,b) => a-b);
                results[name].contrast = +(high-low).toFixed(2);
                results[name].edges = edges.length;
                results[name].medianTransitionCm = edges[Math.floor(edges.length/2)];
                if (process.argv.includes('--verify')) {
                    assert.ok(high-low > 35 && edges.length >= 10 && edges[Math.floor(edges.length/2)] <= 5,
                        'Zebra paint must have distinct, sharp edges');
                }
            }
            if (name === 'lawn') {
                let sum = 0, count = 0;
                for (let y=180; y<460; y++) for (let x=340; x<620; x++) {
                    sum += Math.abs(grey(x, y) - grey(x+2, y+1));
                    count++;
                }
                results[name].localContrast = +(sum/count).toFixed(3);
                if (process.argv.includes('--verify')) assert.ok(sum/count > 4, 'Lawn detail is missing at 2.5 metres');
            }
        }
        if (process.argv.includes('--flight')) results.flight = await page.evaluate(async () => {
            const route = async height => {
                const base = [263.9,1106.5,height];
                const facing = [269,1114,height*.3];
                MP.look(base,facing,{far:900});
                const intervals = [], cpu = [];
                let last = 0;
                for (let i=0; i<246; i++) {
                    const t = await new Promise(requestAnimationFrame);
                    MP.camera.position.set(base[0]+i*.13,base[1]+i*.019,height);
                    MP.camera.lookAt(facing[0]+i*.13,facing[1]+i*.019,facing[2]);
                    const start=performance.now();
                    MP.renderer.render(MP.scene,MP.camera);
                    if (i>=6) { intervals.push(t-last); cpu.push(performance.now()-start); }
                    last=t;
                }
                const quantile = (list,q)=>list.toSorted((a,b)=>a-b)[Math.floor(q*(list.length-1))];
                return {height,frames:intervals.length,fps:1000*intervals.length/intervals.reduce((s,n)=>s+n,0),
                    p95:quantile(intervals,.95),cpuP95:quantile(cpu,.95),stats:MP.stats()};
            };
            const samples=[];
            for (const height of [2,12,50,100]) samples.push(await route(height));
            return samples;
        });
        await writeFile(path.join(output, 'measurements.json'), JSON.stringify(results, null, 2));
        assert.deepEqual(errors, []);
        console.log(JSON.stringify(results));
    } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
