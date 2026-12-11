import { auditPilotSeed } from './helpers/kudrovo-pilot-seed-audit.js';

test.each([{ seed: 35, duration: 132 }, { seed: 65536, duration: 451 }])(
    'seed $seed clears a short path when a stopped resident blocks the usual lane',
    ({ seed, duration }) => {
        const audit = auditPilotSeed(seed, duration);
        expect(audit.seconds).toBe(duration);
        expect(audit.recoveries).toBeGreaterThan(0);
        expect(audit.maxUnplannedWait).toBeLessThanOrEqual(10);
        expect(audit.carsPassed).toBeGreaterThan(0);
        expect(audit.carsStopped).toBeGreaterThan(0);
    },
    30000,
);
