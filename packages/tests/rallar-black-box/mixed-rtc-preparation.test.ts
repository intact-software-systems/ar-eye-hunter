import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
