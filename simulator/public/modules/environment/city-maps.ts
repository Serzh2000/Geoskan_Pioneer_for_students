export const CITY_MAPS = { 'map-kudrovo': 'Кудрово', 'map-petersburg': 'Санкт-Петербург' } as const;
export type CityMap = keyof typeof CITY_MAPS;

export function isFixedCityMap(type: string): type is CityMap {
    return Object.prototype.hasOwnProperty.call(CITY_MAPS, type);
}
