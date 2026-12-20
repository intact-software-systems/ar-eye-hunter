import {
    describe,
    expect,
    it
} from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    AL_VOLATILE_SESSION_MAX_ADMISSIONS,
    AL_VOLATILE_SESSION_MAX_AGE_MS
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { toFaultInjectShape } from './to-fault-inject-shape.ts';
import { toOrderedRoomSendKeys } from './to-ordered-room-send-keys.ts';

const VOLATILE_BOUND_KEYS = ['capacity', 'capacity-age', 'capacity-tracks', 'capacity-room-tracks'];
const ADDRESSED_KEYS = [
    'ws-unicast-receipt',
    'room-less-unicast-receipt',
    'unicast-fallback',
    'server-command',
    ...VOLATILE_BOUND_KEYS
];
const ADDRESSED_KEYS_BY_CARRIER: Readonly<Record<AlmConformanceCarrier, readonly string[]>> = {
    // An RTC peer send names its room, so a send outside one is refused at the call on both RTC strategies.
    ws: ['ws-unicast-receipt', 'room-less-unicast-receipt', 'server-command', ...VOLATILE_BOUND_KEYS],
    // An RTC page cannot author the ordered world broadcast that capacity-tracks fills the track bound with (D641).
    rtc: ['ws-unicast-receipt', 'capacity', 'capacity-age', 'capacity-room-tracks'],
    'rtc-with-ws-fallback': ['ws-unicast-receipt', 'unicast-fallback', 'server-command', ...VOLATILE_BOUND_KEYS]
};
const ADMITTED = 'state matches ^(accepted|queued|transport-accepted|acknowledged)$';
const REFUSED_AT_THE_BOUND = (limit: string) => [
    'status equals rejected',
    'failure.kind equals refused',
    'failure.reason equals capacity',
    'attempts equals 0',
    `failure.limit equals ${limit}`
];
const WORLD_TOPIC_ID = 'app.alm-conformance.world';
const ADDRESSEE_RECEIPT = [
    'state equals acknowledged',
    'receiptMode equals receiver',
    'expectedRecipientPeerIds.length equals 1',
    'confirmedRecipientPeerIds.length equals 1'
];
const CAPACITY_LIMITS = { maxAdmissions: AL_VOLATILE_SESSION_MAX_ADMISSIONS, maxBytes: 36_000 };
const CAPACITY_FILLER_BYTES = 12_000;
/**
 * A planned capacity send weighs 1 039 to 1 410 bytes over its filler: the volatile-bound refusals of six local lane
 * runs over the three carriers reported two sends of 55 000-byte filler as 112 078 to 112 820 bytes.
 */
const PLANNED_ENVELOPE_OVERHEAD_BYTES = 1_410;
/** Room kept for the platform traffic that arrives during the sends, after the rejoin state sync has aged out. */
const BACKGROUND_HEADROOM_BYTES = 8 * 1024;

function scenarioOf(carrier: AlmConformanceCarrier, key: string): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
        .find((candidate) => candidate.scenarioKey === key);
    if (scenario === undefined) {
        throw new Error(`${carrier} must run ${key}.`);
    }
    return scenario;
}

/** The scenario's own commands: after the prologue connect, without the storage readings and the closing stats. */
function bodyOf(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return recipe.commands
        .slice(recipe.commands.findIndex((command) => command.kind === 'rtc.connect') + 1, -1)
        .filter((command) => command.kind !== 'storage.counters');
}

function shapeOf(command: RallarBlackBoxTestCommand): string {
    switch (command.kind) {
        case 'fault.inject':
            return toFaultInjectShape(command);
        case 'wait':
            return `wait:${command.match.kind}${command.absent === true ? ':absent' : ''}`;
        case 'messages.received':
            return `received:${command.count}${command.absent === true ? ':absent' : ''}`;
        case 'messages.send':
            return isRallarBlackBoxTestMessagesSendCommand(command) && command.toPeer !== undefined
                ? `messages.send:${command.toPeer}`
                : 'messages.send';
        default:
            return command.kind;
    }
}

function assertionsOf(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return bodyOf(recipe).flatMap((command) =>
        command.kind === 'assert'
            ? [`${command.source.split('.value.')[1]} ${command.operator} ${String(command.expected)}`]
            : []
    );
}

describe('the addressed-send family (C11)', () => {
    it('runs on two agents in the full scope, over the carriers each scenario can address', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier))
                .filter((scenario) => ADDRESSED_KEYS.includes(scenario.scenarioKey));

            expect(scenarios.map((scenario) => scenario.scenarioKey), carrier).toEqual(
                ADDRESSED_KEYS_BY_CARRIER[carrier]
            );
            for (const scenario of scenarios) {
                expect(scenario.roles, scenario.scenarioKey).toEqual(['sender', 'receiver']);
                expect(scenario.tags, scenario.scenarioKey).toEqual(['full']);
            }
        }
    });

    it('sends a command to the receiver by its role on every carrier and pins its receipt to the receiver', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = scenarioOf(carrier, 'ws-unicast-receipt');

            expect(bodyOf(scenario.sender).map(shapeOf), carrier).toEqual([
                'messages.send:receiver',
                'messages.observe',
                'assert',
                'messages.observe',
                'assert',
                'assert',
                'assert',
                'assert',
                'messages.receipts'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual([
                ADMITTED,
                ...ADDRESSEE_RECEIPT
            ]);
            expect(scenario.sender.metadata?.almReceiptRoles, carrier).toEqual([
                {
                    handleId: `alm-${carrier}-ws-unicast-receipt-send-1`,
                    confirmed: ['receiver'],
                    unconfirmed: [],
                    outsideAudience: []
                }
            ]);
            expect(bodyOf(scenario.receiver).map(shapeOf), carrier).toEqual(['received:1']);
        }
    });

    it('sends a receipted command to the receiver outside any room over ws, and reads the server\'s admitted then complete receipt (R21)', () => {
        const scenario = scenarioOf('ws', 'room-less-unicast-receipt');
        const body = bodyOf(scenario.sender);

        expect(body.map(shapeOf)).toEqual([
            'messages.send:receiver',
            'messages.observe',
            'assert',
            'wait:diagnostic',
            'wait:diagnostic',
            'messages.observe',
            'assert',
            'assert',
            'assert',
            'assert',
            'messages.receipts'
        ]);
        const send = body[0];
        expect(send).toMatchObject({ scope: 'world', toPeer: 'receiver', ack: 'receiver', topicId: WORLD_TOPIC_ID });
        expect(send).not.toHaveProperty('roomRef');
        expect(body.flatMap((command) =>
            command.kind === 'wait' && command.match.kind === 'diagnostic'
                ? [command.match.contains?.match(/"phase":"([a-z-]+)"$/u)?.[1]]
                : []
        )).toEqual(['admitted', 'complete']);
        expect(assertionsOf(scenario.sender)).toEqual([ADMITTED, ...ADDRESSEE_RECEIPT]);
        expect(scenario.sender.metadata?.almReceiptRoles).toEqual([
            {
                handleId: 'alm-ws-room-less-unicast-receipt-send-1',
                confirmed: ['receiver'],
                unconfirmed: [],
                outsideAudience: []
            }
        ]);
        expect(bodyOf(scenario.receiver).map(shapeOf)).toEqual(['received:1', 'received:2:absent']);
    });

    it('drops the RTC leg of a unicast until WS delivers it, and reads the hand-over from carrierFallback', () => {
        const scenario = scenarioOf('rtc-with-ws-fallback', 'unicast-fallback');

        expect(bodyOf(scenario.sender).map(shapeOf)).toEqual([
            'fault.inject:rtc:until-cleared',
            'messages.send:receiver',
            'messages.observe',
            'assert',
            'messages.observe',
            'assert',
            'assert',
            'assert',
            'assert',
            'assert',
            'assert',
            'fault.inject:rtc:0'
        ]);
        expect(assertionsOf(scenario.sender)).toEqual([
            ADMITTED,
            'state equals acknowledged',
            'attemptCarriers contains rtc',
            'attemptCarriers contains ws',
            'carrierFallback.from equals rtc',
            'carrierFallback.to equals ws',
            'carrierFallback.reason equals not-ready'
        ]);
        expect(bodyOf(scenario.receiver).map(shapeOf)).toEqual(['received:1', 'wait:diagnostic']);
        const arrival = bodyOf(scenario.receiver).at(-1);
        expect(arrival?.kind === 'wait' ? arrival.match.contains : undefined)
            .toContain('"carrier":"ws","outcome":"committed","reason":"admitted"');
    });

    it('addresses the server over ws, reads its own ACK as the receipt, and proves the member receives nothing', () => {
        const scenario = scenarioOf('ws', 'server-command');

        expect(bodyOf(scenario.sender).map(shapeOf)).toEqual([
            'messages.send:server',
            'messages.observe',
            'assert',
            'messages.observe',
            'assert',
            'assert',
            'assert',
            'assert'
        ]);
        expect(assertionsOf(scenario.sender)).toEqual([ADMITTED, ...ADDRESSEE_RECEIPT]);
        expect(bodyOf(scenario.receiver).map(shapeOf)).toEqual(['received:1:absent']);
    });

    it('addresses the server under the fallback strategy and reads one WS attempt with no hand-over (T5)', () => {
        const scenario = scenarioOf('rtc-with-ws-fallback', 'server-command');

        expect(bodyOf(scenario.sender).map(shapeOf)).toEqual([
            'messages.send:server',
            'messages.observe',
            'assert',
            'messages.observe',
            'assert',
            'assert',
            'assert',
            'assert',
            'assert',
            'assert',
            'assert'
        ]);
        expect(assertionsOf(scenario.sender)).toEqual([
            ADMITTED,
            ...ADDRESSEE_RECEIPT,
            'attempts equals 1',
            'attemptCarriers.0 equals ws',
            'carrierFallback exists false'
        ]);
        expect(bodyOf(scenario.receiver).map(shapeOf)).toEqual(['received:1:absent']);
    });

    it('reconnects under a lowered byte bound, refuses the third send capacity with no attempt, and restores it', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = scenarioOf(carrier, 'capacity');
            const body = bodyOf(scenario.sender);

            expect(body.map(shapeOf), carrier).toEqual([
                'close',
                'rtc.connect',
                'wait:diagnostic:absent',
                'loop',
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert', 'assert', 'assert', 'assert'],
                ...['messages.observe', 'assert', 'messages.observe', 'assert'],
                'close',
                'rtc.connect'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual([
                ADMITTED,
                ADMITTED,
                'status equals rejected',
                'failure.kind equals refused',
                'failure.reason equals capacity',
                'attempts equals 0',
                'state equals acknowledged',
                'state equals acknowledged'
            ]);
            const connects = body.flatMap((command) => command.kind === 'rtc.connect' ? [command] : []);
            expect(connects.map((command) => command.rallar?.almVolatileLimits), carrier)
                .toEqual([CAPACITY_LIMITS, undefined]);
            const [arrivals, ...rest] = bodyOf(scenario.receiver);
            expect(rest, carrier).toEqual([]);
            // The sender reconnects and waits before it sends, so the receiver's positive wait owns both.
            expect(arrivals, carrier).toMatchObject({
                kind: 'messages.received',
                count: 2,
                windowMs: 118_000,
                timeoutMs: 119_000
            });
        }
    });

    it('fits two capacity sends with room for background traffic, and never a third', () => {
        const send = scenarioOf('rtc', 'capacity').sender.commands.find(
            isRallarBlackBoxTestMessagesSendCommand
        );
        if (send === undefined) {
            throw new Error('capacity must send.');
        }
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender-session',
                route: { topicId: 'room.alm-conformance', resourceId: 'capacity', contextId: 'room-alm' },
                groupRef: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
                typeId: send.typeId,
                resource: send.payload,
                options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 30_000 }
            }
        );
        const bytes = computeALMessageEnvelopeBytes(message, AL_MESSAGE_RESOURCE_LIMITS).right;
        if (bytes === undefined) {
            throw new Error('A capacity send must be measurable.');
        }

        expect(send.payload).toMatchObject({ filler: 'x'.repeat(CAPACITY_FILLER_BYTES) });
        // 3 * 12 000 = 36 000: any envelope outweighs its filler, so two counted sends refuse the third.
        expect(3 * CAPACITY_FILLER_BYTES).toBe(CAPACITY_LIMITS.maxBytes);
        expect(bytes).toBeGreaterThan(CAPACITY_FILLER_BYTES);
        // The bare envelope stays under the planned one, so the planned overhead bounds the measured send.
        expect(bytes - CAPACITY_FILLER_BYTES).toBeLessThanOrEqual(PLANNED_ENVELOPE_OVERHEAD_BYTES);
        // 36 000 - 2 * (12 000 + 1 410) = 9 180 bytes are left after the second send.
        const headroom = CAPACITY_LIMITS.maxBytes - 2 * (CAPACITY_FILLER_BYTES + PLANNED_ENVELOPE_OVERHEAD_BYTES);
        expect(headroom).toBe(9_180);
        expect(headroom).toBeGreaterThanOrEqual(BACKGROUND_HEADROOM_BYTES);
    });

    it('refuses a send whose deadline lies past the age bound capacity/age with no attempt, under the constants', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = scenarioOf(carrier, 'capacity-age');
            const body = bodyOf(scenario.sender);

            expect(body.map(shapeOf), carrier).toEqual([
                'messages.send',
                'messages.observe',
                'assert',
                'assert',
                'assert',
                'assert',
                'assert'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual(REFUSED_AT_THE_BOUND('age'));
            expect(body[0], carrier).toMatchObject({
                kind: 'messages.send',
                ack: 'receiver',
                ttlMs: AL_VOLATILE_SESSION_MAX_AGE_MS + 1_000,
                timeoutMs: 10_000
            });
            expect(bodyOf(scenario.receiver).map(shapeOf), carrier).toEqual(['received:1:absent']);
        }
    });

    it('offers three ordered room sends on one key at once at the shipped rate, refuses the third ordered-track-rate with no attempt, and admits a fourth after one refill', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = scenarioOf(carrier, 'ordered-track-rate');
            const connectAt = scenario.sender.commands.findIndex((command) => command.kind === 'rtc.connect');
            const connect = scenario.sender.commands[connectAt];
            const body = bodyOf(scenario.sender);

            // A cell before this one may have left the page at a raised figure, so the prologue closes it and connects
            // at the shipped one, naming none.
            expect(scenario.sender.commands[connectAt - 1], carrier).toMatchObject({
                kind: 'close',
                commandId: `alm-${carrier}-ordered-track-rate-sender-close-before-ordered-track-rate`
            });
            expect(connect?.kind === 'rtc.connect' ? connect.rallar : undefined, carrier).not.toHaveProperty('almOrderedTrackRate');
            expect(body.map(shapeOf), carrier).toEqual([
                'parallel',
                ...['messages.observe', 'assert'],
                ...['messages.observe', 'assert'],
                ...['messages.observe', 'assert', 'assert', 'assert', 'assert'],
                'wait:diagnostic:absent',
                ...['messages.send', 'messages.observe', 'assert'],
                'wait:diagnostic:absent'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual([
                ADMITTED,
                ADMITTED,
                ...REFUSED_AT_THE_BOUND('ordered-track-rate').slice(1),
                ADMITTED
            ]);
            // The burst: one parallel group per send, so no admission commit stands between the three charges.
            const burst = body[0];
            const burstSends = burst?.kind === 'parallel' ? burst.groups.flatMap((group) => group.commands) : [];
            expect(
                burstSends.filter(isRallarBlackBoxTestMessagesSendCommand).map((send) => [send.orderingKey, send.seq, send.payload]),
                carrier
            ).toEqual([1, 2, 3].map((index) => [
                `alm-${carrier}-ordered-track-rate`,
                undefined,
                { marker: 'ordered-track-rate', carrier, index }
            ]));
            // One refill at the shipped figures, 500 ms, and a margin, before the fourth send; then no gap NACK.
            expect(body[10], carrier).toMatchObject({
                commandId: `alm-${carrier}-ordered-track-rate-sender-ordered-track-refill-refused`,
                timeoutMs: 600
            });
            expect(body[11], carrier).toMatchObject({ orderingKey: `alm-${carrier}-ordered-track-rate`, payload: { index: 4 } });
            expect(body.at(-1), carrier).toMatchObject({ match: { contains: `"nackReason":"gap","nackOrderingKey":"alm-${carrier}-ordered-track-rate:` } });
            expect(bodyOf(scenario.receiver).map(shapeOf), carrier).toEqual(['received:3', 'received:4:absent', 'wait:diagnostic:absent']);
            // The two burst sends mint in commit order, so the receiver claims no order of their indexes.
            expect(bodyOf(scenario.receiver)[0], carrier).not.toHaveProperty('ascendingBy');
        }
    });

    it('lowers the room track bound to 2, delivers two ordered room sends on two keys in order, refuses a third key capacity/room-tracks with no attempt, passes a held key at the bound, and restores it', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = scenarioOf(carrier, 'capacity-room-tracks');
            const body = bodyOf(scenario.sender);

            expect(body.map(shapeOf), carrier).toEqual([
                ...['stats', 'assert'],
                'close',
                'rtc.connect',
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert', 'assert', 'assert', 'assert', 'assert', 'assert'],
                ...['messages.send', 'messages.observe', 'assert'],
                ...['stats', 'assert', 'assert'],
                'close',
                'rtc.connect'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual([
                // No other cell of the family sends an ordered room send, so the page holds none whatever the order.
                'rallar.alm.orderedTrackRate.roomTracksHeld equals 0',
                // Each send waits for the one before it to be acknowledged, so the two arrive in their order.
                'state equals acknowledged',
                'state equals acknowledged',
                ...REFUSED_AT_THE_BOUND('room-tracks').slice(0, 4),
                // No carrier attempt and no hand-over: over rtc-with-ws-fallback no WS leg carries it either.
                'carrierFallback exists false',
                'failure.limit equals room-tracks',
                // A key the page holds passes at the bound.
                'state equals acknowledged',
                'rallar.alm.orderedTrackRate.roomTracksHeld equals 2',
                'rallar.alm.orderedTrackRate.roomTracks equals 2'
            ]);
            const connects = body.flatMap((command) => command.kind === 'rtc.connect' ? [command] : []);
            // The rate keeps its shipped figures, which one or two sends a key never reach; the volatile limits too.
            expect(connects.map((command) => command.rallar?.almOrderedTrackRate), carrier)
                .toEqual([{ sendsPerSecond: 2, burst: 2, roomTracks: 2 }, undefined]);
            expect(connects.map((command) => command.rallar?.almVolatileLimits), carrier).toEqual([undefined, undefined]);
            expect(
                body.filter(isRallarBlackBoxTestMessagesSendCommand)
                    .map((send) => [send.scope, send.orderingKey, send.seq, send.reliability, send.ack, send.payload]),
                carrier
            ).toEqual([[1, 1], [2, 2], [3, 3], [4, 1]].map(([index, key]) => [
                undefined,
                `alm-${carrier}-capacity-room-tracks-${key}`,
                undefined,
                'at-least-once',
                'receiver',
                { marker: 'capacity-room-tracks', carrier, index }
            ]));
            const [arrivals, ...rest] = bodyOf(scenario.receiver);
            expect([arrivals, ...rest].map(shapeOf), carrier).toEqual(['received:3', 'received:4:absent']);
            // The receiver's window opens before the sender's reconnect, so it owns the reconnect's readiness and the
            // three sends the sender waits out before its last one.
            expect(arrivals, carrier).toMatchObject({
                kind: 'messages.received',
                count: 3,
                ascendingBy: 'index',
                windowMs: 87_000,
                timeoutMs: 88_000
            });
        }
    });

    it('runs the room track bound in a family no other cell of which sends an ordered room send, so its figure holds in any order', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const others = createAlmConformanceRecipes({ ...toConformanceInput(carrier), laneFamilies: ['addressed'] })
                .filter((scenario) => scenario.scenarioKey !== 'capacity-room-tracks');

            expect(others.length, carrier).toBeGreaterThan(0);
            for (const scenario of others) {
                for (const recipe of [scenario.sender, scenario.receiver]) {
                    expect([...toOrderedRoomSendKeys(recipe)], recipe.recipeId).toEqual([]);
                }
            }
        }
    });

    it('fills the track bound with ordered world broadcasts over the carriers whose page can author one, refuses the third capacity/tracks with no attempt, reads the ledger at the bound, and restores it', () => {
        // Since D529 every ordered room send is minted on the durable lane and a peer send carries no ordering, so
        // only an ordered world broadcast reaches the outbound volatile track bound; an RTC page sends no world send.
        expect(() => scenarioOf('rtc', 'capacity-tracks')).toThrow('rtc must run capacity-tracks.');
        for (const carrier of ['ws', 'rtc-with-ws-fallback'] as const) {
            const scenario = scenarioOf(carrier, 'capacity-tracks');
            const body = bodyOf(scenario.sender);

            expect(body.map(shapeOf), carrier).toEqual([
                'close',
                'rtc.connect',
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert'],
                ...['messages.send', 'messages.observe', 'assert', 'assert', 'assert', 'assert', 'assert'],
                ...['stats', 'assert', 'assert', 'assert'],
                ...['messages.observe', 'assert', 'messages.observe', 'assert'],
                'close',
                'rtc.connect'
            ]);
            expect(assertionsOf(scenario.sender), carrier).toEqual([
                ADMITTED,
                ADMITTED,
                ...REFUSED_AT_THE_BOUND('tracks'),
                // The ledger's own reading at the bound: both admitted sends still hold their tracks.
                'rallar.alm.usage.tracks equals 2',
                'rallar.alm.limits.maxTracks equals 2',
                'rallar.alm.overloaded equals false',
                // A world broadcast has no logical recipient to acknowledge it, so its terminal state is the transport's.
                'state equals transport-accepted',
                'state equals transport-accepted'
            ]);
            const connects = body.flatMap((command) => command.kind === 'rtc.connect' ? [command] : []);
            expect(connects.map((command) => command.rallar?.almVolatileLimits), carrier)
                .toEqual([{ ...AL_VOLATILE_SESSION_LIMITS, maxTracks: 2 }, undefined]);
            // Each send is the first of its own ordering key, so each would open one track.
            expect(
                body.filter(isRallarBlackBoxTestMessagesSendCommand)
                    .map((send) => [send.scope, send.topicId, send.orderingKey, send.seq, send.reliability, send.ack]),
                carrier
            ).toEqual([1, 2, 3].map((index) => [
                'world',
                'app.alm-conformance.world',
                `alm-${carrier}-capacity-tracks-${index}`,
                1,
                'at-least-once',
                'none'
            ]));
            // The world topic is not the receiver's channel: the receiver only completes the room the sender joins.
            expect(bodyOf(scenario.receiver), carrier).toEqual([]);
        }
    });
});
