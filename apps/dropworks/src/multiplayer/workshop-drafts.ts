import type {
    RallarDataFacade,
    RallarDataStore
} from '@shared-web/browser/rallar-data.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { decodeDrawingContribution } from '../drawing/drawing-event.ts';
import type { DrawingContribution } from '../drawing/drawing-event.ts';

export namespace WorkshopDrafts {
    /** This build stores its edits; a read may return any JSON value another build wrote, so it is decoded before use. */
    export type Stored = readonly DrawingContribution[] | ApiJsonValue;

    export type Store = Pick<RallarDataStore<Stored>, 'read' | 'set' | 'delete' | 'close'>;

    export interface Dependencies {
        readonly store: Store;
        readonly roomRef: GroupRef;
    }
}

const DRAFT_STORE = 'dropworks-unsent-ink';

/**
 * Keeps the edits a player has finished on this device, oldest first, until the host confirms or refuses each. An edit
 * counts as kept at once; the returned promises settle when the device has stored the change, so a reload finds it.
 */
export class WorkshopDrafts {
    private readonly dependencies: WorkshopDrafts.Dependencies;
    private kept: readonly DrawingContribution[];

    constructor(dependencies: WorkshopDrafts.Dependencies) {
        this.dependencies = dependencies;
        this.kept = decodeStoredDrafts(dependencies.store.read(toScopedRoomKey(dependencies.roomRef)));
    }

    /** Principal scope keys the store on the seat's client id, which a reload restores with the seat. */
    static async open(stores: Pick<RallarDataFacade, 'open'>, roomRef: GroupRef): Promise<WorkshopDrafts> {
        const store = await stores.open<WorkshopDrafts.Stored>(DRAFT_STORE, { scope: 'principal', sync: false });
        return new WorkshopDrafts({ store, roomRef });
    }

    getAll(): readonly DrawingContribution[] {
        return this.kept;
    }

    append(edit: DrawingContribution): Promise<void> {
        this.kept = [...this.kept, edit];
        return this.writeKept();
    }

    async remove(edit: Pick<DrawingContribution, 'kind' | 'strokeId'>): Promise<void> {
        const rest = this.kept.filter((kept) => kept.kind !== edit.kind || kept.strokeId !== edit.strokeId);
        if (rest.length < this.kept.length) {
            this.kept = rest;
            await this.writeKept();
        }
    }

    async close(): Promise<void> {
        await this.dependencies.store.close();
    }

    /** The store runs its writes in order, so the last one holds the newest edits. */
    private async writeKept(): Promise<void> {
        const { store, roomRef } = this.dependencies;
        const key = toScopedRoomKey(roomRef);
        if (this.kept.length === 0) {
            await store.delete(key);
        }
        else {
            await store.set(key, this.kept);
        }
    }
}

/** A stored value or entry this build cannot decode counts as no draft. */
function decodeStoredDrafts(stored: WorkshopDrafts.Stored | undefined): readonly DrawingContribution[] {
    return Array.isArray(stored)
        ? stored.map((entry) => decodeDrawingContribution(entry).right).filter((edit) => edit !== undefined)
        : [];
}
