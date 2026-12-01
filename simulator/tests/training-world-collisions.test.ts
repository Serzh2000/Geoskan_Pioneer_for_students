import * as THREE from 'three';
import { generateTrainingLayout } from '../public/modules/environment/training/layout.js';
import { trainingHeightAt } from '../public/modules/environment/training/world-plan.js';
import { addWorldVegetation } from '../public/modules/environment/training/world-vegetation.js';
import { obstacleHasCollision } from '../public/modules/physics/collisions.js';
import { createDecalPlan } from '../public/modules/environment/training/decal-plan.js';
import { terrainSurface } from '../public/modules/environment/training/terrain-mesh.js';
import { planTownDetails } from '../public/modules/environment/training/town-details.js';
import { yardFrame, yardModuleBoxes, yardStructures, yardsOf } from '../public/modules/environment/training/yards.js';

test('terrain collision follows local elevation, leaving the launch corridor and air above hills clear',()=>{
    const layout=generateTrainingLayout({profile:'hills',seed:341});
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(layout.size,layout.size),new THREE.MeshBasicMaterial());
    mesh.userData.trainingGround=layout;
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(0,0,.3)])).toBe(false);
    let peak={x:0,y:0,z:0};
    for (let x=-80;x<80;x+=2) for(let y=-80;y<80;y+=2) {
        const z=trainingHeightAt(layout,x,y); if(z>peak.z) peak={x,y,z};
    }
    expect(peak.z).toBeGreaterThan(1);
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(peak.x,peak.y,peak.z-.1)])).toBe(true);
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(peak.x,peak.y,peak.z+.5)])).toBe(false);
    mesh.position.set(25,10,0);
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(peak.x+25,peak.y+10,peak.z-.1)])).toBe(true);
});

test('water is a landing hazard while surrounding dry ground remains usable',()=>{
    const layout=generateTrainingLayout({profile:'mixed',seed:341});
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(layout.size,layout.size),new THREE.MeshBasicMaterial());
    mesh.userData.trainingGround=layout;
    const river=layout.water[0].points[12];
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(river.x,river.y,.1)])).toBe(true);
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(river.x,river.y,3)])).toBe(false);
    expect(obstacleHasCollision(mesh,[new THREE.Vector3(0,0,.1)])).toBe(false);
});

test('instanced trees collide per trunk/crown envelope, never across the entire forest bounding box',()=>{
    const forest=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,4),new THREE.MeshBasicMaterial(),2);
    forest.userData.trainingTrees=[{x:-20,y:0,z:0,radius:1,height:4},{x:20,y:0,z:0,radius:1,height:4}];
    expect(obstacleHasCollision(forest,[new THREE.Vector3(0,0,2)])).toBe(false);
    expect(obstacleHasCollision(forest,[new THREE.Vector3(20,.5,2)])).toBe(true);
    expect(obstacleHasCollision(forest,[new THREE.Vector3(20,0,6)])).toBe(false);
});

test('tree collisions follow the visible prefix shared by bark and foliage', () => {
    const layout = generateTrainingLayout({ profile: 'field', size: 100, seed: 341 });
    layout.objects = Array.from({ length: 12 }, (_, i) => ({
        type: 'tree' as const, variant: 1, x: -44 + i * 8, y: 20, scale: 1, radius: 1
    }));
    const forest = new THREE.Group();
    addWorldVegetation(forest, layout);
    const batches = forest.children.filter((node): node is THREE.InstancedMesh => node instanceof THREE.InstancedMesh);
    expect(batches).toHaveLength(2);
    const [bark, foliage] = batches;
    const matrix = new THREE.Matrix4();
    const samples = layout.objects.map((_, i) => {
        bark.getMatrixAt(i, matrix);
        const sample = new THREE.Vector3().setFromMatrixPosition(matrix);
        foliage.getMatrixAt(i, matrix);
        expect(new THREE.Vector3().setFromMatrixPosition(matrix)).toEqual(sample);
        sample.z += 0.5;
        return sample;
    });

    for (const count of [9, 6, 12]) {
        for (const batch of batches) batch.count = count;
        for (const [i, sample] of samples.entries()) {
            expect(obstacleHasCollision(forest, [sample])).toBe(i < count);
        }
    }
});

test('decorative terrain layers explicitly opt out of collisions',()=>{
    const detail=new THREE.Group(); detail.userData.collidable=false;
    detail.add(new THREE.Mesh(new THREE.BoxGeometry(100,100,20),new THREE.MeshBasicMaterial()));
    const root=new THREE.Group();root.add(detail);
    expect(obstacleHasCollision(root,[new THREE.Vector3(0,0,2)])).toBe(false);
});

test('a scaled preset component remains solid beyond 60 metres from its pivot', () => {
    const terrain = new THREE.Group();
    const prop = new THREE.Group();
    prop.userData.presetSlot = 0;
    prop.userData.collisionBoxes = [[-1, -1, 0, 1, 1, 25]];
    prop.userData.collisionBounds = prop.userData.collisionBoxes[0];
    prop.scale.setScalar(3);
    terrain.add(prop);
    expect(obstacleHasCollision(terrain, [new THREE.Vector3(0, 0, 74)])).toBe(true);
    expect(obstacleHasCollision(terrain, [new THREE.Vector3(0, 0, 76)])).toBe(false);
    expect(obstacleHasCollision(terrain, [new THREE.Vector3(80, 0, 2), new THREE.Vector3(0, 0, 2)])).toBe(true);
});

test('a visual LOD mesh never replaces the solid shape of a preset', () => {
    const root = new THREE.Group(), prop = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 2));
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
    body.visible = false;
    proxy.userData.collidable = false;
    prop.userData.lodFar = true;
    prop.add(body, proxy);
    root.add(prop);
    expect(obstacleHasCollision(root, [new THREE.Vector3(0, 0, .8)])).toBe(true);
    expect(obstacleHasCollision(root, [new THREE.Vector3(3, 0, .8)])).toBe(false);
    prop.visible = false;
    expect(obstacleHasCollision(root, [new THREE.Vector3(0, 0, .8)])).toBe(false);
    prop.userData.lodHidden = true;
    expect(obstacleHasCollision(root, [new THREE.Vector3(0, 0, .8)])).toBe(true);
});

test('modular fences and sheds keep model collisions after batching and lot rotation', () => {
    const layout = generateTrainingLayout({ profile: 'markers', size: 100, seed: 8 });
    layout.objects = [{ type: 'house', x: 32, y: 15, scale: 1, radius: 4, plotDepth: 19, rotation: .62 }];
    layout.town = { parcels: [], parking: [], fields: [] };
    layout.paths = [{ id: 'road', label: 'Road', kind: 'road', width: 6, points: [{ x: 12, y: 1 }, { x: 45, y: 1 }] }];
    const root = new THREE.Group();
    const plan = createDecalPlan(layout, terrainSurface(new THREE.Mesh(new THREE.PlaneGeometry(100, 100))));
    planTownDetails(root, layout, plan);
    plan.finish(); plan.render();
    const yard = yardsOf(layout)[0], { fences, props, walk } = yardStructures(yard, layout), at = yardFrame(yard.prop);
    expect(walk?.from.x).toBeCloseTo(walk!.to.x);
    const gate = fences.find(item => item.asset.endsWith('_Gate'))!;
    const shortened = fences.find(item => item.asset.endsWith('_Span') && item.scaleX! < .95)!;
    const shed = props.find(item => item.asset === 'YardShed')!;
    for (const item of [gate, shortened, shed]) {
        const [x0, y0, z0, x1, y1, z1] = yardModuleBoxes(item)[0];
        const { x, y } = at((x0 + x1) / 2, (y0 + y1) / 2);
        expect(obstacleHasCollision(root, [new THREE.Vector3(x, y, (z0 + z1) / 2)])).toBe(true);
        expect(obstacleHasCollision(root, [new THREE.Vector3(x, y, 4)])).toBe(false);
    }
});
