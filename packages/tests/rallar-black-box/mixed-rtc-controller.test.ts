import { expect, it } from 'vitest';

import { readFleetEvents } from '../../../scripts/hosted-rallar/mixed-rtc/read-fleet-events.ts';
import { computeMixedRosterState } from '../../../scripts/hosted-rallar/mixed-rtc/run-hosted-recipe.ts';

it('admits only the exact connected pair from this run', () => {
    const identity = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'trial', provider: 'github-actions' };
    const github = { identity, agentId: 'github-01', connected: true, runId: 'trial' };
    const cloudflare = { ...github, agentId: 'cloudflare-02', identity: { ...identity, provider: 'cloudflare' } };
    const roster = { github: ['github-01'], cloudflare: ['cloudflare-02'] };
    const state = (agents: (typeof github)[]) => computeMixedRosterState('trial', { runId: 'trial', agents }, roster);
    const larger = { github: ['github-01', 'github-03'], cloudflare: ['cloudflare-02'] };
    expect(computeMixedRosterState('trial', { runId: 'trial', agents: [cloudflare, github] }, larger)).toBe('waiting');
    expect(computeMixedRosterState('trial', { runId: 'trial', agents: [cloudflare, github, { ...github, agentId: 'github-03' }] }, larger)).toBe('ready');
    expect(state([cloudflare, github])).toBe('ready');
    expect(state([github])).toBe('waiting');
    expect(state([github, { ...cloudflare, connected: false }])).toBe('waiting');
    expect(state([github, github])).toBe('invalid');
    expect(state([cloudflare, { ...github, runId: 'other' }])).toBe('invalid');
    expect(state([cloudflare, github, { ...github, agentId: 'other' }])).toBe('invalid');
    expect(state([github, { ...cloudflare, agentId: 'other' }])).toBe('invalid');
});

it('streams fleet evidence across UTF-8 chunks, including malformed correlation candidates', async () => {
    const message = {
        agentId: 'github-01',
        value: {
            kind: 'message',
            connection: 'absenceRtc',
            transport: 'realtime',
            topic: 'rallar.browser.realtime.message',
            payload: {
                roomId: 'trial',
                peerId: 'før',
                remotePeerId: 'sender',
                data: { topic: 'black-box.absence.control', marker: 'same-room-positive-control', actor: 'client' }
            }
        }
    };
    const snapshot = { value: { kind: 'diagnostic', topic: 'rallar.browser.formation.changed' } };
    const sendStarted = {
        value: { kind: 'diagnostic', topic: 'unexpected', payload: { topic: 'rallar.browser.realtime.send_started' } }
    };
    const discarded = [
        { value: { kind: 'stats' } },
        { value: { kind: 'diagnostic', topic: 'rallar.browser.realtime.send_completed' } },
        { value: { kind: 'message', topic: 'other' } },
        { value: { ...message.value, payload: { ...message.value.payload, roomId: 'other' } } }
    ];
    const recorded = [...discarded, message, snapshot, sendStarted, message];
    const bytes = new TextEncoder().encode(recorded.map((row) => JSON.stringify(row)).join('\r\n'));
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const byte of bytes) {
                controller.enqueue(Uint8Array.of(byte));
            }
            controller.close();
        }
    });
    expect(await readFleetEvents(new Response(stream), 'trial')).toEqual([message, snapshot, sendStarted, message]);
    await expect(readFleetEvents(new Response('{"value":'), 'trial')).rejects.toThrow();
    await expect(readFleetEvents(new Response('denied', { status: 403 }), 'trial')).rejects.toThrow('Missing recorded events');
});

it('discards definitively foreign diagnostics while keeping conflicting scope evidence', async () => {
    const topic = 'rallar.browser.formation.changed';
    const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'other' };
    const foreign = {
        agentId: 'github-01',
        value: {
            kind: 'diagnostic',
            topic,
            payload: { topic, roomId: 'other', data: { roomRef, room: { desiredPeerIds: [] } } }
        }
    };
    const { value } = foreign;
    const wrongScope = {
        ...foreign,
        value: {
            ...value,
            payload: {
                ...value.payload,
                roomId: 'trial',
                data: { roomRef: { ...roomRef, groupId: 'trial', workspaceId: 'foreign' } }
            }
        }
    };
    const conflict = { ...foreign, value: { ...value, payload: { ...value.payload, roomId: 'trial' } } };
    const inScope = {
        ...conflict,
        value: {
            ...conflict.value,
            payload: {
                ...conflict.value.payload,
                data: { roomRef: { ...roomRef, groupId: 'trial' } }
            }
        }
    };
    const response = new Response([foreign, conflict, wrongScope, inScope].map((row) => JSON.stringify(row)).join('\n'));
    expect(await readFleetEvents(response, 'trial')).toEqual([conflict, inScope]);
});

it('streams only top-level mixed recipe command results and keeps conflicting evidence for analysis', async () => {
    const ids = [
        'rtc-absence-connect',
        'mixed-settle',
        'rtc-absence-send-control',
        'rtc-absence-positive-control',
        'rtc-absence-no-leak-probe',
        'rtc-absence-no-send-failures',
        'rtc-absence-stats'
    ];
    const result = (commandId: string) => ({
        agentId: 'github-01',
        commandId,
        value: { kind: 'result', topic: 'rallar.bb.command.result', commandId, payload: { commandId } }
    });
    const selected = [...ids.map(result), { ...result('rtc-absence-stats'), commandId: 'other' }, result('rtc-absence-stats')];
    const rows = [
        result('rtc-absence-ensure-group'),
        result('mixed-settle:i1:c1:mixed-settle-stats'),
        result('other'),
        { commandId: 'rtc-absence-stats', value: { kind: 'stats', topic: 'rallar.bb.stats' } },
        ...selected
    ];
    const response = new Response(rows.map((row) => JSON.stringify(row)).join('\n'));
    expect(await readFleetEvents(response, 'trial')).toEqual(selected);
});
