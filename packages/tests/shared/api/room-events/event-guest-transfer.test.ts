import { expect, it } from 'vitest';
import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import { changeRoomEvent, createRoomEvent, projectRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';

function waitingEvent(capacity = 1) {
    let event = createRoomEvent({ lobby: { applicationId: 'app', workspaceId: 'w', groupId: 'event' }, organizerId: 'host',
        command: { action: 'create', courts: [{ groupId: 'court', capacity }], closesAt: 400, claimWindowMs: 20 }, nowEpochMs: 1 });
    const act = (principalId: string, command: RoomEvent.Command, nowEpochMs: number) => {
        event = decodeRoomEvent(changeRoomEvent({ event, principalId, command, nowEpochMs }));
    };
    act('host', { action: 'propose', partyId: 'busy', players: ['host'] }, 2);
    for (let i = 1; i < capacity; i++) act('filler-' + i, {action:'propose', partyId:'busy-' + i, players:['filler-' + i]}, 2);
    act('old', { action: 'propose', partyId: 'waiting', players: ['old'] }, 3);
    const transferDigest = 'a'.repeat(64);
    act('old', { action: 'issue-transfer', transferDigest, windowMs: 100 }, 4);
    return { act, transferDigest, view: (id: string) => projectRoomEvent(event, id), event: () => event };
}

it('moves the original court offer created after issuing a waiting guest’s code', () => {
    const { act, transferDigest, view } = waitingEvent();
    act('host', { action: 'release', groupId: 'court', occurrence: 1, requeue: false }, 5);
    const original = view('old').offer;
    expect(original).toMatchObject({ deadline: 25, partyId: 'waiting', occurrence: 2 });
    act('new', { action: 'redeem-transfer', transferDigest }, 6);
    expect(view('new').offer).toEqual(original);
    expect(() => view('old')).toThrow(/transferred/i);
});

it('moves the actual expired outcome when the worker has not settled the stored offer', () => {
    const { act, transferDigest, view } = waitingEvent();
    act('host', { action: 'release', groupId: 'court', occurrence: 1, requeue: false }, 5);
    const original = view('old').offer;
    act('new', { action: 'redeem-transfer', transferDigest }, 25);
    expect(view('new')).toMatchObject({ offer: null, lastExpiredOffer: original });
});

it('an idle guest can receive despite an expired history, then transfer the live offer back', () => {
    const { act, view, transferDigest } = waitingEvent();
    act('idle', { action: 'propose', partyId: 'next', players: ['idle'] }, 5);
    act('host', { action: 'release', groupId: 'court', occurrence: 1, requeue: false }, 6);
    act('host', { action: 'settle' }, 26);
    expect(view('old').lastExpiredOffer?.partyId).toBe('waiting');
    const offer = view('idle').offer;
    const code = 'b'.repeat(64);
    act('idle', { action: 'issue-transfer', transferDigest: code, windowMs: 100 }, 27);
    act('old', { action: 'redeem-transfer', transferDigest: code }, 28);
    expect(view('old')).toMatchObject({ offer, lastExpiredOffer: null });
    act('old', { action: 'issue-transfer', transferDigest, windowMs: 100 }, 29);
    act('idle', { action: 'redeem-transfer', transferDigest }, 30);
    expect(view('idle')).toMatchObject({ offer, lastExpiredOffer: null });
});

it('preserves order and consent when replacing a member of a waiting party', () => {
    const lobby = {applicationId:'club', workspaceId:'one', groupId:'lobby'};
    let event = createRoomEvent({lobby, organizerId:'host', nowEpochMs:0, command:{action:'create', courts:[{groupId:'court', capacity:2}], closesAt:1000}});
    const act = (principalId: string, command: RoomEvent.Command) => {
        event = changeRoomEvent({event, principalId, command, nowEpochMs:10});
    };
    act('host', {action:'propose', partyId:'occupied', players:['host']});
    act('old', {action:'propose', partyId:'pair', players:['friend', 'old']});
    act('friend', {action:'accept', partyId:'pair', proposalRevision:event.revision});
    act('other', {action:'propose', partyId:'second', players:['other', 'partner']});
    act('partner', {action:'accept', partyId:'second', proposalRevision:event.revision});
    const code = 'a'.repeat(64);
    act('old', {action:'issue-transfer', transferDigest:code, windowMs:50});
    const both = event.queue;
    expect(() => act('partner', {action:'redeem-transfer', transferDigest:code})).toThrow();
    expect(event.queue).toEqual(both);
    act('new', {action:'redeem-transfer', transferDigest:code});
    expect(event.queue).toEqual([{id:'pair', players:['friend','new']}, both[1]]);
});

it('claiming ends an issued handoff even after the court is released and the same party requeues', () => {
    const { act, view, transferDigest } = waitingEvent();
    act('host', { action: 'release', groupId: 'court', occurrence: 1, requeue: false }, 5);
    const assignment = view('old').offer!;
    act('old', { action: 'claim', ...assignment }, 6);
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 7)).toThrow();
    expect(view('old').offer).toEqual({...assignment, deadline:null});
    act('host', {action:'release', groupId:'court', occurrence:assignment.occurrence, requeue:true}, 8);
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 9)).toThrow();
    expect(view('old').offer?.partyId).toBe('waiting');
});

it('honors cancellation, newest issue and the exclusive transfer deadline independently of the queue', () => {
    const { act, view, transferDigest } = waitingEvent();
    const next = 'b'.repeat(64);
    act('old', {action:'issue-transfer', transferDigest:next, windowMs:8}, 5);
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 6)).toThrow();
    act('old', {action:'cancel-transfer'}, 6);
    expect(() => act('new', {action:'redeem-transfer', transferDigest:next}, 7)).toThrow();
    act('old', {action:'issue-transfer', transferDigest, windowMs:8}, 8);
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 16)).toThrow();
    expect(view('old').queue?.id).toBe('waiting');
});

it('moderation supersedes the former holder’s moved status and prevents a return transfer', () => {
    const { act, view, event, transferDigest } = waitingEvent();
    act('new', {action:'redeem-transfer', transferDigest}, 5);
    act('host', {action:'remove', targetId:'old'}, 6);
    expect(decodeRoomEvent(event()).removed).toContain('old');
    expect(() => view('old')).toThrow(/access has ended/);
    act('new', {action:'issue-transfer', transferDigest, windowMs:30}, 7);
    expect(() => act('old', {action:'redeem-transfer', transferDigest}, 8)).toThrow(/access has ended/);
    expect(view('new').queue?.players).toEqual(['new']);
});

it('refuses a stored pending transfer that names another party or an unallocated guest', () => {
    const stored = waitingEvent().event();
    const issued = stored.guestTransfers![0]!;
    expect(() => decodeRoomEvent({...stored, guestTransfers:[{...issued, partyId:'foreign'}]})).toThrow();
    expect(() => decodeRoomEvent({...stored, guestTransfers:[{...issued, principalId:'unknown'}]})).toThrow();
});

it.each([false, true])('a fresh participation using the expired party name retires its old code (teammate completes: %s)', teammate => {
    const {act, view, transferDigest} = waitingEvent(2);
    act('host', {action:'release', groupId:'court', occurrence:1, requeue:false}, 5);
    act('host', {action:'settle'}, 25);
    expect(view('old').lastExpiredOffer?.partyId).toBe('waiting');
    act('old', {action:'propose', partyId:'waiting', players:teammate ? ['old','teammate'] : ['old']}, 26);
    if (teammate) {
        const proposal = view('old').proposals[0]!;
        act('teammate', {action:'accept', partyId:proposal.id, proposalRevision:proposal.proposalRevision}, 27);
    }
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 28)).toThrow(/unavailable/);
    expect(view('old').offer).toMatchObject({partyId:'waiting', deadline:teammate ? 47 : 46});
    expect(view('new').offer).toBeNull();
});

it('an unsolicited invitation permits receiving a transfer without merging the two players of a proposal', () => {
    const {act, view, transferDigest} = waitingEvent(2);
    act('friend', {action:'propose', partyId:'invitation', players:['friend','new']}, 5);
    act('old', {action:'propose', partyId:'both-devices', players:['old','new']}, 6);
    act('new', {action:'redeem-transfer', transferDigest}, 7);
    expect(view('new').queue).toEqual({id:'waiting', players:['new']});
    expect(view('new').proposals.map(p => [p.id,p.accepted])).toEqual([['invitation',['friend']]]);
    expect(() => view('old')).toThrow(/transferred/);
});

it('a receiver who consented to a pending party retains that consent and the source retains its queue place', () => {
    const {act, view, transferDigest} = waitingEvent(2);
    act('new', {action:'propose', partyId:'consented', players:['new','friend']}, 5);
    expect(() => act('new', {action:'redeem-transfer', transferDigest}, 6)).toThrow(/already has a place/);
    expect(view('new').proposals[0]?.accepted).toEqual(['new']);
    expect(view('old').queue?.players).toEqual(['old']);
});
