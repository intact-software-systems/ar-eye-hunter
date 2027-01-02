import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { decodeDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

function expectCoordinatedControl(commands: RallarBlackBoxTestRecipe['commands'], groupId: string): void {
    expect(commands[0]).toMatchObject({ kind: 'http.request', commandId: 'rtc-absence-ensure-group' });
    expect(commands[1]).toMatchObject({
        kind: 'rtc.connect',
        roomId: groupId,
        rallar: { roomJoinAttempts: 4, rejoin: 'after-suspension' },
        readiness: { minReadyPeers: 1, timeoutMs: 60000 }
    });
    expect(commands[2]).toEqual({
        kind: 'barrier',
        commandId: 'mixed-connected',
        barrierId: 'mixed-connected',
        timeoutMs: 90000
    });
    expect(commands[3]).toMatchObject({
        kind: 'rtc.send',
        commandId: 'rtc-absence-send-control',
        timeoutMs: 18000,
        send: { waitForReadyPeersMs: 15000, layoutBarrierId: 'mixed-layout', roomRef: { groupId } }
    });
}

it('prepares separate rooms with one browser per provider and refuses unsafe or reused runs', () => {
    const root = mkdtempSync(join(tmpdir(), 'mixed-rtc-'));
    const prepare = (runId: string) =>
        spawnSync(process.execPath, [
            '--import',
            'tsx',
            'scripts/hosted-rallar/mixed-rtc/prepare.ts',
            runId,
            root
        ], { encoding: 'utf8' });

    try {
        for (const runId of ['mixed-1', 'mixed-2']) {
            const result = prepare(runId);
            expect(result.status, result.stderr).toBe(0);
            const roster = JSON.parse(readFileSync(join(root, runId, 'roster.json'), 'utf8'));
            expect(roster).toEqual({ github: ['github-01'], cloudflare: ['cloudflare-02'] });
            const text = readFileSync(join(root, runId, 'manifest.json'), 'utf8');
            expect(text).not.toContain('hetzner-headless-room');
            const manifest = JSON.parse(text);
            expect(manifest).toMatchObject({
                controlRunId: runId,
                distributedRunId: 'dist-' + runId,
                group: { groupId: runId },
                rtcCaptureMode: 'native',
                metadata: { recommendedTerminalTimeoutSeconds: 399 },
                targetPolicy: { expectedParticipantCount: 2 }
            });
            const commands = manifest.recipes[0].recipe.commands;
            expectCoordinatedControl(commands, runId);
            expect(commands[4].match.equals).toEqual(commands[3].send.data.topic);
        }
        for (const invalid of ['mixed-1', '../escape', 'a'.repeat(65)]) {
            expect(prepare(invalid).status).not.toBe(0);
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('materializes the complete fleet in one isolated room and rejects unbounded counts', () => {
    const root = mkdtempSync(join(tmpdir(), 'fleet-'));
    const prepare = (count: string) =>
        spawnSync(process.execPath, ['scripts/hosted-rallar/mixed-rtc/prepare.ts', 'trial', root, count, '5'], { encoding: 'utf8' });
    try {
        expect(prepare('6').status).toBe(2);
        expect(prepare('5').status).toBe(0);
        const manifest = JSON.parse(readFileSync(join(root, 'trial', 'manifest.json'), 'utf8'));
        expect(manifest.targetPolicy.expectedParticipantCount).toBe(10);
        expect(manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(444);
        const commands = manifest.recipes[0].recipe.commands;
        expectCoordinatedControl(commands, 'trial');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it.each([
    ['15', '15'],
    ['25', '25'],
    ['50', '25'],
    ['50', '50']
])('scopes the %s + %s manifest and refuses implicit large dispatch', (github, cloudflare) => {
    const root = mkdtempSync(join(tmpdir(), 'qualification-'));
    const directory = 'scripts/hosted-rallar/mixed-rtc/';
    try {
        const prepare = spawnSync(process.execPath, [directory + 'prepare.ts', 'large', root, github, cloudflare], { encoding: 'utf8' });
        expect(prepare.status, prepare.stderr).toBe(0);
        const manifest = JSON.parse(readFileSync(join(root, 'large', 'manifest.json'), 'utf8'));
        expect(decodeDistributedRunManifest(manifest).left).toBeUndefined();
        expect(manifest.targetPolicy.expectedParticipantCount).toBe(Number(github) + Number(cloudflare));
        expect(manifest.metadata.recommendedTerminalTimeoutSeconds).toBe(444);
        expect(manifest.group.groupId).toBe('large');
        expectCoordinatedControl(manifest.recipes[0].recipe.commands, 'large');
        const result = spawnSync(
            process.execPath,
            ['--import', join(import.meta.dirname, 'mixed-rtc-control-server-double.ts'), directory + 'dispatch.ts', 'trial', github, cloudflare],
            { env: { CLOUDFLARE_ACCOUNT_ID: 'test', RALLAR_CONTROL_READ_TOKEN: 'operator', PATH: root } }
        );
        expect(result.status).toBe(2);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it.each(['--endurance', '--endurance-active'])('prepares %s with only the requested connection bootstrap', (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'endurance-'));
    try {
        const result = spawnSync(process.execPath, [
            'scripts/hosted-rallar/mixed-rtc/prepare.ts',
            'endurance',
            root,
            '20',
            '20',
            mode
        ], { encoding: 'utf8' });
        expect(result.status, result.stderr).toBe(0);
        const manifest = decodeDistributedRunManifest(
            JSON.parse(readFileSync(join(root, 'endurance', 'manifest.json'), 'utf8'))
        ).right;
        expect(manifest?.targetPolicy.expectedParticipantCount).toBe(40);
        const commands = manifest?.recipes[0].recipe?.commands;
        expect(commands?.map((command) => command.kind)).toEqual(['http.request', 'rtc.connect']);
        expect(commands?.[1]).toMatchObject({ roomId: 'endurance', timeoutMs: 135000, rallar: { timeoutMs: 65000 } });
        // It observes what one join and one connection become, so nothing may join or connect again behind it.
        expect(commands?.[1]).not.toHaveProperty('rallar.roomJoinAttempts');
        expect(commands?.[1]).not.toHaveProperty('rallar.rejoin');
        if (mode === '--endurance-active') {
            expect(commands?.[1]).toMatchObject({
                readiness: { minReadyPeers: 1, timeoutMs: 60000, intervalMs: 100 }
            });
        }
        else {
            expect(commands?.[1]).not.toHaveProperty('readiness');
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});
