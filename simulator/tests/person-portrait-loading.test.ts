import { jest } from '@jest/globals';
import * as THREE from 'three';
import { faceMaterial } from '../public/modules/world/person-close-face.js';

test('a portrait retains its decoded atlas while the full image is pending or fails, and releases replaced textures', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis,'document');
    let finish: ((texture: THREE.Texture<HTMLImageElement>) => void) | undefined;
    let reject: (() => void) | undefined;
    const pending = new THREE.Texture<HTMLImageElement>();
    const disposePending = jest.spyOn(pending, 'dispose');
    const request = jest.spyOn(THREE.TextureLoader.prototype,'load').mockImplementation((_url,loaded,_progress,onError) => {
        finish = loaded;
        reject = () => onError?.(new Error('offline'));
        return pending;
    });
    Object.defineProperty(globalThis,'document',{configurable:true,value:{createElementNS(){}}});
    try {
        const material = faceMaterial();
        const preview = material.map as THREE.DataTexture;
        expect(preview.isDataTexture).toBe(true);
        const image = preview.image;
        expect([image.width,image.height]).toEqual([256,256]);
        const rgba = image.data as Uint8Array;
        expect(rgba.some((v,i)=>i%4===3 && v===0)).toBe(true);
        expect(rgba.some((v,i)=>i%4===3 && v===255)).toBe(true);
        reject!();
        expect(material.map).toBe(preview);
        expect(disposePending).toHaveBeenCalledTimes(1);
        const disposePreview = jest.spyOn(preview, 'dispose');
        const version = material.version, full = new THREE.Texture<HTMLImageElement>();
        finish!(full);
        expect(material.map).toBe(full);
        expect(material.version).toBeGreaterThan(version);
        expect(material.map!.colorSpace).toBe(THREE.SRGBColorSpace);
        expect(disposePreview).toHaveBeenCalledTimes(1);
    } finally {
        request.mockRestore();
        if (original) Object.defineProperty(globalThis,'document',original);
        else Reflect.deleteProperty(globalThis,'document');
    }
});
