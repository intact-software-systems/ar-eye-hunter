import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { RoomViewingService } from '@shared-server/rallar-system/room-viewing/room-viewing-service.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { vi } from 'vitest';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { PLAYERS_ROOM, RoomPlayersFixture } from '../room-players/room-players-fixture.ts';

interface ChangeOptions {
    readonly requestId?: string;
    readonly sessionId?: string;
    readonly subjectId?: string;
    readonly replaces?: string | null;
    readonly choiceToken?: string;
}

/** A room whose viewing ids are `viewing-1`, `viewing-2` and so on, one for each admitted change. */
export class RoomViewingFixture extends RoomPlayersFixture {
    readonly viewings: RoomViewingRepository;
    private readonly service: RoomViewingService;
    private viewingIds = 0;
    private raced: (() => Promise<RoomViewingChange.Outcome | void>) | null = null;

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

    /** Agrees to view `match-1`, as a page does that has read the viewing just before. */
    async agree(principalId: string, options: ChangeOptions = {}) {
        return await this.change(principalId, await this.toAgreement(principalId, options), options);
    }

    /** Admits an agreement whose every delivery fails until `settle` is called. */
    async agreeLater(principalId: string) {
        const command = this.command(principalId, await this.toAgreement(principalId, {}));
        const reads = vi.spyOn(this.viewings, 'find').mockRejectedValue(Object.assign(new Error('not now'), { code: '40001' }));
        const admitted = await this.service.change.enqueue({ command: { ...command, newViewingId: null }, traceId: command.requestId });
        for (let delivery = 0; delivery < 8; delivery++) {
            await this.deliver();
        }
        reads.mockRestore();
        let outcome: RoomViewingChange.Outcome | undefined;
        void admitted.right!.wait().then(({ right }) => outcome = right);
        return {
            settle: () =>
                vi.waitUntil(async () => {
                    await this.deliver();
                    return outcome;
                }, { timeout: 20_000, interval: 250 })
        };
    }

    /** Runs `change` between the next command's read and its write, once. */
    changeBeforeWrite(change: () => Promise<RoomViewingChange.Outcome | void>): void {
        this.raced = change;
    }

    withdraw(principalId: string, options: ChangeOptions = {}) {
        return this.change(principalId, { action: 'withdraw' }, options);
    }

    private change(principalId: string, change: RoomViewingChange, { requestId, sessionId = principalId }: ChangeOptions) {
        const { raced } = this;
        this.raced = null;
        if (raced !== null) {
            const find = this.viewings.find.bind(this.viewings);
            vi.spyOn(this.viewings, 'find').mockImplementationOnce(async (roomRef) => {
                const viewing = await find(roomRef);
                await raced();
                return viewing;
            });
        }
        return this.run(this.service.change, { ...this.command(principalId, change, requestId), sessionId, newViewingId: null });
    }

    /** Somebody who cannot read the viewing sends a token of no meaning. */
    private async toAgreement(principalId: string, { subjectId = 'match-1', replaces, choiceToken }: ChangeOptions): Promise<RoomViewingChange.Agree> {
        const seen = await this.readAs(principalId);
        return {
            action: 'agree',
            subjectId,
            replaces: replaces === undefined ? seen?.subjectId ?? null : replaces,
            choiceToken: choiceToken ?? seen?.choiceToken ?? '0'.repeat(64)
        };
    }

    async readChoiceToken(principalId: string): Promise<string> {
        return (await this.readAs(principalId))!.choiceToken;
    }

    readAs(principalId: string): Promise<RoomViewing.Member | null> {
        return this.service.readMemberViewing({ roomRef: PLAYERS_ROOM, principalId, sessionId: principalId });
    }

    /** The stored viewing, with the names of those who agreed in the order of the row; null when no agreement is stored. */
    async readStored() {
        const viewing = (await this.viewings.find(PLAYERS_ROOM))?.value.viewing ?? null;
        return viewing &&
            { subjectId: viewing.subjectId, viewingId: viewing.viewingId, agreed: viewing.agreements.map(({ principalId }) => principalId) };
    }
}

export async function createRoomViewingFixture(roles: Readonly<Record<string, GroupMember['role']>>): Promise<RoomViewingFixture> {
    const fixture = new RoomViewingFixture(await createResourceInboxTestStorage('room_viewing', 4));
    await fixture.seedRoom(roles);
    fixture.queue.inbox.start();
    return fixture;
}
