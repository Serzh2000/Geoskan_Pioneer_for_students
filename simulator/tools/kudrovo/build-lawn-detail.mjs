// Convert the verified Poly Haven colour scan into a neutral, tileable detail map.
// Usage: node tools/kudrovo/build-lawn-detail.mjs path/to/leafy_grass_diff_1k.jpg
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = await readFile(process.argv[2]);
if (createHash('sha256').update(source).digest('hex') !== 'cfa40bc9d9417d1852db8753a8d5917f110c40101179f63543c382e39bc05e4a') {
    throw new Error('Expected the original 1K Leafy Grass diffuse JPG');
}
const { data, info } = await sharp(source).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const light = new Float32Array(info.width * info.height);
const green = new Float32Array(light.length);
let mean = 0, greenMean = 0;
for (let i = 0; i < light.length; i++) {
    const [r, g, b] = data.subarray(i*3, i*3+3);
    light[i] = .2126*r + .7152*g + .0722*b;
    green[i] = (g - r) / Math.max(30, light[i]);
    mean += light[i]; greenMean += green[i];
}
mean /= light.length; greenMean /= light.length;
const byte = n => Math.min(255, Math.max(0, Math.round(n)));
for (let i = 0; i < light.length; i++) {
    const value = byte(128 + 154*(light[i]/mean - 1));
    data[i*3] = value;
    data[i*3+1] = byte(128 + 200*(green[i] - greenMean));
    data[i*3+2] = value;
}
const output = new URL('../../public/assets/maps/kudrovo/lawn-detail.webp', import.meta.url);
await sharp(data, { raw: info }).webp({ quality: 86, effort: 6, smartSubsample: true }).toFile(fileURLToPath(output));
