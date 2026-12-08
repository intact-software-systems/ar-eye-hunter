import type {
    RallarDataFacade,
    RallarDataStore
} from '@shared-web/browser/rallar-data.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decodeDrawingEvent } from '../drawing/drawing-event.ts';
import type {
    DrawingEventRejection,
    DrawingFinishEvent,
    DrawingUndoEvent
} from '../drawing/drawing-event.ts';

export namespace WorkshopDraft {
    /** The one edit a player has saved on this device but the host has not yet confirmed. */
    export type Pending = DrawingFinishEvent | DrawingUndoEvent;

    /** The device store holds unknown values: a read may return what another build wrote, so it is decoded before use. */
    export type Store = Pick<RallarDataStore<unknown>, 'read' | 'set' | 'delete' | 'close'>;

    export interface Dependencies {
        readonly store: Store;
        readonly roomRef: GroupRef;
    }
}

const DRAFT_STORE = 'dropworks-unsent-ink';

/** Keeps a player's unconfirmed edit across a reload until the host confirms or refuses it. */
export class WorkshopDraft {
    private readonly dependencies: WorkshopDraft.Dependencies;

    constructor(dependencies: WorkshopDraft.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Principal scope keys the store on the seat's client id, which a reload restores with the seat. */
    static async open(data: Pick<RallarDataFacade, 'open'>, roomRef: GroupRef): Promise<WorkshopDraft> {
        const store = await data.open<unknown>(DRAFT_STORE, { scope: 'principal', sync: false });
        return new WorkshopDraft({ store, roomRef });
    }

    /** A stored value this build cannot decode counts as no draft. */
    readPending(): WorkshopDraft.Pending | undefined {
        return decodeWorkshopDraft(this.dependencies.store.read(this.key)).right;
    }

    /** The drawing decoder bounds the edit, so an edit the host could never accept is refused before it is kept. */
    async writePending(event: unknown): Promise<Either<DrawingEventRejection, WorkshopDraft.Pending>> {
        const pending = decodeWorkshopDraft(event);
        if (pending.right !== undefined) {
            await this.dependencies.store.set(this.key, pending.right);
        }
        return pending;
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

/** Decodes a kept draft, or a contribution a player sends the host: a finish or an undo. */
export function decodeWorkshopDraft(value: unknown): Either<DrawingEventRejection, WorkshopDraft.Pending> {
    return decodeDrawingEvent(value).flatMap(
        (rejection) => Either.ofLeft(rejection),
        (event) =>
            event.kind === 'finish' || event.kind === 'undo'
                ? Either.ofRight<DrawingEventRejection, WorkshopDraft.Pending>(event)
                : Either.ofLeft('malformed-event')
    );
}
