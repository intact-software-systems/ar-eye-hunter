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
    readonly members = new Map<string, Membership & { readonly principalId: string; }>();
    private readonly resolvePrincipal: (session: string) => string | undefined;
    readonly locks = new Map<string, ObjectAccess>();
    lateJoin = true;
    paused = false;
    private editingLocked = false;
    permissionsChanged?: () => void;
    get locked() {
        return this.editingLocked;
    }
    set locked(value: boolean) {
        this.editingLocked = value;
        this.permissionsChanged?.();
    }
    constructor(director: string, capacity: number, resolvePrincipal: (session: string) => string | undefined) {
        this.resolvePrincipal = resolvePrincipal;
        this.director = director;
        this.capacity = capacity;
        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 16) {
            throw new Error('Choose 2–16 seats.');
        }
        this.members.set(director, { role: 'Builder', team: '', principalId: director });
    }
    admit(id: string, playing: boolean) {
        if (id === this.director) {
            return true;
        }
        const principalId = this.resolvePrincipal(id);
        if (!principalId) {
            return;
        }
        if (this.members.get(id)?.principalId === principalId) {
            return true;
        }
        if (playing && !this.lateJoin) {
            return false;
        }
        for (const [session, member] of this.members) {
            if (member.principalId === principalId) {
                this.remove(session);
            }
        }
        if (this.members.size >= this.capacity) {
            return false;
        }
        const assignment = this.assignments.get(principalId) ?? { role: 'Builder', team: '' };
        this.members.set(id, { ...assignment, principalId });
        return true;
    }
    assign(id: string, role: Membership) {
        const member = this.members.get(id);
        if (id !== this.director && member) {
            this.assignments.set(member.principalId, role);
            this.members.set(id, { ...role, principalId: member.principalId });
            this.permissionsChanged?.();
        }
    }
    lock(id: string, access: ObjectAccess) {
        this.locks.set(id, access);
        this.permissionsChanged?.();
    }
    remove(id: string) {
        if (id !== this.director && this.members.delete(id)) {
            this.permissionsChanged?.();
        }
    }
    canEdit(id: string) {
        const member = this.members.get(id);
        return id === this.director ||
            (!this.locked && member?.role === 'Builder' && this.resolvePrincipal(id) === member.principalId);
    }
    private owns(id: string, lock: ObjectAccess) {
        const member = this.members.get(id);
        return (!lock.owner || lock.owner === member?.principalId) && (!lock.team || lock.team === member?.team);
    }
    canEditObject(id: string, object: string) {
        const lock = this.locks.get(object);
        return this.canEdit(id) && (id === this.director || !lock || this.owns(id, lock));
    }
    canDrive(id: string, object: string) {
        if (id === this.director) {
            return true;
        }
        const role = this.members.get(id);
        const lock = this.locks.get(object);
        return !!role && this.resolvePrincipal(id) === role.principalId && role.role !== 'Spectator' &&
            (!lock || lock.drive && this.owns(id, lock));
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
