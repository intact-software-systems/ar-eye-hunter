import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { fitsArea, withinBuildArea, type BuildArea } from './build-area.ts';
import { designOnly, drawingRoles, editRefusal, preservesLocks } from './edit-policy.ts';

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
export function invitationLabel(name: string) {
    return name === 'View only' ? 'Watch · can keep a copy' : name;
}
export interface Membership {
    readonly role: typeof roles[number];
    readonly team: string;
}
interface Member {
    readonly role: Membership['role'] | 'Owner';
    readonly team: string;
    readonly principalId: string;
}
export interface ObjectAccess {
    readonly owner: string;
    readonly team: string;
    readonly drive: boolean;
    readonly carry: boolean;
}

export class HostPermissions {
    readonly director: string;
    readonly capacity: number;
    private readonly assignments = new Map<string, Membership>();
    private readonly restrictedPlayers = new Set<string>();
    private readonly areas = new Map<string, BuildArea>();
    /** The account of each session that left for good: the edits it sent before still count as theirs. */
    private readonly departed = new Map<string, string | undefined>();
    readonly members = new Map<string, Member>();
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
        if (id === this.director) {
            return true;
        }
        if (this.departed.has(id)) {
            return;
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
        this.members.set(id, this.toMember(principalId));
        return true;
    }
    private toMember(principalId: string): Member {
        const assignment = this.assignments.get(principalId) ?? { role: invitations[this.invitation].role, team: '' };
        return { ...assignment, principalId };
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
        this.departed.set(id, this.author(id)?.principalId);
        this.remove(id);
    }
    /** Whoever left counts with the host's newest decision on their role. */
    private author(id: string) {
        const left = this.departed.get(id);
        return this.members.get(id) ?? (left === undefined ? undefined : this.toMember(left));
    }
    /** The same for every session of a player who leaves and comes back. */
    account(id: string) {
        return this.author(id)?.principalId ?? id;
    }
    editRefusal(id: string) {
        return editRefusal(this.author(id)?.role, this.area(id), this.locked);
    }
    canEdit(id: string) {
        const member = this.author(id);
        return id === this.director ||
            (!this.locked && drawingRoles.has(member?.role) &&
                (this.departed.has(id) || this.resolvePrincipal(id) === member?.principalId));
    }
    private owns(id: string, lock: ObjectAccess) {
        const member = this.author(id);
        return (!lock.owner || lock.owner === member?.principalId) && (!lock.team || lock.team === member?.team);
    }
    area(id: string): BuildArea {
        return this.areas.get(this.account(id)) ?? 'Anywhere';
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
    possessionAllowed(id: string, proposed?: Membership['role']) {
        const member = this.members.get(id);
        return !!member && (proposed ?? member.role) !== 'Spectator' && !this.restrictedPlayers.has(member.principalId);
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
        if (id === this.director) {
            return true;
        }
        if (!this.canEdit(id)) {
            return false;
        }
        if (this.author(id)?.role === 'Designer' && !designOnly(current, next)) {
            return false;
        }
        return preservesLocks(current, next, { locks: this.locks, owns: (lock) => this.owns(id, lock) }) &&
            withinBuildArea(this.area(id), current, next);
    }
}
