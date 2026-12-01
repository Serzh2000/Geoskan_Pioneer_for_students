import type { Point2 } from '../environment/training/geography.js';

export type TransitStop = Point2 & { id: number; node: number; platform: Point2; stands?: Point2[] };
export type TransitDoor = Point2 & { heading: number };
export const BUS_DOOR_X = 3.65, BUS_DOOR_Y = -1.27;

type Rider = {
    id: number; to: number;
    ready(door: TransitDoor): boolean;
    board(bus: number): void;
    leave(stop: TransitStop, door: TransitDoor): void;
};
export type TransitBus = {
    id: number; capacity: number; stop: number | null; door: TransitDoor | null; open: boolean;
    passengers: Map<number, Rider>; served: number; clock: number; interval: number; exitGrace: number;
};

/** Queues belong to platforms, passengers to runs. Moving a passenger is an atomic queue/manifest transfer. */
export class Transit {
    readonly stops: Map<number, TransitStop>;
    readonly buses = new Map<number, TransitBus>();
    private readonly queues = new Map<number, Rider[]>();
    private readonly waiting = new Map<number, number>();
    private readonly aboard = new Map<number, number>();
    constructor(stops: readonly TransitStop[]) { this.stops = new Map(stops.map(stop => [stop.id, stop])); }

    addBus(id: number, capacity = 18): TransitBus {
        const existing = this.buses.get(id);
        if (existing) return existing;
        const bus = { id, capacity, stop: null, door: null, open: false, passengers: new Map(), served: 0, clock: 0, interval: .8, exitGrace: 0 };
        this.buses.set(id, bus);
        return bus;
    }

    join(stop: number, rider: Rider): boolean {
        if (stop === rider.to || !this.stops.has(stop) || !this.stops.has(rider.to) ||
            this.waiting.has(rider.id) || this.aboard.has(rider.id)) return false;
        const queue = this.queues.get(stop) ?? [];
        if (queue.length >= (this.stops.get(stop)!.stands?.length ?? 10)) return false;
        queue.push(rider); this.queues.set(stop, queue); this.waiting.set(rider.id, stop);
        return true;
    }

    position(id: number): number {
        const stop = this.waiting.get(id);
        return stop === undefined ? -1 : this.queues.get(stop)!.findIndex(r => r.id === id);
    }

    openDoor(stop: number): TransitDoor | undefined {
        for (const bus of this.buses.values()) if (bus.stop === stop && bus.open && bus.door &&
            bus.passengers.size < bus.capacity && ![...bus.passengers.values()].some(r => r.to === stop)) return bus.door;
    }

    cancel(id: number): void {
        const stop = this.waiting.get(id);
        if (stop === undefined) return;
        const queue = this.queues.get(stop)!;
        queue.splice(queue.findIndex(r => r.id === id), 1);
        this.waiting.delete(id);
    }

    visit(id: number, stop: number, door: TransitDoor, speed: number): boolean {
        const bus = this.buses.get(id);
        if (!bus || !this.stops.has(stop) || speed >= .1) return false;
        if (bus.stop !== stop) {
            bus.stop = stop; bus.clock = 0; bus.interval = .8; bus.served = 0; bus.exitGrace = 0;
        }
        bus.door = door; bus.open = true;
        return true;
    }

    depart(id: number) {
        const bus = this.buses.get(id);
        if (bus) { bus.open = false; bus.stop = null; bus.door = null; }
    }

    /** Returns true while the bus must hold. Unready queues get at most a twelve-second dwell. */
    dwell(id: number, dt: number): boolean {
        const bus = this.buses.get(id);
        if (!bus?.open || bus.stop === null || !bus.door) return false;
        const stop = this.stops.get(bus.stop)!;
        bus.clock += dt;
        bus.interval -= dt;
        bus.exitGrace -= dt;
        const queue = this.queues.get(stop.id);
        if (bus.interval <= 0) {
            const alighting = [...bus.passengers.values()].find(r => r.to === stop.id);
            if (alighting) {
                bus.passengers.delete(alighting.id); this.aboard.delete(alighting.id);
                alighting.leave(stop, bus.door); bus.served++; bus.exitGrace = 1.2;
            } else {
                const rider = queue?.[0];
                if (rider && bus.passengers.size < bus.capacity && rider.ready(bus.door)) {
                    this.cancel(rider.id);
                    bus.passengers.set(rider.id, rider); this.aboard.set(rider.id, id);
                    rider.board(id); bus.served++;
                }
            }
            bus.interval += 1;
        }
        return bus.clock < 3 || bus.exitGrace > 0 || [...bus.passengers.values()].some(r => r.to === stop.id) ||
            (!!queue?.length && bus.passengers.size < bus.capacity && bus.clock < 12);
    }
}
