declare const __CITY_PEOPLE_PATH__: string;

/** Keep glTF images next to their models, including when served from a versioned build. */
export function cityPedestrianAssetUrl(file: string) {
    const directory = typeof __CITY_PEOPLE_PATH__ === 'string' ? __CITY_PEOPLE_PATH__ : '/assets/models/people/city';
    return directory + '/' + file;
}
