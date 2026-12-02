export const exampleTopics = [
    'Первые шаги', 'Полёт и маршруты', 'Навигация и высота', 'Датчики и измерения',
    'Световая индикация', 'Логика и события', 'Камера и зрение', 'Прикладные задачи'
] as const;
export type ExampleTopic = typeof exampleTopics[number];

const byFolder: Record<string, ExampleTopic> = {
    '01_start': 'Первые шаги', '01_python_basics': 'Первые шаги', '02_pioneer_sdk': 'Первые шаги',
    '02_flight': 'Полёт и маршруты', '03_flight_control': 'Полёт и маршруты', '06_missions': 'Полёт и маршруты',
    advanced_navigation: 'Навигация и высота', '@tutorial': 'Навигация и высота',
    '02_sensors': 'Датчики и измерения', '03_rc_control': 'Датчики и измерения',
    '05_sensors': 'Датчики и измерения', get_telemetry: 'Датчики и измерения',
    '05_leds': 'Световая индикация', '03_leds': 'Световая индикация',
    '04_language': 'Логика и события', '04_logic': 'Логика и события', '06_events': 'Логика и события',
    aruco_examples: 'Камера и зрение', camera_examples: 'Камера и зрение',
    PioneerHumanTracking: 'Камера и зрение', collection: 'Камера и зрение',
    '07_projects': 'Прикладные задачи', swarm: 'Прикладные задачи', group_flight_examples: 'Прикладные задачи',
    exercises: 'Прикладные задачи', mission_examples: 'Полёт и маршруты'
};

// The flat SDK and Bricks collections mix lessons from several chapters.
const byName: Partial<Record<string, ExampleTopic>> = {};
const namedTopics: Partial<Record<ExampleTopic, string[]>> = {
    'Первые шаги': ['sdk2_01_connect', 'sdk2_02_takeoff_land', 'sdk2_09_safe_start', '03_arm_disarm_safe', '04_takeoff_hover_land', 'ros2_01_flight_cycle'],
    'Полёт и маршруты': ['sdk2_03_square', 'sdk2_05_manual_speed', '05_square_mission', '06_body_fixed_moves', '07_circle_face_center', '08_manual_speed', 'ros2_03_cmd_vel_square', 'timed-square-flight', 'u05_polet_kvadrat'],
    'Навигация и высота': ['ros2_07_navigation_system', 'sdk2_10_gnss_route', 'sdk2_12_gps_and_params', 'mission_kudrovo_gnss', 'u04_svetofor_vysoty'],
    'Датчики и измерения': ['sdk2_08_sensors', 'sdk2_11_rc_channels', '10_telemetry_logger', '10b_plot_log', '12_rc_ramp', 'ros2_02_telemetry', 'ros2_08_sensor_logger', 'ros2_09_rc_channels', 'missions_telemetry', 'u03_telemetriya'],
    'Световая индикация': ['02_led_effects', 'ros2_04_led', 'example_of_matrix', 'u01_svetodiody', 'u02_beguschiy_ogon'],
    'Логика и события': ['09_events', 'sdk2_04_events', 'sdk2_13_rc_trigger', '13_rc_trigger_modes', 'ros2_10_mission_state_machine', 'missions_failsafe']
};
for (const topic of exampleTopics) {
    for (const stem of namedTopics[topic] ?? []) byName[stem] = topic;
}

export function topicForExample(path: string, modules: readonly string[]): ExampleTopic {
    const parts = path.split('/');
    const stem = parts.at(-1)!.replace(/\.[^.]+$/, '');
    if (Object.hasOwn(byName, stem)) return byName[stem]!;
    if (Object.hasOwn(byFolder, parts[0])) return byFolder[parts[0]];
    if (modules.includes('camera') || modules.includes('npu') || modules.includes('servo')) return 'Камера и зрение';
    if (modules.includes('gnss') || modules.includes('barometer')) return 'Навигация и высота';
    if (modules.includes('laser') || modules.includes('ranger')) return 'Датчики и измерения';
    return 'Прикладные задачи';
}
