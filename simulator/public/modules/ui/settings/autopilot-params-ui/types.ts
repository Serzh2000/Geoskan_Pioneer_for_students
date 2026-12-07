export type FlashMessage = {
    kind: 'info' | 'success' | 'error';
    text: string;
};

/** Значение, которое сейчас в поле, и причина, почему его нельзя сохранить. Профиль при этом не меняется. */
export type DraftState = {
    value: string;
    error: string;
};

export type SectionKey = 'flight' | 'sensors' | 'hardware' | 'system';
/** Раздел окна по цели пользователя: настроить симулятор или обменяться настройками с настоящим дроном. */
export type ParamsSection = 'sim' | 'drone';
/**
 * Экран окна. sim и drone — что можно сделать в разделе; wizard — один шаг быстрой настройки; editor — все параметры;
 * pick — что записать на дрон; preview — что изменится; done — профиль симулятора обновлён.
 */
export type ParamsView = ParamsSection | 'wizard' | 'editor' | 'pick' | 'preview' | 'done';
/** Зачем показан предпросмотр: применить настройки в симулятор или записать их на дрон. */
export type PreviewAim = 'to-sim' | 'to-drone';
export type FilterMode = 'all' | 'simulated' | 'documented' | 'changed' | 'invalid';

export type SectionMeta = {
    title: string;
    description: string;
    groups: string[];
};

export type AutopilotSourceResponse = {
    fileName: string;
    /** Путь на диске сервера: приходит только когда запись исходного файла разрешена. */
    filePath?: string;
    /** Можно ли записывать исходный файл на этом сервере (локально да, на общем сервере нет). */
    writable?: boolean;
    content: string;
    updatedAt?: string;
};
