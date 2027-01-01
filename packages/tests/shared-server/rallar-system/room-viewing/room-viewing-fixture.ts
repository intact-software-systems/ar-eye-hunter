import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { RoomViewingService } from '@shared-server/rallar-system/room-viewing/room-viewing-service.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { PLAYERS_ROOM, RoomPlayersFixture } from '../room-players/room-players-fixture.ts';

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

    change(principalId: string, action: RoomViewingChange['action'], options: { requestId?: string; sessionId?: string; } = {}) {
        const { sessionId = principalId, requestId } = options;
        const command = { ...this.command<RoomViewingChange>(principalId, { action }, requestId), sessionId, newViewingId: null };
        return this.run(this.service.change, command);
    }

    readAs(principalId: string): Promise<RoomViewing.Member | null> {
        return this.service.readMemberViewing({ roomRef: PLAYERS_ROOM, principalId, sessionId: principalId });
    }

    async readRecord() {
        return (await this.viewings.find(PLAYERS_ROOM))?.value ?? null;
    }
}

export async function createRoomViewingFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomViewingFixture> {
    const fixture = new RoomViewingFixture(await createResourceInboxTestStorage('room_viewing', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
