import { drones, type DroneState, type PythonExecutionTarget } from '../core/state.js';
import { droneModelProfile, droneSdk } from '../core/drone-models.js';
import { createScriptFailureError } from '../app/script-execution-notice/error.js';

// Пионер Мини 2 программируется только через pioneer_sdk2, Базовый - через
// pioneer_sdk. Импорт чужой библиотеки ловится до запуска, с номером строки.
const SDK_IMPORT = /^[ \t]*(?:from|import)[ \t]+(pioneer_sdk2?|pioneer_rknn|pioneer_swarm|rclpy|std_msgs|std_srvs|geometry_msgs|sensor_msgs|builtin_interfaces|gs_interfaces|gs_core)\b/gm;
// ROS 2 (rclpy и пакеты сообщений gs_core) - часть pioneer_sdk2: доступен там же, где SDK2.
const ROS2_LIBRARIES = new Set(['rclpy', 'std_msgs', 'std_srvs', 'geometry_msgs', 'sensor_msgs', 'builtin_interfaces', 'gs_interfaces', 'gs_core']);

/** Some lessons use browser-only assets. Keep the saved interpreter choice for the next program. */
export function executionTargetForProgram(code: string, configured: PythonExecutionTarget): PythonExecutionTarget {
    return code.startsWith('# @simulator-browser\n') || code.startsWith('# @simulator-browser\r\n') ? 'browser' : configured;
}

export function checkPythonSdkForDrone(droneId: string, code: string, selection: Pick<DroneState, 'model' | 'pythonSdk'> | undefined = drones[droneId]): void {
    const profile = droneModelProfile(selection?.model);
    const sdk = droneSdk(selection);
    for (const match of code.matchAll(SDK_IMPORT)) {
        const library = match[1];
        // pioneer_rknn (нейросети на борту) идёт в комплекте с pioneer_sdk2 и есть только у Мини 2.
        const isRos2 = ROS2_LIBRARIES.has(library);
        // Swarm Kit (pioneer_swarm) - тоже часть SDK2: swarm-server есть на Мини 2 и на Базовом с Radxa.
        const isSwarm = library === 'pioneer_swarm';
        const allowed = isRos2 || isSwarm
            ? sdk === 'pioneer_sdk2'
            : library === 'pioneer_rknn'
                ? sdk === 'pioneer_sdk2' && profile.id === 'pioneer-mini2'
                : library === sdk;
        if (allowed) continue;
        const line = code.slice(0, match.index ?? 0).split('\n').length;
        const message = isSwarm
            ? `Для дрона «${drones[droneId]?.name ?? profile.title}» выбран язык «Python · SDK1», а в программе pioneer_swarm (Swarm Kit). `
                + 'Рой Swarm Kit входит в «Python · SDK2»: выберите его в панели «Рой» (у Пионера Базового для этого нужна Radxa Zero 3W).'
            : isRos2
            ? `Для дрона «${drones[droneId]?.name ?? profile.title}» выбран язык «Python · SDK1», а в программе ${library} (ROS 2). `
                + 'ROS 2 входит в «Python · SDK2»: выберите его в панели «Рой» (у Пионера Базового для этого нужна Radxa Zero 3W) или используйте pioneer_sdk.'
            : library === 'pioneer_rknn'
            ? `pioneer_rknn - библиотека Пионера Мини 2 (нейросети на борту). Для дрона «${profile.title}» её нет: добавьте дрон «Пионер Мини 2» на панели «Рой».`
            : `Для дрона «${drones[droneId]?.name ?? profile.title}» выбран язык «Python · ${sdk === 'pioneer_sdk2' ? 'SDK2' : 'SDK1'}», а в программе ${library}. `
                + `Подключите ${sdk}: from ${sdk} import Pioneer - или выберите другой язык в панели «Рой».`;
        throw createScriptFailureError('runtime', message, { line, column: null, details: match[0].trim() });
    }
}
