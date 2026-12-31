const home = { x: -5, z: 0 };
const flower = { x: 5, z: 0 };
const spacing = .8;
const walkingRadius = 3.5 - spacing;

interface Movement {
    readonly from: Voyage.Position;
    readonly to: Voyage.Position;
    readonly route: 'walk' | 'bridge' | 'stone' | 'flight';
    readonly duration: number;
    elapsed: number;
}

export namespace Voyage {
    export interface Position {
        readonly x: number;
        readonly z: number;
    }

    export type Support = 'bridge' | 'stone';

    export interface Record extends Position {
        readonly builds: readonly Support[];
        readonly discovered: boolean;
    }
}

export class Voyage {
    private readonly builds: Voyage.Support[] = [];
    private movement: Movement | undefined;
    private center: Voyage.Position = home;
    private wings = false;
    private found = false;
    private elevation = 0;

    get explorer(): Voyage.Position {
        return { x: this.center.x - spacing, z: this.center.z };
    }

    get friend(): Voyage.Position {
        return { x: this.center.x + spacing, z: this.center.z };
    }

    get height() {
        return this.elevation;
    }

    get moving() {
        return !!this.movement;
    }

    get flying() {
        return this.movement?.route === 'flight';
    }

    get discovered() {
        return this.found;
    }

    get away() {
        return (this.movement?.from ?? this.center).x > 0;
    }

    get bridge() {
        return this.builds.includes('bridge');
    }

    get stones() {
        return this.builds.length - Number(this.bridge);
    }

    walk(x: number, z: number): boolean {
        if (this.moving || !Number.isFinite(x) || !Number.isFinite(z)) {
            return false;
        }
        const island = this.away ? flower : home;
        const distance = Math.hypot(x - island.x, z);
        const scale = distance > walkingRadius ? walkingRadius / distance : 1;
        const to = { x: island.x + (x - island.x) * scale, z: z * scale };
        const duration = Math.hypot(to.x - this.center.x, to.z - this.center.z) / 4;
        if (!duration) {
            return false;
        }
        this.movement = { from: this.center, to, route: 'walk', duration, elapsed: 0 };
        return true;
    }

    cross(canFly: boolean): boolean {
        if (this.moving) {
            return false;
        }
        this.wings = canFly;
        const route = this.bridge ? 'bridge' : this.stones === 3 ? 'stone' : 'flight';
        if (route === 'flight' && !canFly) {
            if (!this.away) {
                return false;
            }
            this.returnHome();
            return true;
        }
        this.movement = { from: this.center, to: this.away ? home : flower, route, duration: 2, elapsed: 0 };
        return true;
    }

    step(seconds: number): void {
        const movement = this.movement;
        if (!movement || !Number.isFinite(seconds) || seconds <= 0) {
            return;
        }
        movement.elapsed += seconds;
        const progress = movement.elapsed / movement.duration;
        const { from, to, route } = movement;
        if (progress >= 1) {
            this.center = to;
            this.found ||= to.x > 0;
            this.movement = undefined;
            this.elevation = 0;
            return;
        }

        if (route === 'walk' || route === 'flight') {
            this.center = { x: from.x + (to.x - from.x) * progress, z: from.z + (to.z - from.z) * progress };
            this.elevation = route === 'flight' ? 2 * Math.sin(Math.PI * progress) : 0;
            return;
        }

        // Reach the centerline before either traveler leaves solid ground.
        const shore = -to.x / 2;
        if (progress < .25) {
            this.center = { x: from.x + (shore - from.x) * progress * 4, z: from.z * (1 - progress * 4) };
            return;
        }
        const x = (2 * progress - 1) * to.x;
        this.center = { x, z: 0 };
        const lift = route === 'bridge' ? .24 : .18 + .45 * Math.abs(Math.sin(Math.PI * (x + spacing) / 1.03));
        this.elevation = lift * Math.min(1, Math.max(0, (2.5 - Math.abs(x)) * 5));
    }

    build(route: Voyage.Support): boolean {
        if (route === 'bridge' ? this.bridge : this.stones === 3) {
            return false;
        }
        this.builds.push(route);
        return true;
    }

    undo(): boolean {
        const removed = this.builds.pop();
        if (!removed) {
            return false;
        }
        this.reconcile(this.wings);
        return true;
    }

    reconcile(canFly: boolean): void {
        this.wings = canFly;
        const route = this.movement?.route;
        const interrupted = (route === 'flight' && !canFly) || (route === 'bridge' && !this.bridge) ||
            (route === 'stone' && this.stones < 3);
        if (interrupted || (this.away && !this.bridge && this.stones < 3 && !canFly)) {
            this.returnHome();
        }
    }

    private returnHome() {
        this.movement = undefined;
        this.center = home;
        this.elevation = 0;
    }

    get record(): Voyage.Record {
        // Persist the last safe landing until the pair finishes traveling.
        return { ...(this.movement?.from ?? this.center), builds: [...this.builds], discovered: this.found };
    }

    static readonly restore = function decodeVoyage (value: unknown): Voyage | undefined {
        if (
            !value || typeof value !== 'object' || !('x' in value) || !('z' in value) ||
            !('builds' in value) || !('discovered' in value)
        ) {
            return undefined;
        }
        const { x, z, builds, discovered } = value;
        if (
            typeof x !== 'number' || typeof z !== 'number' || typeof discovered !== 'boolean' ||
            !Array.isArray(builds) || builds.length > 4
        ) {
            return undefined;
        }
        const island = x > 0 ? flower : home;
        if (!(Math.hypot(x - island.x, z) <= walkingRadius + 1e-10) || (x > 0 && !discovered)) {
            return undefined;
        }
        const trip = new Voyage();
        for (const route of builds) {
            if ((route !== 'bridge' && route !== 'stone') || !trip.build(route)) {
                return undefined;
            }
        }
        trip.center = { x, z };
        trip.found = discovered;
        return trip;
    };
}
