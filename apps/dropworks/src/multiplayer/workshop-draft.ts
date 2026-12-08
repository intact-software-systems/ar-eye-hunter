import type {
    RallarDataFacade,
    RallarDataStore
} from '@shared-web/browser/rallar-data.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { decodeDrawingContribution } from '../drawing/drawing-event.ts';
import type { DrawingContribution } from '../drawing/drawing-event.ts';

export namespace WorkshopDraft {
    /** This build stores its edit; a read may return any JSON value another build wrote, so it is decoded before use. */
    export type Stored = DrawingContribution | ApiJsonValue;

    export type Store = Pick<RallarDataStore<Stored>, 'read' | 'set' | 'delete' | 'close'>;

    export interface Dependencies {
        readonly store: Store;
        readonly roomRef: GroupRef;
    }
}

const DRAFT_STORE = 'dropworks-unsent-ink';

/** Keeps the one edit a player has saved on this device across a reload until the host confirms or refuses it. */
export class WorkshopDraft {
    private readonly dependencies: WorkshopDraft.Dependencies;

    constructor(dependencies: WorkshopDraft.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Principal scope keys the store on the seat's client id, which a reload restores with the seat. */
    static async open(stores: Pick<RallarDataFacade, 'open'>, roomRef: GroupRef): Promise<WorkshopDraft> {
        const store = await stores.open<WorkshopDraft.Stored>(DRAFT_STORE, { scope: 'principal', sync: false });
        return new WorkshopDraft({ store, roomRef });
    }

    /** A stored value this build cannot decode counts as no draft. */
    readPending(): DrawingContribution | undefined {
        return decodeDrawingContribution(this.dependencies.store.read(this.key)).right;
    }

    async writePending(pending: DrawingContribution): Promise<void> {
        await this.dependencies.store.set(this.key, pending);
    }

    async clearPending(): Promise<void> {
        await this.dependencies.store.delete(this.key);
    }

    async close(): Promise<void> {
        await this.dependencies.store.close();
    }

    private get key(): string {
        return toScopedRoomKey(this.dependencies.roomRef);
    }
}
