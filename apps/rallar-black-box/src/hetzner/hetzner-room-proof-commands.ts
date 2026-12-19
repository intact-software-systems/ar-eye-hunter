import type { RallarBlackBoxDistributedGroupRef } from '@shared-test/rallar-bb-test/distributed-run.ts';
import {
    createRallarBlackBoxEnsureGroupCommands,
    RALLAR_BLACK_BOX_ENSURE_GROUP_TIMEOUT_MS,
    RALLAR_BLACK_BOX_RTC_CONNECT_ESTABLISHMENT_TIMEOUT_MS,
    RALLAR_BLACK_BOX_RTC_ROOM_CONNECT_TIMEOUT_MS
} from '@shared-test/rallar-bb-test/fixtures/live-rtc-setup.ts';
import type {
    RallarBlackBoxTestBarrierCommand,
    RallarBlackBoxTestCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

interface RoomConnection {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly prefix: string;
    readonly connection: string;
}

interface RoomControl extends RoomConnection {
    readonly controlTopic: string;
}

interface RoomSetup extends RoomConnection {
    readonly groupRequestId: string;
    readonly memberRequestId: string;
}

export interface HetznerRoomProofInput extends RoomSetup, RoomControl {
    readonly leakProbeTopic: string;
    readonly absencePurpose: string;
}

export function toHetznerRoomProofCommands(input: HetznerRoomProofInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toRoomSetup(input, 10_000, undefined),
        ...toRoomControl(input),
        toRoomProofAbsenceWait(input)
    ];
}

export function toRoomSetup(
    input: RoomSetup,
    readyTimeoutMs: number,
    membershipBarrier: RallarBlackBoxTestBarrierCommand | undefined
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...createRallarBlackBoxEnsureGroupCommands({
            commandPrefix: input.prefix,
            requestPrefix: input.prefix,
            group: input.group,
            groupRequestId: input.groupRequestId,
            memberRequestId: input.memberRequestId,
            timeoutMs: RALLAR_BLACK_BOX_ENSURE_GROUP_TIMEOUT_MS
        }),
        ...(membershipBarrier ? [membershipBarrier] : []),
        toRoomProofConnect(input, readyTimeoutMs)
    ];
}

function toRoomProofConnect(input: RoomConnection, readyTimeoutMs: number): RallarBlackBoxTestCommand {
    const group = input.group;
    return {
        kind: 'rtc.connect',
        commandId: `${input.prefix}-connect`,
        connection: input.connection,
        actor: '{auth.clientId}',
        roomId: group.groupId,
        applicationId: group.applicationId,
        workspaceId: group.workspaceId,
        roomRef: group,
        transport: 'realtime',
        timeoutMs: RALLAR_BLACK_BOX_RTC_ROOM_CONNECT_TIMEOUT_MS,
        rallar: { timeoutMs: RALLAR_BLACK_BOX_RTC_CONNECT_ESTABLISHMENT_TIMEOUT_MS },
        readiness: {
            minReadyPeers: 1,
            timeoutMs: readyTimeoutMs,
            intervalMs: 100
        }
    };
}

export function toRoomControl(input: RoomControl, layoutBarrierId?: string): readonly RallarBlackBoxTestCommand[] {
    const waitForReadyPeersMs = layoutBarrierId ? 15_000 : 0;
    const group = input.group;
    return [{
        kind: 'rtc.send',
        commandId: `${input.prefix}-send-control`,
        connection: input.connection,
        applicationId: group.applicationId,
        workspaceId: group.workspaceId,
        roomRef: group,
        transport: 'realtime',
        send: {
            roomId: group.groupId,
            roomRef: group,
            ...(layoutBarrierId ? { waitForReadyPeersMs, layoutBarrierId } : {}),
            data: {
                topic: input.controlTopic,
                marker: 'same-room-positive-control',
                actor: '{auth.clientId}'
            }
        },
        timeoutMs: 3_000 + waitForReadyPeersMs
    }, {
        kind: 'wait',
        commandId: `${input.prefix}-positive-control`,
        timeoutMs: 10_000,
        ...(!layoutBarrierId
            ? {
                metadata: {
                    purpose: 'Same-room positive control: the control frame must arrive ' +
                        'before any absence claim.'
                }
            }
            : {}),
        match: {
            kind: 'message',
            connection: input.connection,
            topic: 'rallar.browser.realtime.message',
            payloadPath: 'data.topic',
            equals: input.controlTopic
        }
    }];
}

function toRoomProofAbsenceWait(input: HetznerRoomProofInput): RallarBlackBoxTestCommand {
    return {
        kind: 'wait',
        commandId: `${input.prefix}-no-leak-probe`,
        absent: true,
        timeoutMs: 4_000,
        metadata: {
            purpose: input.absencePurpose
        },
        match: {
            kind: 'message',
            connection: input.connection,
            topic: 'rallar.browser.realtime.message',
            payloadPath: 'data.topic',
            equals: input.leakProbeTopic
        }
    };
}
