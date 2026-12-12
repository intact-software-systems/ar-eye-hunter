import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
export const roles = ['Builder', 'Player', 'Spectator'] as const;
export interface Membership {
    readonly role: typeof roles[number];
    readonly team: string;
}
export interface ObjectAccess {
    readonly owner: string;
    readonly team: string;
    readonly drive: boolean;
}
export class HostPermissions {
    readonly director: string;
    readonly capacity: number;
    private readonly assignments = new Map<string, Membership>();
    readonly members = new Map<string, Membership>();
    readonly locks = new Map<string, ObjectAccess>();
    lateJoin = true;
    paused = false;
    locked = false;
    constructor(director: string, capacity: number) {
        this.director = director;
        this.capacity = capacity;
        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 16) {
            throw new Error('Choose 2–16 seats.');
        }
        this.members.set(director, { role: 'Builder', team: '' });
    }
    admit(id: string, playing: boolean) {
        if (this.members.has(id)) {
            return true;
        }
        if (this.members.size >= this.capacity || playing && !this.lateJoin) {
            return false;
        }
        this.members.set(id, this.assignments.get(id) ?? { role: 'Builder', team: '' });
        return true;
    }
    assign(id: string, role: Membership) {
        if (id !== this.director && this.members.has(id)) {
            this.assignments.set(id, role);
            this.members.set(id, role);
        }
    }
    lock(id: string, access: ObjectAccess) {
        this.locks.set(id, access);
    }
    remove(id: string) {
        if (id !== this.director) {
            this.members.delete(id);
        }
    }
    canEdit(id: string) {
        return id === this.director || (!this.locked && this.members.get(id)?.role === 'Builder');
    }
    private owns(id: string, lock: ObjectAccess) {
        return (!lock.owner || lock.owner === id) && (!lock.team || lock.team === this.members.get(id)?.team);
    }
    canDrive(id: string, object: string) {
        if (id === this.director) {
            return true;
        }
        const role = this.members.get(id);
        const lock = this.locks.get(object);
        return !!role && role.role !== 'Spectator' && (!lock || lock.drive && this.owns(id, lock));
    }
    allows(id: string, current: FjordWorld, next: FjordWorld) {
        if (!this.canEdit(id)) {
            return false;
        }
        if (id === this.director) {
            return true;
        }
        for (const [object, lock] of this.locks) {
            if (this.owns(id, lock)) {
                continue;
            }
            if (!jsonEquals(current.objects.find((o) => o.id === object), next.objects.find((o) => o.id === object))) {
                return false;
            }
        }
        return true;
    }
}
