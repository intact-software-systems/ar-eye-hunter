import {
    describe,
    expect,
    it
} from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    ALM_CONFORMANCE_LANE_FAMILIES,
    type CreateAlmConformanceRecipesInput
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';

import { CONFORMANCE_PRINCIPAL_IDS } from './alm-conformance-test-input.ts';

const MINIMUM_DEADLINE_MS = 17_000;
const MINIMUM_POST_EXPIRY_OBSERVATION_MS = 2_500;

function conformanceInput(
    carrier: CreateAlmConformanceRecipesInput['carrier'],
    deadlineMs = MINIMUM_DEADLINE_MS
): CreateAlmConformanceRecipesInput {
    return {
        group: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
        carrier,
        typeId: 'alm.conformance',
        senderConnection: 'sender',
        receiverConnection: 'receiver',
        deadlineMs,
        laneFamilies: ALM_CONFORMANCE_LANE_FAMILIES,
        principalIdsByRole: CONFORMANCE_PRINCIPAL_IDS
    };
}

describe('ALM conformance deadline expiry', () => {
    it('rejects a deadline that cannot contain the worst-case fault and expiry windows', () => {
        expect(() => createAlmConformanceRecipes(conformanceInput('rtc', MINIMUM_DEADLINE_MS - 1)))
            .toThrow(
                new RangeError(
                    `createAlmConformanceRecipes requires deadlineMs of at least ${MINIMUM_DEADLINE_MS}.`
                )
            );
        expect(() => createAlmConformanceRecipes(conformanceInput('rtc'))).not.toThrow();
    });

    it('keeps admission live while fitting the pre-send faults and expiry inside every receiver window', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(conformanceInput(carrier));
            const deadline = scenarios
                .find((scenario) => scenario.scenarioId === 'deadline-expiry');
            const senderCommands = deadline?.sender.commands ?? [];
            const sendAt = senderCommands.findIndex((command) => command.kind === 'messages.send');
            const send = senderCommands[sendAt];
            const faultBudgetMs = senderCommands.slice(0, sendAt).reduce(
                (total, command) =>
                    command.kind === 'fault.inject'
                        ? total + (command.timeoutMs ?? 0)
                        : total,
                0
            );
            const received = deadline?.receiver.commands.find(
                (command) => command.kind === 'messages.received'
            );

            expect(send).toMatchObject({ timeoutMs: 7_500, ttlMs: 7_500 });
            expect(received?.windowMs).toBeGreaterThanOrEqual(
                faultBudgetMs + 7_500 + MINIMUM_POST_EXPIRY_OBSERVATION_MS
            );
        }
    });

    it('expands only the non-expiring send budget', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(conformanceInput(carrier, 18_000));
            const baselineCommands = scenarios
                .find((scenario) => scenario.scenarioId === 'delivery-baseline')
                ?.sender.commands ?? [];
            const baselineReceived = scenarios
                .find((scenario) => scenario.scenarioId === 'delivery-baseline')
                ?.receiver.commands.find((command) => command.kind === 'messages.received');
            const rejectionCommands = scenarios
                .find((scenario) => scenario.scenarioId === 'bounded-rejection')
                ?.sender.commands ?? [];

            expect(baselineCommands.find((command) => command.kind === 'messages.send'))
                .toMatchObject({ timeoutMs: 10_000 });
            expect(baselineCommands.find((command) => command.kind === 'messages.receipts'))
                .toMatchObject({ timeoutMs: 5_000 });
            expect(baselineReceived).toMatchObject({ windowMs: 27_000, timeoutMs: 28_000 });
            expect(rejectionCommands.find((command) => command.kind === 'messages.cancel'))
                .toMatchObject({ timeoutMs: 5_000 });
        }
    });

    it('the rtc recipe waits for the lane\'s held-send-expired diagnostic and the ws recipe does not', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const commands = createAlmConformanceRecipes(conformanceInput(carrier))
                .find((scenario) => scenario.scenarioId === 'deadline-expiry')?.sender.commands ?? [];
            const expiredAt = commands.findIndex((command) => command.kind === 'assert' && command.commandId?.endsWith('assert-expired-1') === true);
            const heldSendWaits = commands.flatMap((command, index) =>
                command.kind === 'wait' && command.match.kind === 'diagnostic' &&
                    command.match.payloadFields?.['data.kind'] === 'held-send-expired'
                    ? [{ command, index }]
                    : []
            );

            if (carrier !== 'rtc') {
                expect(heldSendWaits, carrier).toEqual([]);
                continue;
            }
            expect(heldSendWaits).toHaveLength(1);
            expect(heldSendWaits[0]!.index).toBeGreaterThan(expiredAt);
            expect(heldSendWaits[0]!.command).toMatchObject({
                match: {
                    kind: 'diagnostic',
                    topic: 'rallar.browser.alm.outbound_diagnostics',
                    contains: expect.stringContaining('send-1.value.msgId}'),
                    payloadFields: { 'data.kind': 'held-send-expired' },
                    // The cell's history: a lapse the lane stated before the wait began still matches.
                    sinceCommandIdPrefix: 'alm-rtc-deadline-expiry-sender-'
                }
            });
        }
    });

    it('holds the sender faults until the handle expired, then releases each one', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const deadline = createAlmConformanceRecipes(conformanceInput(carrier))
                .find((scenario) => scenario.scenarioId === 'deadline-expiry');
            const commands = deadline?.sender.commands ?? [];
            const expiredAt = commands.findIndex((command) => command.kind === 'assert' && command.commandId?.endsWith('assert-expired-1') === true);
            const faultsOf = (from: number, to: number) =>
                commands.slice(from, to).flatMap((command) =>
                    command.kind === 'fault.inject' && command.carrier !== 'product-socket' ? [`${command.faultId}:${String(command.remaining)}`] : []
                );
            const faultIds = carrier === 'rtc-with-ws-fallback'
                ? ['drop-rtc', 'drop-ws']
                : [`drop-${carrier}`];
            const typeId = `alm.conformance.${carrier}.deadline-expiry`;

            expect(faultsOf(0, expiredAt), carrier)
                .toEqual(faultIds.map((faultId) => `${faultId}-${typeId}:until-cleared`));
            expect(faultsOf(expiredAt + 1, commands.length), carrier)
                .toEqual(faultIds.map((faultId) => `${faultId}-${typeId}:0`));
        }
    });
});
