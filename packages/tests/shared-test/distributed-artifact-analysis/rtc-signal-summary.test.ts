import { expect, it } from 'vitest';

import { installRtcSignalDelivery } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { computeSignalSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-signal-summary.ts';
import {
    joinRtcApiTiming,
    summarizeSignal,
    toMessageKey,
    type Message
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/join-rtc-api-timing.ts';
import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { toSafeApiTimingRecord } from '../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';
import {
    createRoomCheckOfMembers,
    createRtcSignalingMessage
} from '../../shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { SimulatedWebSocket } from '../../shared/native-websocket-fixture.ts';
import { createServerIngressFixture } from '../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../shared/websocket/attach-test-web-socket.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

it('sums the signals an API process wrote here and sent over a link, from the rows its delivery records', async () => {
    const { server, service } = await createServerIngressFixture();
    const receiver = new SimulatedWebSocket('ws://receiver');
    await receiver.open();
    attachTestWebSocket(server, new ConnectionContext({ id: 'here', socket: receiver }));
    const rows: RallarTimingEvent[] = [];
    const delivery = installRtcSignalDelivery({
        service,
        links: {
            sendDirectMessage: () => ({ sent: 1, 'link-down': 0, 'link-full': 0, 'too-large': 0 }),
            onDirectMessageDo: () => {}
        },
        decideDelivery: deliverToOpenSocket,
        roomCheck: createRoomCheckOfMembers('sender', 'here', 'elsewhere'),
        turns: new KeyedSerialRuns<string>(),
        nowEpochMs: () => Date.now(),
        timing: (event) => rows.push(event),
        ownStreamId: 'stream'
    });
    const signals = ['here', 'elsewhere'].map((toId) => createRtcSignalingMessage(`offer-${toId}`, { toId }));
    const joins = new Map(signals.map((signal) => {
        const message: Message = { transport: [], server: [] };
        const target = signal.targets?.mode === 'unicast' ? signal.targets.toPeerId : '';
        const { senderId, msgId, traceId } = signal.id;
        return [toMessageKey({ senderId, msgId, traceId })!, { target, message }];
    }));

    for (const signal of signals) {
        await delivery.accept(signal, SCOPE);
    }
    const coverage = joinRtcApiTiming(joins, rows.flatMap((row) => toSafeApiTimingRecord(JSON.stringify(row)) ?? []));

    expect(coverage).toMatchObject({ availableServerRows: 2, matchedServerRows: 2 });
    expect(computeSignalSummary([...joins.values()].map(({ message }) => summarizeSignal(message)))).toMatchObject({
        messages: 2,
        outcomes: { 'socket-sent': 1, 'link-send': 1 },
        relayDurationMs: { measured: 2 },
        socketSendMs: { measured: 1 },
        localSends: 1
    });
});
