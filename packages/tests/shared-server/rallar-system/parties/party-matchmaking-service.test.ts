import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { MatchmakingCommand } from '@shared-server/rallar-system/matchmaking/matchmaking-command.ts';
import type { MatchmakingProposal } from '@shared-server/rallar-system/matchmaking/matchmaking-pool.ts';
import { MatchmakingReader } from '@shared-server/rallar-system/matchmaking/matchmaking-reader.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { createSqlServerAppInbox } from '../../rallar-server/create-test-server-app-inbox.ts';
import { drainAppInbox } from '../../rallar-server/drain-app-inbox.ts';
import { createAppInboxTestResilience } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { beforeNextCommit } from '../room-events/invitations/before-next-invitation-commit.ts';
import {
    createRuntime,
    PartyServiceFixture,
    ref
} from './party-service-fixture.ts';

const scope = { applicationId: ref.applicationId, workspaceId: ref.workspaceId };
const first = { ref, leader: 'alice', partner: 'bob' };
const second = { ref: { ...scope, partyId: 'party-two' }, leader: 'carol', partner: 'dan' };
const bobPresence = { ...scope, principalId: 'bob', clientInstanceId: 'browser-bob', sessionId: 'session-bob' };

interface Pair {
    readonly ref: PartyRef;
    readonly leader: string;
    readonly partner: string;
}

interface FinalConfirmation {
    readonly proposal: MatchmakingProposal;
    readonly command: MatchmakingCommand;
}

describe('party matchmaking through authenticated AppInbox', { timeout: 30_000 }, () => {
    it.each([true, false])('refreshes both private offer revisions on a refused search only with offers enabled (%s)', async (enabled) => {
        const storage = await createResourceInboxTestStorage('party_refusal_revision');
        try {
            const fixture = await createRuntime(storage, 4, enabled);
            await formParty(fixture);
            const start = { action: 'start-party', partyId: ref.partyId, rosterRevision: 1, searchId: 'party-search' } as const;
            expect(await fixture.runMatch(fixture.matchCommand('alice', 'start', start))).toMatchObject({ status: 'applied' });
            const before = await fixture.parties.read(ref);
            const readNotices = async () =>
                await storage.sql<readonly { ri_resource: string; }[]>`select ri_resource from resource_inbox where ri_topic_id='view.invalidated'`;
            const previous = new Set((await readNotices()).map((row) => row.ri_resource));
            const duplicate = fixture.matchCommand('alice', 'private-second-search', { ...start, searchId: 'other-search' });
            expect(await fixture.runMatch(duplicate)).toMatchObject({ status: 'refused', code: 'search-not-current' });
            const after = await fixture.parties.read(ref);
            expect(after.record).toEqual(before.record);
            expect(after.entry!.revision).toBeGreaterThan(before.entry!.revision);
            const added = (await readNotices()).filter((row) => !previous.has(row.ri_resource));
            expect(JSON.stringify(added)).not.toMatch(/private-second-search|search-not-current|other-search|party-one/);
            const notices = added.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageValue(JSON.parse(row.ri_resource))));
            expect(notices.sort((a, b) => String(a.principalId).localeCompare(String(b.principalId)))).toMatchObject(
                enabled
                    ? [
                        { resource: 'party', scope, principalId: 'alice' },
                        { resource: 'party', scope, principalId: 'bob' }
                    ]
                    : []
            );
        }
        finally {
            await storage.close();
        }
    });

    it('persists the two confirmed sides through a replay, changed party and another search', async () => {
        const storage = await createResourceInboxTestStorage('party_opponent_admission');
        try {
            const fixture = await createRuntime(storage, 4);
            const proposal = await startOpposingMatch(fixture);
            const reader = new MatchmakingReader(fixture.matchmaking, () => fixture.clock.now);
            const expected = [
                { principalId: 'alice', matchSide: 'a' },
                { principalId: 'bob', matchSide: 'a' },
                { principalId: 'carol', matchSide: 'b' },
                { principalId: 'dan', matchSide: 'b' }
            ];
            const confirmed = new Set<string>();
            for (const principalId of ['dan', 'alice', 'bob', 'carol']) {
                const { state } = await reader.read({ scope, principalId });
                if (state.status !== 'confirming') {
                    throw new Error(`Expected a proposal for ${principalId}, received ${state.status}`);
                }
                expect(state).not.toHaveProperty('roomRef');
                expect.soft(state.players.toSorted((a, b) => a.principalId.localeCompare(b.principalId))).toEqual(
                    expected.map((player) => ({ ...player, confirmed: confirmed.has(player.principalId) }))
                );
                expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
                const command = fixture.matchCommand(principalId, `confirm-${principalId}`, { action: 'confirm', searchId: state.searchId });
                const result = await fixture.runMatch(command);
                expect(result).toMatchObject({ status: 'applied' });
                confirmed.add(principalId);
                if (confirmed.size === expected.length) {
                    expect((await fixture.matchService.mutate.submit({ command, traceId: 'replay' })).right).toEqual(result);
                }
            }

            const admitted = await fixture.groups.readSnapshot(proposal.roomRef);
            expect(admitted?.group.ownerPrincipalId).toBe('alice');
            expect(admitted?.members.toSorted((a, b) => a.principalId.localeCompare(b.principalId))).toMatchObject(expected);
            for (const { principalId } of expected) {
                expect((await reader.read({ scope, principalId })).state).toMatchObject({ status: 'matched', roomRef: proposal.roomRef });
            }
            expect(await fixture.run(fixture.command('bob', 'leave', { ref, expectedRosterRevision: 1, intent: { action: 'leave' } })))
                .toMatchObject({ status: 'applied' });
            expect(await fixture.runMatch(fixture.matchCommand('bob', 'again', { action: 'start', searchId: 'again' })))
                .toMatchObject({ status: 'applied' });
            expect((await reader.read({ scope, principalId: 'bob' })).state).toMatchObject({ status: 'searching', searchId: 'again' });
            const restarted = new PartyServiceFixture(storage, 4);
            expect((await restarted.groups.readSnapshot(proposal.roomRef))?.members).toEqual(admitted?.members);
        }
        finally {
            await storage.close();
        }
    });

    it('rebases simultaneous opposing starts into one proposal and releases both sides after a roster change', async () => {
        const storage = await createResourceInboxTestStorage('party_opponent_race');
        try {
            const fixture = await createRuntime(storage, 4);
            await formParty(fixture, first);
            await formParty(fixture, second);

            const competingQueue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: () => fixture.clock.now });
            const competitor = fixture.createMatchmakingService(competingQueue.inbox);
            competingQueue.inbox.start();
            const readPool = fixture.matchmaking.read.bind(fixture.matchmaking);
            vi.spyOn(fixture.matchmaking, 'read').mockImplementationOnce(async (...args) => {
                const read = await readPool(...args);
                const opponent = await competitor.mutate.enqueue({
                    command: fixture.matchCommand('carol', 'carol-start', {
                        action: 'start-party',
                        partyId: second.ref.partyId,
                        rosterRevision: 1,
                        searchId: 'carol-search',
                        opponents: true
                    }),
                    traceId: 'second-starts-first'
                });
                await competingQueue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
                expect((await opponent.right!.wait()).right).toMatchObject({ status: 'applied' });
                const waiting = await readPool(scope);
                expect(waiting.pool.searching.map((member) => member.principalId).sort()).toEqual(['carol', 'dan']);
                expect(waiting.partySearches).toMatchObject([{ ref: second.ref, opponents: true }]);
                return read;
            });
            const command = fixture.matchCommand('alice', 'alice-start', {
                action: 'start-party',
                partyId: first.ref.partyId,
                rosterRevision: 1,
                searchId: 'alice-search',
                opponents: true
            });
            const start = await fixture.matchService.mutate.enqueue({ command, traceId: 'stale-start' });
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect((await start.right!.wait()).right).toMatchObject({ status: 'applied' });
            const proposed = await fixture.matchmaking.read(scope);
            expect(proposed.pool.proposals).toHaveLength(1);
            expect(proposed.pool.searching).toEqual([]);
            const proposal = proposed.pool.proposals[0]!;
            expect(proposal.participants.map((member) => member.principalId).sort()).toEqual(['alice', 'bob', 'carol', 'dan']);
            expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();

            await fixture.run(fixture.command('dan', 'leave', { ref: second.ref, expectedRosterRevision: 1, intent: { action: 'leave' } }));
            const released = await fixture.matchmaking.read(scope);
            expect(released.pool.proposals).toEqual([]);
            expect(released.partySearches).toEqual([]);
            for (const principalId of ['alice', 'bob', 'carol', 'dan']) {
                const current = await fixture.matchmaking.readCurrent({ scope, principalId, nowEpochMs: fixture.clock.now });
                expect(current.finished?.reason).toBe('declined');
            }
        }
        finally {
            await storage.close();
        }
    });

    it('lets only the party leader start the entire roster and admits one room after every account confirms', async () => {
        const storage = await createResourceInboxTestStorage('party_matchmaking_admission');
        try {
            const fixture = await createRuntime(storage);
            await formParty(fixture);
            const start = { action: 'start-party' as const, partyId: ref.partyId, rosterRevision: 1, searchId: 'party-search' };
            expect(await fixture.runMatch(fixture.matchCommand('bob', 'not-leader', start)))
                .toMatchObject({ status: 'refused', code: 'party-leader-required' });
            expect(await fixture.runMatch(fixture.matchCommand('alice', 'solo', { action: 'start', searchId: 'solo' })))
                .toMatchObject({ status: 'refused', code: 'party-required' });
            expect(await fixture.runMatch(fixture.matchCommand('alice', 'start-party', start))).toMatchObject({ status: 'applied' });
            const proposal = (await fixture.matchmaking.read(scope)).pool.proposals[0]!;
            expect(proposal.participants.map((participant) => participant.principalId)).toEqual(['alice', 'bob']);
            for (const participant of proposal.participants) {
                expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
                expect(
                    await fixture.runMatch(
                        fixture.matchCommand(participant.principalId, `confirm-${participant.principalId}`, {
                            action: 'confirm',
                            searchId: participant.searchId
                        })
                    )
                ).toMatchObject({ status: 'applied' });
            }
            expect((await fixture.groups.readSnapshot(proposal.roomRef))?.members.map((member) => member.principalId).sort())
                .toEqual(['alice', 'bob']);
            expect((await fixture.parties.read(ref)).record?.rosterRevision).toBe(1);
            expect((await fixture.matchmaking.read(scope)).partySearches).toEqual([]);
        }
        finally {
            await storage.close();
        }
    });

    it('fills the remaining seats from public searches without splitting the party', async () => {
        const storage = await createResourceInboxTestStorage('party_public_fill');
        try {
            const fixture = await createRuntime(storage, 4);
            await formParty(fixture);
            await fixture.runMatch(fixture.matchCommand('carol', 'carol-search', { action: 'start', searchId: 'carol-search' }));
            await fixture.runMatch(fixture.matchCommand('alice', 'party-search', {
                action: 'start-party',
                partyId: ref.partyId,
                rosterRevision: 1,
                searchId: 'party-search'
            }));
            expect((await fixture.matchmaking.read(scope)).pool.proposals).toEqual([]);
            await fixture.runMatch(fixture.matchCommand('dan', 'dan-search', { action: 'start', searchId: 'dan-search' }));
            // A solo confirmation requires the login, independently of party presence.
            await disconnect(fixture, 'carol');
            const proposal = (await fixture.matchmaking.read(scope)).pool.proposals[0]!;
            expect(proposal.participants.map((member) => member.principalId).sort()).toEqual(['alice', 'bob', 'carol', 'dan']);
            for (const member of proposal.participants) {
                expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
                await fixture.runMatch(fixture.matchCommand(member.principalId, `confirm-${member.principalId}`, {
                    action: 'confirm',
                    searchId: member.searchId
                }));
            }
            const room = await fixture.groups.readSnapshot(proposal.roomRef);
            expect(room?.members.map((member) => member.principalId).sort()).toEqual(['alice', 'bob', 'carol', 'dan']);
            expect(room?.members.some((member) => 'matchSide' in member)).toBe(false);
        }
        finally {
            await storage.close();
        }
    });

    it('refuses stale rosters and members with no live authenticated presence without reserving seats', async () => {
        const storage = await createResourceInboxTestStorage('party_search_authority');
        try {
            const fixture = await createRuntime(storage);
            await formParty(fixture);
            expect(
                await fixture.runMatch(fixture.matchCommand('alice', 'stale', {
                    action: 'start-party',
                    opponents: true,
                    partyId: ref.partyId,
                    rosterRevision: 0,
                    searchId: 'stale'
                }))
            ).toMatchObject({ status: 'refused', code: 'party-changed' });
            await fixture.auth.deleteSession(fixture.sessions[1]!);
            expect(
                await fixture.runMatch(fixture.matchCommand('alice', 'away', {
                    action: 'start-party',
                    partyId: ref.partyId,
                    rosterRevision: 1,
                    searchId: 'away'
                }))
            ).toMatchObject({ status: 'refused', code: 'party-member-away' });
            const pool = await fixture.matchmaking.read(scope);
            expect(pool.pool.searching).toEqual([]);
            expect(pool.pool.proposals).toEqual([]);
            expect(pool.partySearches).toEqual([]);
        }
        finally {
            await storage.close();
        }
    });

    it('reserves no party seats if a member’s presence expires while starting the search', async () => {
        const storage = await createResourceInboxTestStorage('party_start_presence_expiry');
        try {
            const fixture = await createRuntime(storage, 4);
            await formParty(fixture);
            const expiresAt = fixture.clock.now + 15_000;
            await setBobExpiry(fixture, expiresAt);
            beforeNextCommit(fixture, () => {
                fixture.clock.now = expiresAt;
            });
            const command = fixture.matchCommand('alice', 'start-race', {
                action: 'start-party',
                partyId: ref.partyId,
                rosterRevision: 1,
                searchId: 'lost-presence',
                opponents: true
            });
            const result = await drainAppInbox(fixture.queue.reader, fixture.matchService.mutate.submit({ command, traceId: 'expired-search' }));
            expect(result.right).toMatchObject({ status: 'refused', code: 'party-member-away' });
            expect((await fixture.matchmaking.read(scope)).pool.searching).toEqual([]);
        }
        finally {
            await storage.close();
        }
    });

    it('rebases the whole proposal when a confirmed player disconnects before the admission commit', async () => {
        const storage = await createResourceInboxTestStorage('party_disconnect_race');
        try {
            const fixture = await createRuntime(storage, 4);
            const { proposal, command } = await prepareFinalConfirmation(fixture);
            beforeNextCommit(fixture, () => disconnect(fixture, 'bob'));
            const final = fixture.matchService.mutate.submit({ command, traceId: 'lost-presence' });
            expect((await drainAppInbox(fixture.queue.reader, final)).right).toMatchObject({ status: 'applied' });
            expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
            expect(await storage.sql`select ri_attempts::int from resource_inbox where ri_resource_id = ${command.requestId}`)
                .toEqual([{ ri_attempts: 2 }]);
            for (const { principalId } of proposal.participants) {
                const current = await fixture.matchmaking.readCurrent({ scope, principalId, nowEpochMs: fixture.clock.now });
                expect(current.finished).toMatchObject({ reason: 'admission-denied', roomRef: null });
            }
        }
        finally {
            await storage.close();
        }
    });

    it.each([false, true])('uses a different connected session only with its own active login (authenticated: %s)', async (authenticated) => {
        const storage = await createResourceInboxTestStorage('party_presence_alternative');
        try {
            const fixture = await createRuntime(storage, 4);
            const { proposal, command } = await prepareFinalConfirmation(fixture);
            const bob = (await fixture.clients.findSessionEntry(bobPresence))!;
            const sessionId = 'second-bob';
            await fixture.clients.insertSession({ ...bob.value, sessionId, generationId: 'generation-second' });
            if (authenticated) {
                await fixture.auth.putSession({ ...fixture.sessions[1]!, sessionId, accessToken: 'second-bob-test-only' });
            }
            await disconnect(fixture, 'bob');
            await fixture.runMatch(command);
            const room = await fixture.groups.readSnapshot(proposal.roomRef);
            if (authenticated) {
                expect(room?.members).toHaveLength(4);
            }
            else {
                expect(room).toBeUndefined();
            }
        }
        finally {
            await storage.close();
        }
    });

    it.each([
        { deadline: 'proposal', reason: 'confirmation-timeout' },
        { deadline: 'presence', reason: 'admission-denied' },
        { deadline: 'session', reason: 'admission-denied' }
    ])('admits neither side when a $deadline expires between the final read and commit', async ({ deadline, reason }) => {
        const storage = await createResourceInboxTestStorage(`party_confirmation_${deadline}_race`);
        try {
            const fixture = await createRuntime(storage, 4);
            const bobExpiresAt = deadline === 'session' ? fixture.clock.now + 15_000 : undefined;
            const { proposal, command } = await prepareFinalConfirmation(fixture, bobExpiresAt);
            const expiresAt = deadline === 'proposal' ? proposal.expiresAtEpochMs : fixture.clock.now + 15_000;
            if (deadline === 'presence') {
                await setBobExpiry(fixture, expiresAt);
            }
            beforeNextCommit(fixture, () => {
                fixture.clock.now = expiresAt;
            });
            const final = fixture.matchService.mutate.submit({ command, traceId: 'expired-confirmation' });
            expect((await drainAppInbox(fixture.queue.reader, final)).left).toBeUndefined();
            expect(fixture.clock.now).toBe(expiresAt);
            expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
            for (const principalId of ['alice', 'bob', 'carol', 'dan']) {
                const current = await fixture.matchmaking.readCurrent({ scope, principalId, nowEpochMs: fixture.clock.now });
                expect(current.finished).toMatchObject({ reason, roomRef: null });
            }
        }
        finally {
            await storage.close();
        }
    });

    it('rolls back both sides when a party leave wins after the final admission read', async () => {
        const storage = await createResourceInboxTestStorage('party_confirmation_leave_race');
        try {
            const fixture = await createRuntime(storage, 4);
            const { proposal, command } = await prepareFinalConfirmation(fixture);
            const competingQueue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: () => fixture.clock.now });
            const partyWriter = fixture.createPartyService(competingQueue.inbox);
            competingQueue.inbox.start();
            const readAdmission = fixture.groups.readMutationExactEntries.bind(fixture.groups);
            vi.spyOn(fixture.groups, 'readMutationExactEntries').mockImplementationOnce(async (input) => {
                const read = await readAdmission(input);
                const left = await partyWriter.mutate.enqueue({
                    command: fixture.command('bob', 'leave', { ref, expectedRosterRevision: 1, intent: { action: 'leave' } }),
                    traceId: 'leave-wins'
                });
                await competingQueue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
                expect((await left.right!.wait()).right).toMatchObject({ status: 'applied' });
                return read;
            });
            const final = await fixture.matchService.mutate.enqueue({ command, traceId: 'stale-confirmation' });
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect(await fixture.groups.readSnapshot(proposal.roomRef)).toBeUndefined();
            expect((await fixture.matchmaking.read(scope)).pool.proposals).toEqual([]);
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect((await final.right!.wait()).right).toMatchObject({ status: 'refused', code: 'search-ended' });
            expect((await fixture.parties.read(ref)).record?.members.map((member) => member.principalId)).toEqual(['alice']);
            for (const principalId of ['alice', 'bob', 'carol', 'dan']) {
                expect((await fixture.matchmaking.readCurrent({ scope, principalId, nowEpochMs: fixture.clock.now })).finished?.reason)
                    .toBe('declined');
            }
        }
        finally {
            await storage.close();
        }
    });

    it('preserves the admitted room when confirmation wins over a stale party leave', async () => {
        const storage = await createResourceInboxTestStorage('party_leave_confirmation_race');
        try {
            const fixture = await createRuntime(storage);
            await formParty(fixture);
            await fixture.runMatch(fixture.matchCommand('alice', 'search', {
                action: 'start-party',
                partyId: ref.partyId,
                rosterRevision: 1,
                searchId: 'party-search'
            }));
            const proposal = (await fixture.matchmaking.read(scope)).pool.proposals[0]!;
            const alice = proposal.participants.find((member) => member.principalId === 'alice')!;
            const bob = proposal.participants.find((member) => member.principalId === 'bob')!;
            await fixture.runMatch(fixture.matchCommand('alice', 'confirm-alice', { action: 'confirm', searchId: alice.searchId }));
            const competingQueue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs: () => fixture.clock.now });
            const matchWriter = fixture.createMatchmakingService(competingQueue.inbox);
            competingQueue.inbox.start();
            const readPool = fixture.matchmaking.read.bind(fixture.matchmaking);
            vi.spyOn(fixture.matchmaking, 'read').mockImplementationOnce(async (...args) => {
                const read = await readPool(...args);
                const admitted = await matchWriter.mutate.enqueue({
                    command: fixture.matchCommand('bob', 'confirm-bob', { action: 'confirm', searchId: bob.searchId }),
                    traceId: 'confirmation-wins'
                });
                await competingQueue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
                expect((await admitted.right!.wait()).right).toMatchObject({ status: 'applied' });
                return read;
            });
            const command = fixture.command('bob', 'leave', { ref, expectedRosterRevision: 1, intent: { action: 'leave' } });
            const leave = await fixture.service.mutate.enqueue({ command, traceId: 'stale-leave' });
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect((await fixture.groups.readSnapshot(proposal.roomRef))?.members.map((member) => member.principalId).sort())
                .toEqual(['alice', 'bob']);
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect((await leave.right!.wait()).right).toMatchObject({ status: 'applied' });
            expect((await fixture.parties.read(ref)).record?.members.map((member) => member.principalId)).toEqual(['alice']);
            expect((await fixture.groups.readSnapshot(proposal.roomRef))?.members.map((member) => member.principalId).sort())
                .toEqual(['alice', 'bob']);
            for (const principalId of ['alice', 'bob']) {
                expect((await fixture.matchmaking.readCurrent({ scope, principalId, nowEpochMs: fixture.clock.now })).finished)
                    .toMatchObject({ reason: 'matched', roomRef: proposal.roomRef });
            }
        }
        finally {
            await storage.close();
        }
    });

    it('rolls back the whole search when a member logs out after the presence authorization read', async () => {
        const storage = await createResourceInboxTestStorage('party_search_logout_race');
        try {
            const fixture = await createRuntime(storage);
            await formParty(fixture);
            const readSession = fixture.auth.findSessionBySessionIdEntry.bind(fixture.auth);
            let revoked = false;
            vi.spyOn(fixture.auth, 'findSessionBySessionIdEntry').mockImplementation(async (sessionId) => {
                const read = await readSession(sessionId);
                if (sessionId === fixture.sessions[1]!.sessionId && !revoked) {
                    revoked = true;
                    await fixture.auth.deleteSession(fixture.sessions[1]!);
                }
                return read;
            });
            const command = fixture.matchCommand('alice', 'start', {
                action: 'start-party',
                partyId: ref.partyId,
                rosterRevision: 1,
                searchId: 'party-search'
            });
            const start = await fixture.matchService.mutate.enqueue({ command, traceId: 'member-revoked' });
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            const after = await fixture.matchmaking.read(scope);
            expect(after.pool.searching).toEqual([]);
            expect(after.pool.proposals).toEqual([]);
            expect(after.partySearches).toEqual([]);
            await fixture.queue.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            expect((await start.right!.wait()).right).toMatchObject({ status: 'refused', code: 'party-member-away' });
        }
        finally {
            await storage.close();
        }
    });
});

async function setBobExpiry(fixture: PartyServiceFixture, expiresAtEpochMs: number): Promise<void> {
    const bob = (await fixture.clients.findSessionEntry(bobPresence))!;
    expect(await fixture.clients.updateSession({ ...bob.value, expiresAtEpochMs }, bob.entry.revision))
        .toMatchObject({ status: 'applied' });
}

async function disconnect(fixture: PartyServiceFixture, principalId: string): Promise<void> {
    const session = (await fixture.clients.findSessionEntry({
        ...scope,
        principalId,
        clientInstanceId: `browser-${principalId}`,
        sessionId: `session-${principalId}`
    }))!;
    expect(
        await fixture.clients.updateSession({
            ...session.value,
            disconnectedAtEpochMs: fixture.clock.now,
            status: 'disconnected',
            disconnectReason: 'closed'
        }, session.entry.revision)
    ).toMatchObject({ status: 'applied' });
}

async function startOpposingMatch(fixture: PartyServiceFixture) {
    for (const party of [first, second]) {
        await formParty(fixture, party);
        const searchId = `${party.leader}-search`;
        const command = fixture.matchCommand(party.leader, searchId, {
            action: 'start-party',
            partyId: party.ref.partyId,
            rosterRevision: 1,
            searchId,
            opponents: true
        });
        expect(await fixture.runMatch(command)).toMatchObject({ status: 'applied' });
    }
    const { pool } = await fixture.matchmaking.read(scope);
    expect(pool.proposals).toHaveLength(1);
    return pool.proposals[0]!;
}

async function prepareFinalConfirmation(fixture: PartyServiceFixture, bobExpiresAt?: number): Promise<FinalConfirmation> {
    const proposal = await startOpposingMatch(fixture);
    const dan = proposal.participants.find((member) => member.principalId === 'dan')!;
    for (const { principalId, searchId } of proposal.participants.filter((member) => member !== dan)) {
        let command = fixture.matchCommand(principalId, `confirm-${principalId}`, { action: 'confirm', searchId });
        if (principalId === 'bob' && bobExpiresAt !== undefined) {
            const session = fixture.sessions.find((session) => session.clientId === principalId)!;
            await fixture.auth.putSession({ ...session, expiresAtEpochMs: bobExpiresAt });
            command = { ...command, sessionExpiresAtEpochMs: bobExpiresAt };
        }
        expect(await fixture.runMatch(command)).toMatchObject({ status: 'applied' });
    }
    const command = fixture.matchCommand('dan', 'confirm-dan', { action: 'confirm', searchId: dan.searchId });
    return { proposal, command };
}

async function formParty(fixture: PartyServiceFixture, { ref, leader, partner }: Pair = first): Promise<void> {
    const invitationId = `invite-${partner}`;
    expect(await fixture.run(fixture.command(leader, 'create', { ref, expectedRosterRevision: null, intent: { action: 'create' } })))
        .toMatchObject({ status: 'applied' });
    expect(
        await fixture.run(
            fixture.command(leader, 'invite', { ref, expectedRosterRevision: 0, intent: { action: 'invite', principalId: partner, invitationId } })
        )
    ).toMatchObject({ status: 'applied' });
    expect(await fixture.run(fixture.command(partner, 'accept', { ref, expectedRosterRevision: null, intent: { action: 'accept', invitationId } })))
        .toMatchObject({ status: 'applied' });
}
