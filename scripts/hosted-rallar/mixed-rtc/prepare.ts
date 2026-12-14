import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import template from '../../../apps/rallar-black-box/manifests/hetzner/16-rtc-absence-wait-2-agent.json' with {
    type: 'json'
};
import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import {
    toEffectiveHetznerRunManifestScope,
    validateHetznerRunManifestScope
} from '../actions/hetzner-run-manifest-scope.mjs';

const [runId, root, github = '1', cloudflare = '1'] = process.argv.slice(2);
const fleet = computeMixedFleet(github, cloudflare);
if (!root || !fleet || ![4, 6].includes(process.argv.length) || validateMixedRtcRunId(runId).length) {
    console.error('Usage: prepare.ts <run-id> <existing-output-parent> [github cloudflare]');
    process.exit(2);
}

const group = { ...template.group, groupId: runId };
const scoped = toEffectiveHetznerRunManifestScope(template, template.group, group);
const manifest = { ...scoped, controlRunId: runId, distributedRunId: 'dist-' + runId, rtcCaptureMode: 'native' };
const commands = manifest.recipes[0].recipe.commands;
for (const command of commands) {
    if (command.kind === 'rtc.connect') {
        command.readiness.timeoutMs = 30000;
    }
    if (command.commandId === 'rtc-absence-ensure-group') {
        command.request.body.displayName = runId;
    }
}

if (fleet.total > 2) {
    const sendIndex = commands.findIndex((command: { kind: string; }) => command.kind === 'rtc.send');
    if (sendIndex < 1) {
        throw new Error('Missing send in RTC recipe');
    }
    const control = commands[sendIndex];
    control.send.waitForReadyPeersMs = 15000;
    control.timeoutMs += control.send.waitForReadyPeersMs;
    commands.splice(sendIndex, 0, {
        kind: 'loop',
        commandId: 'mixed-settle',
        count: 11,
        intervalMs: 1000,
        maxCommands: 11,
        commands: [{ kind: 'stats', commandId: 'mixed-settle-stats' }]
    });
    manifest.targetPolicy.expectedParticipantCount = fleet.total;
    manifest.barrier.timeoutMs = 60000;
    manifest.displayName = 'Mixed RTC ' + fleet.total + ' agents';
}
if (
    validateHetznerRunManifestScope(manifest, group).length ||
    manifest.targetPolicy.expectedParticipantCount !== fleet.total
) {
    console.error('Unexpected RTC template scope or participant count');
    process.exit(1);
}

const directory = join(root, runId);
try {
    mkdirSync(directory);
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    writeFileSync(join(directory, 'roster.json'), JSON.stringify(fleet.roster) + '\n', { flag: 'wx' });
    console.log(JSON.stringify(fleet.budget));
}
catch {
    console.error('Cannot create run files. Use a fresh run ID and a writable parent directory.');
    process.exitCode = 1;
}
