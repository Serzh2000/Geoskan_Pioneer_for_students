import { readFileSync } from 'node:fs';
import type { Plan } from '../public/modules/environment/kudrovo/plan.js';
import { frontGlazingKey, frontKey, shopAtlasLayout, SHOP_FASCIA_HEIGHT, SHOPFRONT_HEIGHT } from '../public/modules/environment/kudrovo/shop-sign-art.js';

const plan = JSON.parse(readFileSync(new URL('../public/assets/maps/kudrovo/kudrovo-plan.json', import.meta.url), 'utf8')) as Plan;

test('the mapped shop catalogue gives its signs more texels inside the existing storefront texture budget', () => {
    const shops = plan.shops!;
    const count = new Set(shops.map(frontKey)).size;
    const original = shopAtlasLayout(count);
    const lettering = shopAtlasLayout(count, 'fascia');
    const glazing = shopAtlasLayout(new Set(shops.map(frontGlazingKey)).size, 'glazing');
    const pixels = ({ columns, rows, width, height }: ReturnType<typeof shopAtlasLayout>) => columns * rows * width * height;
    expect(lettering.width).toBeGreaterThan(original.width * 1.8);
    expect(lettering.height).toBeGreaterThan(original.height * SHOP_FASCIA_HEIGHT / SHOPFRONT_HEIGHT * 1.7);
    expect(pixels(lettering) + pixels(glazing)).toBeLessThanOrEqual(pixels(original));
    for (const { columns, rows, width, height } of [lettering, glazing]) {
        expect(columns * width).toBeLessThanOrEqual(2048);
        expect(rows * height).toBeLessThanOrEqual(2048);
    }
});

test('shared glazing retains widths, display shelves and branded door decals', () => {
    const bakery = { name: 'Пекарня у дома', kind: 'bakery', width: 3.1 };
    expect(frontGlazingKey(bakery)).toBe(frontGlazingKey({ ...bakery, name: 'Булочная' }));
    expect(frontGlazingKey(bakery)).not.toBe(frontGlazingKey({ ...bakery, kind: 'bank', name: 'Банк' }));
    expect(frontGlazingKey(bakery)).not.toBe(frontGlazingKey({ ...bakery, width: 5 }));
    expect(frontGlazingKey({ kind: 'parcel_pickup', width: 3, brand: 'ozon' })).not.toBe(
        frontGlazingKey({ kind: 'parcel_pickup', width: 3, brand: 'wildberries' }));
});
