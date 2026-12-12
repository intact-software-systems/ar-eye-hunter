import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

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
                targetPolicy: { expectedParticipantCount: 2 }
            });
            const commands = manifest.recipes[0].recipe.commands;
            expect(commands[1].request.path).toContain('/groups/' + runId + '/members/');
            expect(commands[2]).toMatchObject({ roomId: runId, readiness: { timeoutMs: 30000 } });
            expect(commands[3]).toMatchObject({ kind: 'rtc.send', send: { roomRef: { groupId: runId } } });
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
        expect(manifest.recipes[0].recipe.commands.map((command: { kind: string; }) => command.kind)).toContain('loop');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('scopes the qualification manifest to thirty agents and refuses implicit large dispatch', () => {
    const root = mkdtempSync(join(tmpdir(), 'qualification-'));
    const directory = 'scripts/hosted-rallar/mixed-rtc/';
    try {
        const prepare = spawnSync(process.execPath, [directory + 'prepare.ts', 'large', root, '15', '15'], { encoding: 'utf8' });
        expect(prepare.status, prepare.stderr).toBe(0);
        const manifest = JSON.parse(readFileSync(join(root, 'large', 'manifest.json'), 'utf8'));
        expect(manifest.targetPolicy.expectedParticipantCount).toBe(30);
        expect(manifest.group.groupId).toBe('large');
        const result = spawnSync(process.execPath, [directory + 'dispatch.ts', 'trial', '15', '15'], { env: { CLOUDFLARE_ACCOUNT_ID: 'test', PATH: root } });
        expect(result.status).toBe(2);
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('blocks a busy or malformed account before dispatch and rechecks after queueing', () => {
    const root = mkdtempSync(join(tmpdir(), 'capacity-'));
    try {
        writeFileSync(
            join(root, 'cf'),
            `#!/bin/sh
[ "$3" = session ] || exit 1
if [ -f "$PATH/dispatched" ]; then echo '[{"sessionId":"private"}]'; else echo "$INITIAL"; fi
`,
            { mode: 0o700 }
        );
        writeFileSync(
            join(root, 'gh'),
            `#!/bin/sh
case "$2" in
run) echo yes > "$PATH/dispatched"; echo 'https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/12' ;;
view) echo '{"status":"in_progress","attempt":1,"jobs":[{"steps":[{"name":"Run the hosted RTC pair","status":"in_progress"}]}]}' ;;
cancel) echo yes > "$PATH/cancelled" ;;
esac
`,
            { mode: 0o700 }
        );
        for (const initial of ['[{"sessionId":"private"}]', '{}', 'invalid', '[]']) {
            const result = spawnSync(process.execPath, ['scripts/hosted-rallar/mixed-rtc/dispatch.ts', 'trial', '--qualify-15'], {
                encoding: 'utf8',
                env: { CLOUDFLARE_ACCOUNT_ID: 'test', PATH: root, INITIAL: initial },
                timeout: 10000
            });
            expect(result.status).toBe(1);
            expect(result.stdout + result.stderr).not.toMatch(/private|Acquiring/);
            expect(result.stdout.includes('actions/runs/12')).toBe(initial === '[]');
        }
        expect(readFileSync(join(root, 'cancelled'), 'utf8').trim()).toBe('yes');
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});

it('deletes every acquired session after a complete or interrupted qualification', () => {
    const root = mkdtempSync(join(tmpdir(), 'session-cleanup-'));
    try {
        writeFileSync(
            join(root, 'cf'),
            `#!/bin/sh
case "$3:$4" in
session:list) echo '[]' ;;
browser:create) echo '{"sessionId":"session-'$$'"}' ;;
browser:delete) echo "$5" >> "$PATH/$STOP" ;;
execute:*) case "$*" in *cloudflare-20*) [ "$STOP" = full ] || exit 1 ;; esac ;;
*) exit 1 ;;
esac
`,
            { mode: 0o700 }
        );
        writeFileSync(
            join(root, 'gh'),
            `#!/bin/sh
case "$2" in
run) echo 'https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/12' ;;
view) echo '{"status":"in_progress","attempt":1,"jobs":[{"steps":[{"name":"Run the hosted RTC pair","status":"in_progress"}]}]}' ;;
esac
`,
            { mode: 0o700 }
        );
        for (const stop of ['full', 'partial']) {
            const result = spawnSync(process.execPath, ['scripts/hosted-rallar/mixed-rtc/dispatch.ts', 'trial', '--qualify-15'], {
                encoding: 'utf8',
                env: { CLOUDFLARE_ACCOUNT_ID: 'test', PATH: root, STOP: stop },
                timeout: 10000
            });
            expect(result.status, result.stdout).toBe(stop === 'full' ? 0 : 1);
            const released = readFileSync(join(root, stop), 'utf8').trim().split('\n');
            expect(new Set(released).size).toBe(stop === 'full' ? 15 : 5);
            expect(released.length).toBe(new Set(released).size);
        }
    }
    finally {
        rmSync(root, { recursive: true, force: true });
    }
});
