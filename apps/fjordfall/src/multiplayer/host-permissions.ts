import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { fitsArea, withinBuildArea, type BuildArea } from './build-area.ts';

export const roles = ['Builder', 'Designer', 'Player', 'Spectator'] as const;
export const invitations = {
    'Build together': { role: 'Builder', hint: 'Friends can edit the shared world and play.' },
    'Play together': {
        role: 'Player',
        hint: 'Friends can play and drive. Only builders and the owner can edit the world.'
    },
    'View only': { role: 'Spectator', hint: 'Friends can look around without editing, driving or scoring.' }
} as const;
export type Invitation = keyof typeof invitations;
export interface Membership {
    readonly role: typeof roles[number];
    readonly team: string;
}
export interface ObjectAccess {
    readonly owner: string;
    readonly team: string;
    readonly drive: boolean;
    readonly carry: boolean;
}

function protectedDesignFields({ sketch, light, paintProperties, surfaceEffects, ...protectedFields }: WorldObject) {
    return protectedFields;
}

function designOnly(current: FjordWorld, next: FjordWorld) {
    const { sketch, objects, ...worldSettings } = current;
    const { sketch: nextSketch, objects: proposed, ...nextSettings } = next;
    return jsonEquals(worldSettings, nextSettings) && objects.length === proposed.length &&
        objects.every((item, index) =>
            item === proposed[index] || jsonEquals(protectedDesignFields(item), protectedDesignFields(proposed[index]))
        );
}

export class HostPermissions {
    readonly director: string;
    readonly capacity: number;
    private readonly assignments = new Map<string, Membership>();
    private readonly restrictedPlayers = new Set<string>();
    private readonly areas = new Map<string, BuildArea>();
    private readonly departed = new Set<string>();
    readonly members = new Map<
        string,
        { readonly role: Membership['role'] | 'Owner'; readonly team: string; readonly principalId: string; }
    >();
    readonly invitation: Invitation;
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
    constructor(
        director: string,
        capacity: number,
        resolvePrincipal: (session: string) => string | undefined,
        invitation: Invitation = 'Build together'
    ) {
        this.invitation = invitation;
        this.resolvePrincipal = resolvePrincipal;
        this.director = director;
        this.capacity = capacity;
        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 16) {
            throw new Error('Choose 2–16 seats.');
        }
        this.members.set(director, { role: 'Owner', team: '', principalId: director });
    }
    admit(id: string, playing: boolean) {
        if (this.departed.has(id)) {
            return;
        }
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
                this.depart(session);
            }
        }
        if (this.members.size >= this.capacity) {
            return false;
        }
        const assignment = this.assignments.get(principalId) ?? { role: invitations[this.invitation].role, team: '' };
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
    depart(id: string) {
        if (id !== this.director) {
            this.departed.add(id);
            this.remove(id);
        }
    }
    editRefusal(id: string) {
        const role = this.members.get(id)?.role;
        if (!this.locked && (role === 'Spectator' || role === 'Player')) {
            return role + ' access. Ask the owner for Designer or Builder access to edit.';
        }
        const area = this.area(id);
        if (!this.locked && area !== 'Anywhere') {
            return role + ' access · ' + area + '. Keep edits inside your area or ask the owner about restrictions.';
        }
        if (!this.locked && role === 'Designer') {
            return 'Designer access. Draw or reshape unlocked creations. Ask the owner for Builder access to do more.';
        }
        return 'Editing is paused or this creation is locked.';
    }
    canEdit(id: string) {
        const member = this.members.get(id);
        return id === this.director ||
            (!this.locked && (member?.role === 'Builder' || member?.role === 'Designer') &&
                this.resolvePrincipal(id) === member.principalId);
    }
    private owns(id: string, lock: ObjectAccess) {
        const member = this.members.get(id);
        return (!lock.owner || lock.owner === member?.principalId) && (!lock.team || lock.team === member?.team);
    }
    area(id: string): BuildArea {
        const member = this.members.get(id);
        return member ? this.areas.get(member.principalId) ?? 'Anywhere' : 'Anywhere';
    }
    setArea(id: string, area: BuildArea) {
        const member = this.members.get(id);
        if (member && id !== this.director) {
            this.areas.set(member.principalId, area);
            this.permissionsChanged?.();
        }
    }
    canEditObject(id: string, object: WorldObject) {
        const lock = this.locks.get(object.id);
        return this.canEdit(id) &&
            (id === this.director || (!lock || this.owns(id, lock)) && fitsArea(this.area(id), object));
    }
    allowPossession(id: string, allowed: boolean) {
        const member = this.members.get(id);
        if (!member || id === this.director) {
            return;
        }
        if (allowed) {
            this.restrictedPlayers.delete(member.principalId);
        }
        else {
            this.restrictedPlayers.add(member.principalId);
        }
        this.permissionsChanged?.();
    }
    possessionAllowed(id: string) {
        const member = this.members.get(id);
        return !!member && member.role !== 'Spectator' && !this.restrictedPlayers.has(member.principalId);
    }
    canDrive(id: string, object: string) {
        return this.canPossess(id, object, 'drive');
    }
    canCarry(id: string, object: string) {
        return this.canPossess(id, object, 'carry');
    }
    private canPossess(id: string, object: string, action: 'drive' | 'carry') {
        if (id === this.director) {
            return true;
        }
        const role = this.members.get(id);
        const lock = this.locks.get(object);
        return !!role && this.resolvePrincipal(id) === role.principalId && this.possessionAllowed(id) &&
            (!lock || lock[action] && this.owns(id, lock));
    }
    allows(id: string, current: FjordWorld, next: FjordWorld) {
        if (!this.canEdit(id)) {
            return false;
        }
        if (id === this.director) {
            return true;
        }
        if (this.members.get(id)?.role === 'Designer' && !designOnly(current, next)) {
            return false;
        }
        for (const [object, lock] of this.locks) {
            if (this.owns(id, lock)) {
                continue;
            }
            if (!jsonEquals(current.objects.find((o) => o.id === object), next.objects.find((o) => o.id === object))) {
                return false;
            }
        }
        return withinBuildArea(this.area(id), current, next);
    }
}
