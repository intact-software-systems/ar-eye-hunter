import { describe, expect, it } from 'vitest';

import type { RallarBlackBoxBrowserRallarEvent } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { computePublicationWorkloadExcludedFigures } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-excluded-figures.ts';
import {
    createPublicationWorkloadRecipes,
    type PublicationWorkloadRoleRecipe
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { FRAME_TYPE_ID, GRANTED_POINT, toCommandsAfterBarrier } from './publication-workload-test-point.ts';

const INBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.inbound_diagnostics';

function createExcludedRole(role: 'unsubscribed-holder' | 'non-holder'): PublicationWorkloadRoleRecipe {
    const found = createPublicationWorkloadRecipes(GRANTED_POINT).right?.rooms[0].roles.find((candidate) => candidate.role === role);
    if (found === undefined) {
        throw new Error(`The granted point holds no ${role}.`);
    }
    return found;
}

/** One of the page's own ALM inbound diagnostics about frame `index + 1`. */
function toDiagnostic(data: Readonly<Record<string, ApiJsonValue>>): RallarBlackBoxBrowserRallarEvent {
    return { kind: 'diagnostic', topic: INBOUND_DIAGNOSTICS_TOPIC, data: { typeId: FRAME_TYPE_ID, ...data } };
}

function toAdmitted(index: number): RallarBlackBoxBrowserRallarEvent {
    return toDiagnostic({ kind: 'admission-outcome', msgId: `msg-${index}`, outcome: 'committed', reason: 'admitted' });
}

function toDispatch(index: number, disposition: string): RallarBlackBoxBrowserRallarEvent {
    return toDiagnostic({ kind: 'dispatch-decision', msgId: `msg-${index}`, disposition });
}

function toCopy(index: number, topic: string): RallarBlackBoxBrowserRallarEvent {
    return {
        kind: 'message',
        topic,
        connection: 'publication-workload-excluded',
        typeId: FRAME_TYPE_ID,
        data: { msgId: `msg-${index}`, typeId: FRAME_TYPE_ID, payload: { seq: index + 1, sentAtEpochMs: 1, pad: '' } }
    };
}

/** The excluded role's commands after the complete barrier, its stats left out, run on a page that logged `events`. */
async function runExclusionGates(events: readonly RallarBlackBoxBrowserRallarEvent[]): Promise<readonly string[]> {
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined });
    events.forEach((event) => runtime.receiveRallarBrowserEvent(event));
    const commands = toCommandsAfterBarrier(createExcludedRole('non-holder').recipe, 'publication-workload-complete')
        .filter((command) => command.kind !== 'stats');
    const failed: string[] = [];
    for (const command of commands) {
        const result = await runtime.execute(command);
        if (!result.ok) {
            failed.push(result.commandId);
        }
    }
    return failed;
}

describe('the gates of a member a granted topic excludes', () => {
    it('has both excluded roles meet the publishers at the complete barrier, read their stats, and then gate their page\'s whole history', () => {
        for (const role of ['unsubscribed-holder', 'non-holder'] as const) {
            const commands = toCommandsAfterBarrier(createExcludedRole(role).recipe, 'publication-workload-setup-complete');

            expect(commands.map((command) => command.commandId), role).toEqual([
                'publication-workload-excluded-complete',
                'publication-workload-excluded-stats',
                'publication-workload-excluded-no-copy-ws',
                'publication-workload-excluded-no-copy-rtc',
                'publication-workload-excluded-no-dispatch-ordering-retry',
                'publication-workload-excluded-no-dispatch-ordering-completed',
                'publication-workload-excluded-no-dispatch-consumer-unavailable',
                'publication-workload-excluded-no-dispatch-port-retry',
                'publication-workload-excluded-no-dispatch-port-threw',
                'publication-workload-excluded-no-dispatch-port-returned'
            ]);
            expect(commands.slice(2).every((command) => command.kind === 'wait' && command.absent === true && command.timeoutMs === 0))
                .toBe(true);
        }
    });

    it('passes a page that admitted and forwarded every frame and dispatched none toward its application', async () => {
        expect(await runExclusionGates([toAdmitted(0), toDispatch(0, 'local-disabled'), toAdmitted(1)])).toEqual([]);
    });

    it.each(['rallar.browser.ws.message', 'rallar.browser.messages.rtc.message'])(
        'fails a page whose inbound log holds a copy on %s',
        async (topic) => {
            const tail = topic === 'rallar.browser.ws.message' ? 'ws' : 'rtc';

            expect(await runExclusionGates([toAdmitted(0), toCopy(0, topic)]))
                .toEqual([`publication-workload-excluded-no-copy-${tail}`]);
        }
    );

    it.each(['consumer-unavailable', 'port-returned', 'ordering-completed'])(
        'fails a page that took a frame\'s dispatch toward its application, ending %s, though no listener logged it',
        async (disposition) => {
            expect(await runExclusionGates([toAdmitted(0), toDispatch(0, disposition)]))
                .toEqual([`publication-workload-excluded-no-dispatch-${disposition}`]);
        }
    );

    it('passes a page that dispatched another type toward its application', async () => {
        const other = { ...toDispatch(0, 'port-returned'), data: { kind: 'dispatch-decision', typeId: 'other', msgId: 'm', disposition: 'port-returned' } };

        expect(await runExclusionGates([other])).toEqual([]);
    });
});

describe('the figures of a member a granted topic excludes', () => {
    /** A row of the recorder's `events.jsonl` for an event the page of `agentId` logged. */
    function toRow(agentId: string, event: RallarBlackBoxBrowserRallarEvent): ApiJsonValue {
        return { agentId, atEpochMs: 1, value: { kind: event.kind ?? null, topic: event.topic ?? null, payload: { data: event.data as ApiJsonValue } } };
    }

    it('counts each frame once by its id: three admitted, one of them dispatched toward the application, and its own rows alone', () => {
        const rows = [
            ...[0, 1, 2].map((index) => toRow('controller-04', toAdmitted(index))),
            // A replay of a retained admission states its outcome again.
            toRow('controller-04', toAdmitted(0)),
            toRow('controller-04', toDispatch(1, 'local-disabled')),
            toRow('controller-04', toDispatch(2, 'consumer-unavailable')),
            toRow('controller-04', toDispatch(2, 'consumer-unavailable')),
            toRow('controller-05', toAdmitted(7))
        ];

        expect(computePublicationWorkloadExcludedFigures({ agentId: 'controller-04', role: 'unsubscribed-holder', eventRows: rows }))
            .toEqual({
                agentId: 'controller-04',
                role: 'unsubscribed-holder',
                recordedCopies: 0,
                receivedFrames: 3,
                deliveredFrames: 1,
                undeliveredFrames: 2
            });
    });
});
