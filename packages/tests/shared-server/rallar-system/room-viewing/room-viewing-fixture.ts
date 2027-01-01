import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { RoomViewingService } from '@shared-server/rallar-system/room-viewing/room-viewing-service.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { PLAYERS_ROOM, RoomPlayersFixture } from '../room-players/room-players-fixture.ts';

interface ChangeOptions {
    readonly requestId?: string;
    readonly sessionId?: string;
    readonly subjectId?: string;
    readonly replaces?: string | null;
}

/** A room whose viewing ids are `viewing-1`, `viewing-2` and so on, one for each admitted change. */
export class RoomViewingFixture extends RoomPlayersFixture {
    readonly viewings: RoomViewingRepository;
    private readonly service: RoomViewingService;
    private viewingIds = 0;

    constructor(storage: ResourceInboxTestStorage) {
        super(storage);
        this.viewings = new RoomViewingRepository(this.runtime);
        this.service = new RoomViewingService({
            appInbox: this.queue.inbox,
            groups: this.groups,
            viewings: this.viewings,
            createViewingId: () => `viewing-${++this.viewingIds}`,
            nowEpochMs: Date.now
        }, { serviceId: 'room-viewing-test', finishedRetentionMs: 60_000 });
    }

    /** Agrees to view `match-1`, as a page does that has seen the stored subject. */
    async agree(principalId: string, options: ChangeOptions = {}) {
        const { subjectId = 'match-1', replaces = await this.readSubject() } = options;
        return await this.change(principalId, { action: 'agree', subjectId, replaces }, options);
    }

    withdraw(principalId: string, options: ChangeOptions = {}) {
        return this.change(principalId, { action: 'withdraw' }, options);
    }

    private change(principalId: string, change: RoomViewingChange, { requestId, sessionId = principalId }: ChangeOptions) {
        return this.run(this.service.change, { ...this.command(principalId, change, requestId), sessionId, newViewingId: null });
    }

    private async readSubject(): Promise<string | null> {
        return (await this.viewings.find(PLAYERS_ROOM))?.value.subjectId ?? null;
    }

    readAs(principalId: string): Promise<RoomViewing.Member | null> {
        return this.service.readMemberViewing({ roomRef: PLAYERS_ROOM, principalId, sessionId: principalId });
    }

    /** The stored viewing, with the names of those who agreed in the order of the row. */
    async readRecord() {
        const stored = await this.viewings.find(PLAYERS_ROOM);
        return stored &&
            { subjectId: stored.value.subjectId, viewingId: stored.value.viewingId, agreed: stored.value.agreements.map(({ principalId }) => principalId) };
    }
}

export async function createRoomViewingFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomViewingFixture> {
    const fixture = new RoomViewingFixture(await createResourceInboxTestStorage('room_viewing', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
