import { expect, it } from 'vitest';

import { computeFleetReceipts } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';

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
    const release = {
        agentId: 'github-01',
        value: {
            kind: 'event',
            topic: 'rallar.bb.barrier.resolved',
            payload: {
                barrierId: 'mixed-layout-1',
                resolution: { outcome: 'released', layoutStatus: 'ready', arrivedAgentIds: ['github-01', 'cloudflare-02'] }
            }
        }
    };
    const recorded = [...discarded, message, snapshot, release, sendStarted, message];
    const bytes = new TextEncoder().encode(recorded.map((row) => JSON.stringify(row)).join('\r\n'));
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const byte of bytes) {
                controller.enqueue(Uint8Array.of(byte));
            }
            controller.close();
        }
    });
    expect(await readFleetEvents(new Response(stream), 'trial', ['rallar.bb.barrier.resolved'])).toEqual([message, snapshot, release, sendStarted, message]);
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
        'mixed-connected',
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
        result('other-loop:i1:c1:rtc-absence-stats'),
        result('other'),
        { commandId: 'rtc-absence-stats', value: { kind: 'stats', topic: 'rallar.bb.stats' } },
        ...selected
    ];
    const response = new Response(rows.map((row) => JSON.stringify(row)).join('\n'));
    expect(await readFleetEvents(response, 'trial')).toEqual(selected);
});

it('selects only the exact distributed start summary and drops nested payloads while preserving conflicts', async () => {
    const commandId = 'distributed-dist-trial-start-cloudflare-03-rtc-absence-wait-recipe';
    const root = (id: string) => ({
        agentId: 'cloudflare-03',
        commandId: id,
        value: {
            kind: 'result',
            topic: 'rallar.bb.command.result',
            commandId: id,
            eventId: 'event-32',
            atEpochMs: 3,
            history: { runtimeId: 'runtime-1', generation: 0, ordinal: 29 },
            payload: {
                commandId: id,
                kind: 'recipe.run',
                ok: false,
                status: 'failed',
                startedAtEpochMs: 1,
                endedAtEpochMs: 2,
                durationMs: 1,
                value: { recipeId: 'rtc-absence-wait-recipe', childResultCount: 6, passed: 5, failed: 1 },
                error: { code: 'TIMEOUT', message: 'private-error', details: { nested: 'private-details' } }
            }
        }
    });
    const selected = root(commandId);
    const rows = [
        root(commandId.replace('trial', 'other')),
        root(commandId.replace('cloudflare-03', 'github-02')),
        root(commandId + '-child'),
        { value: { kind: 'report', payload: selected } },
        selected,
        { ...selected, commandId: 'other' }
    ];
    const retained = await readFleetEvents(new Response(rows.map((row) => JSON.stringify(row)).join('\n')), 'trial');
    expect(retained).toHaveLength(2);
    expect(JSON.stringify(retained)).not.toContain('private-');
    const evidence = { runId: 'trial', roster: { github: ['github-01', 'github-02'], cloudflare: ['cloudflare-03'] }, rows: [] };
    expect(computeFleetReceipts({ ...evidence, events: retained.slice(0, 1) }).commandOnly[2].recipe).toEqual({
        status: 'failed',
        childResultCount: 6,
        passed: 5,
        failed: 1
    });
    expect(computeFleetReceipts({ ...evidence, events: retained }).commandOnly[2].recipe).toEqual({ status: 'ambiguous' });
});
