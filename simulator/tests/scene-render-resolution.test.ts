import * as THREE from 'three';
import { canvasPixelRatio, followDroneWithSun, LOW_TIER, MAX_TIER, resolutionTrial } from '../public/modules/scene/core/quality.js';

test('a capped 30 Hz display recovers native pixels when lowering the resolution did not improve frame times',()=>{
    const trial=resolutionTrial(null,2,LOW_TIER,33.3,4000);
    expect(trial?.native).toBe(false);
    expect(resolutionTrial(trial,MAX_TIER,MAX_TIER,33.3,2000)?.native).toBe(false);
    const recovered=resolutionTrial(trial,MAX_TIER,MAX_TIER,33.5,4000);
    expect(recovered?.native).toBe(true);
    expect(canvasPixelRatio(MAX_TIER,1,1920*1080,!!recovered?.native)).toBe(1);
    expect(resolutionTrial(recovered,MAX_TIER,MAX_TIER,48,6500)?.native).toBe(false);
    expect(resolutionTrial(trial,MAX_TIER,MAX_TIER,23,5000)?.native).toBe(false);
    expect(resolutionTrial(recovered,LOW_TIER,2,16.7,18000)).toBeNull();
});

test('high quality supersamples thin edges within its budget and preserves native HiDPI and manual low',()=>{
    expect(canvasPixelRatio(0,1,960*640)).toBe(1.5);
    expect(canvasPixelRatio(0,1,3840*2160)).toBe(1);
    expect(canvasPixelRatio(0,2,1920*1080)).toBe(2);
    expect(canvasPixelRatio(LOW_TIER,1,960*640)).toBe(.85);
});

test('regional shadow depth retains millimetre bias and follows an aircraft above the city',()=>{
    const sun=new THREE.DirectionalLight();
    sun.position.set(-12000,-8000,24000);
    sun.shadow.camera.far=180000;
    sun.shadow.camera.right=50000;
    const direction=sun.position.clone().normalize();
    followDroneWithSun(sun,new THREE.Vector3(19000,12000,100),2048);
    const offset=sun.position.clone().sub(sun.target.position);
    expect(offset.length()).toBeCloseTo(700,4);
    expect(offset.normalize().distanceTo(direction)).toBeLessThan(1e-8);
    expect(sun.target.position.z).toBeCloseTo(100,1);
    expect(Math.abs(sun.shadow.bias)*(sun.shadow.camera.far-sun.shadow.camera.near)).toBeLessThanOrEqual(.00301);
});
