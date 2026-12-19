import { createStableRtcLayoutWait } from '@shared-test/rallar-bb-test/fixtures/create-stable-rtc-layout-wait.ts';
import { RALLAR_BLACK_BOX_RTC_READINESS_TIMEOUT_MS } from '@shared-test/rallar-bb-test/fixtures/live-rtc-setup.ts';
import type {
    RallarBlackBoxTestBarrierCommand,
    RallarBlackBoxTestCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import {
    createBudgetedManifestEntry,
    HETZNER_DISTRIBUTED_MANIFEST_GROUP,
    type HetznerDistributedManifestEntry
} from './hetzner-manifest-entry.ts';
import { toRoomControl, toRoomSetup } from './hetzner-room-proof-commands.ts';

const group = HETZNER_DISTRIBUTED_MANIFEST_GROUP;
const connection = 'convergenceRtc';

export function createRtcConvergenceEntry(): HetznerDistributedManifestEntry {
    const agentCount = 100;
    const name = 'rtc-convergence-100-agent';
    return createBudgetedManifestEntry({
        filePath: 'apps/rallar-black-box/manifests/hetzner/diagnostic/' + name + '.json',
        title: 'RTC convergence ' + agentCount + ' agents',
        description: 'Require the same reciprocal layout and peers at two checkpoints 30 seconds apart. ' +
            'Every agent must send and receive a fresh control at each checkpoint.',
        distributedRunId: 'hetzner-diagnostic-' + name,
        recipes: [{
            schemaVersion: 1,
            recipeId: 'rtc-convergence',
            name: 'RTC convergence',
            continueOnFailure: false,
            commands: createRtcConvergenceCommands()
        }],
        agentCount,
        profiles: ['rtc', 'convergence', 'diagnostic'],
        live: true,
        targetAgentIds: [],
        targetPolicyMode: 'all-online-group-members',
        rolePattern: 'all-agents',
        mainline: false,
        diagnostic: true,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: { participantCount: agentCount, transport: 'realtime' }
    });
}

export function createRtcConvergenceCommands(): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toRoomSetup(
            {
                group,
                connection,
                prefix: 'convergence',
                groupRequestId: 'convergence-group-{runtimeIdentity}',
                memberRequestId: 'convergence-member-{runtimeIdentity}'
            },
            RALLAR_BLACK_BOX_RTC_READINESS_TIMEOUT_MS,
            barrier('members-ready')
        ),
        barrier('connected'),
        ...checkpoint('opening'),
        {
            kind: 'wait',
            commandId: 'observe-send-failures',
            absent: true,
            timeoutMs: 30_000,
            match: { kind: 'diagnostic', topic: 'rallar.bb.rtc.send_failed' }
        },
        ...checkpoint('closing'),
        {
            kind: 'assert',
            commandId: 'same-layout',
            operator: 'equals',
            source: 'resultCache.closing-send-control.value.selection.room.acceptedLayoutIdentity',
            comparisonSource: 'resultCache.opening-send-control.value.selection.room.acceptedLayoutIdentity'
        },
        {
            kind: 'assert',
            commandId: 'same-peers',
            operator: 'sameUniqueStringSet',
            source: 'resultCache.closing-send-control.value.peerIds',
            comparisonSource: 'resultCache.opening-send-control.value.peerIds'
        },
        {
            kind: 'barrier',
            commandId: 'outcomes-collected',
            barrierId: 'outcomes-collected',
            timeoutMs: 30_000,
            runOnFailure: true
        }
    ];
}

function barrier(barrierId: string): RallarBlackBoxTestBarrierCommand {
    return { kind: 'barrier', commandId: barrierId, barrierId, timeoutMs: 180_000 };
}

function checkpoint(prefix: 'opening' | 'closing'): readonly RallarBlackBoxTestCommand[] {
    return [
        createStableRtcLayoutWait({ group, prefix, settleTimeoutMs: 60_000 }),
        barrier(prefix + '-settled'),
        ...toRoomControl({
            group,
            connection,
            prefix,
            controlTopic: 'black-box.convergence.' + prefix
        }, prefix + '-layout'),
        // A successful lane command may have queued every control. Require an actual outbound witness.
        {
            kind: 'assert',
            commandId: prefix + '-sent',
            operator: 'equals',
            source: 'resultCache.' + prefix + '-send-control.value.results.0.result.status',
            expected: 'sent'
        }
    ];
}
