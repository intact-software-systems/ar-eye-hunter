import { describe, expect, it } from 'vitest';

import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RecordedAlmConformanceParticipant } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmRelayedLoss } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-loss.ts';
import type { RallarBlackBoxTestRecipe, RallarBlackBoxTestResult } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const KEY = 'relayed-loss-repair';
const NO_LOSS = `${KEY}: no page's armed loss rewrote a frame, so no relay lost a forward.`;

function toRecipes(): Readonly<Record<AlmConformanceRole, RallarBlackBoxTestRecipe>> {
    const scenario = createAlmConformanceRecipes(toConformanceInput('rtc')).find((candidate) => candidate.scenarioKey === KEY);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${KEY} scenario must declare recipient-b.`);
    }
    return { sender: scenario.sender, receiver: scenario.receiver, 'recipient-b': scenario.recipientB } as Readonly<
        Record<AlmConformanceRole, RallarBlackBoxTestRecipe>
    >;
}

/** Every page's recorded run, each release reading the rewrites `acted` gives for its command id, else none. */
function toParticipants(acted: Readonly<Record<string, number>>): readonly RecordedAlmConformanceParticipant[] {
    return Object.entries(toRecipes()).map(([role, recipe]) => ({
        participant: { role, agentId: role, commandId: `${role}-root`, recipe, result: undefined },
        results: new Map(recipe.commands.map((command): [string, RallarBlackBoxTestResult] => [command.commandId!, {
            commandId: command.commandId!,
            kind: command.kind,
            ok: true,
            status: 'ok',
            value: command.kind === 'fault.inject' ? { acted: { rewrite: acted[command.commandId!] ?? 0 } } : {},
            startedAtEpochMs: 1,
            endedAtEpochMs: 2,
            durationMs: 1
        }]))
    }));
}

function assess(acted: Readonly<Record<string, number>>): readonly string[] {
    const participants = toParticipants(acted);
    return assessAlmRelayedLoss({ sender: participants[0]!, participants });
}

describe('the relay loss of relayed-loss-repair', () => {
    it('names every page\'s release of the loss it armed for each other origin\'s track', () => {
        expect(toRecipes().sender.metadata?.almRelayedLossReleases).toEqual([
            { role: 'receiver', commandId: `alm-rtc-${KEY}-receiver-relay-loss-sender-release` },
            { role: 'recipient-b', commandId: `alm-rtc-${KEY}-recipient-b-relay-loss-sender-release` },
            { role: 'sender', commandId: `alm-rtc-${KEY}-sender-relay-loss-receiver-release` },
            { role: 'recipient-b', commandId: `alm-rtc-${KEY}-recipient-b-relay-loss-receiver-release` }
        ]);
    });

    it('fails the cell when no page\'s loss rewrote a frame, though each origin lost its own', () => {
        expect(assess({
            [`alm-rtc-${KEY}-sender-origin-loss-release`]: 1,
            [`alm-rtc-${KEY}-receiver-origin-loss-release`]: 1
        })).toEqual([NO_LOSS]);
    });

    it('passes the cell when one relay\'s loss rewrote its forward', () => {
        expect(assess({ [`alm-rtc-${KEY}-recipient-b-relay-loss-receiver-release`]: 1 })).toEqual([]);
    });
});
