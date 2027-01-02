import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import template from '../../../apps/rallar-black-box/manifests/hetzner/16-rtc-absence-wait-2-agent.json' with {
    type: 'json'
};
import {
    computeEnduranceFleet,
    computeMixedFleet
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { computeDistributedRunTerminalTimeoutSeconds } from '../../../packages/shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import {
    toEffectiveHetznerRunManifestScope,
    validateHetznerRunManifestScope
} from '../actions/hetzner-run-manifest-scope.mjs';

const [runId, root, github = '1', cloudflare = '1', mode] = process.argv.slice(2);
const endurance = mode === '--endurance' || mode === '--endurance-active';
const fleet = endurance ? computeEnduranceFleet(github, cloudflare) : computeMixedFleet(github, cloudflare);
if (
    !root || !fleet || !(endurance ? process.argv.length === 7 : [4, 6].includes(process.argv.length)) ||
    validateMixedRtcRunId(runId).length
) {
    console.error(
        'Usage: prepare.ts <run-id> <existing-output-parent> [github cloudflare [--endurance|--endurance-active]]'
    );
    process.exit(2);
}

const group = { ...template.group, groupId: runId };
const scoped = toEffectiveHetznerRunManifestScope(template, template.group, group);
const manifest = { ...scoped, controlRunId: runId, distributedRunId: 'dist-' + runId, rtcCaptureMode: 'native' };
const commands = manifest.recipes[0].recipe.commands;
const ensureMemberIndex = commands.findIndex((command: { commandId: string; }) =>
    command.commandId === 'rtc-absence-ensure-member'
);
if (commands[0]?.commandId !== 'rtc-absence-ensure-group' || ensureMemberIndex !== 1) {
    throw new Error('Expected the group and the membership requests first.');
}
commands[0].request.body.displayName = runId;
// The connect's own join admits to the open room.
commands.splice(ensureMemberIndex, 1);

const sendIndex = commands.findIndex((command: { kind: string; }) => command.kind === 'rtc.send');
const control = commands[sendIndex];
if (commands[sendIndex - 1]?.kind !== 'rtc.connect' || control?.commandId !== 'rtc-absence-send-control') {
    throw new Error('Expected the RTC positive control immediately after connect.');
}
const connect = commands[sendIndex - 1];
if (mode === '--endurance') {
    delete connect.readiness;
}
else {
    // Active endurance and qualification share the same finite initial readiness request.
    connect.readiness.timeoutMs = 60000;
}
if (endurance) {
    // The independent observer owns convergence and repeated sends beyond the bootstrap outcome.
    commands.splice(sendIndex);
}
else {
    connect.rallar.roomJoinAttempts = 4;
    connect.rallar.rejoin = 'after-suspension';
    manifest.description +=
        ' An agent waits up to 60 s for its first ready peer and 90 s for the other agents. Each request of a room join' +
        ' that the server answers 503 is asked again with the same request id, 4 times in all at most, and a page hidden or' +
        ' offline comes back by itself; the receipts of a fleet state every 503, the longest join and every return.';
    // Account for connection stagger before starting any sender's layout deadline.
    commands.splice(sendIndex, 0, {
        kind: 'barrier',
        commandId: 'mixed-connected',
        barrierId: 'mixed-connected',
        timeoutMs: 90000
    });
    control.send.waitForReadyPeersMs = 15000;
    control.send.layoutBarrierId = 'mixed-layout';
    control.timeoutMs += control.send.waitForReadyPeersMs;
}

if (fleet.total > 2) {
    manifest.targetPolicy.expectedParticipantCount = fleet.total;
    manifest.barrier.timeoutMs = 60000;
    manifest.displayName = 'Mixed RTC ' + fleet.total + ' agents';
}
if (endurance) {
    manifest.displayName = 'RTC endurance bootstrap ' + fleet.total + ' agents';
}
manifest.metadata.recommendedTerminalTimeoutSeconds = computeDistributedRunTerminalTimeoutSeconds({
    recipes: [manifest.recipes[0].recipe],
    ackTimeoutMs: manifest.ackTimeoutMs,
    barrier: manifest.barrier
});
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
