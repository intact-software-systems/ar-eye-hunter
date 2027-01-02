import type { RoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomDeal } from '@shared/api/room-move-lists/room-deal.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { drawForDeal } from '@shared/random/draw-for-deal.ts';

import { createAuditStampFixture } from '../../../shared-web/authoritative-group-fixtures.ts';
import { toCourtRoomSnapshot } from '../../../shared/to-court-room-snapshot.ts';
import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { storeCourtEvent } from '../room-events/store-court-event.ts';
import { PLAYERS_ROOM, RoomPlayersFixture } from '../room-players/room-players-fixture.ts';

export class RoomMoveListFixture extends RoomPlayersFixture {
    readonly moveLists: RoomMoveListRepository;
    readonly service: RoomMoveListService;
    /** Every draw of a shuffle. */
    readonly draws: number[] = [];

    constructor(storage: ResourceInboxTestStorage) {
        super(storage);
        this.moveLists = new RoomMoveListRepository(this.runtime);
        this.service = new RoomMoveListService({
            appInbox: this.queue.inbox,
            groups: this.groups,
            moveLists: this.moveLists,
            nowEpochMs: Date.now,
            random: () => this.draw()
        }, { serviceId: 'move-list-test', finishedRetentionMs: 60_000 });
    }

    private draw(): number {
        const drawn = drawForDeal();
        this.draws.push(drawn);
        return drawn;
    }

    /** Makes the seeded room the court room of an event, with a seat for each of its members. */
    async seedCourt(): Promise<void> {
        const court = toCourtRoomSnapshot((await this.groups.readSnapshot(PLAYERS_ROOM))!);
        await storeCourtEvent(this, court.group);
        await this.groups.putGroup(court.group);
        for (const [index, member] of court.members.entries()) {
            await this.groups.putMember({ ...member, joined: createAuditStampFixture(index + 1, member.principalId) } as GroupMember);
        }
    }

    change(command: RoomMoveListCommand): Promise<RoomMoveListChange.Outcome> {
        return this.run(this.service.change, command);
    }

    open(principalId: string, listId = 'list-1', rulesId = 'rules@1') {
        return this.change(this.command(principalId, { action: 'open', listId, rulesId }));
    }

    append(principalId: string, expectedNumber: number, value: ApiJsonValue = { step: expectedNumber }) {
        return this.change(this.command(principalId, { action: 'append', listId: 'list-1', expectedNumber, value }));
    }

    deal(principalId: string, expectedNumber: number, deal: RoomDeal) {
        return this.change(this.command(principalId, { action: 'deal', listId: 'list-1', expectedNumber, ...deal }));
    }

    pass(principalId: string, deal: number, values: readonly string[]) {
        return this.change(this.command(principalId, { action: 'pass', listId: 'list-1', deal, values }));
    }

    report(principalId: string, lastNumber: number, value: ApiJsonValue) {
        return this.change(this.command(principalId, { action: 'report', listId: 'list-1', lastNumber, value }));
    }
}

export async function createRoomMoveListFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomMoveListFixture> {
    const fixture = new RoomMoveListFixture(await createResourceInboxTestStorage('room_move_list', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
