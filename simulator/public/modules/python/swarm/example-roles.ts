const pairNames = [
    ['02_ping_pong_ping', '02_ping_pong_pong'],
    ['03_broadcast_sender', '03_broadcast_receiver'],
    ['05_follow_leader', '05_follow_follower'],
    ['06_sync_takeoff_commander', '06_sync_takeoff_wingman'],
    ['07_led_show_conductor', '07_led_show_player'],
    ['09_rescue_searcher', '09_rescue_rescuer']
];
const partners = new Map<string, readonly string[]>();
for (const [first, second] of pairNames) {
    partners.set(first, [second]);
    partners.set(second, [first]);
}
partners.set('08_formation_follower', ['05_follow_leader', '08_formation_follower']);

/** Each slot is one other simulated SDK2 board. Discovery and telemetry need only an idle board. */
export function swarmPartnerFiles(path: string): readonly (string | null)[] {
    const stem = path.replace(/\\/g, '/').split('/').pop()?.replace(/^swarm_/, '').replace(/\.py$/i, '') ?? '';
    const roles = partners.get(stem);
    return roles ? roles.map(role => `swarm/swarm_${role}.py`) : [null];
}
