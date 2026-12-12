import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import template from '../../../apps/rallar-black-box/manifests/hetzner/16-rtc-absence-wait-2-agent.json' with {
    type: 'json'
};
import {
    mixedRtcRoster,
    validateMixedRtcRunId
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import {
    toEffectiveHetznerRunManifestScope,
    validateHetznerRunManifestScope
} from '../actions/hetzner-run-manifest-scope.mjs';

const [runId, root] = process.argv.slice(2);
if (!root || process.argv.length !== 4 || validateMixedRtcRunId(runId).length) {
    console.error('Usage: prepare.ts <run-id> <existing-output-parent>');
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

if (validateHetznerRunManifestScope(manifest, group).length || manifest.targetPolicy.expectedParticipantCount !== 2) {
    console.error('Unexpected RTC template scope or participant count');
    process.exit(1);
}

const directory = join(root, runId);
try {
    mkdirSync(directory);
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    writeFileSync(join(directory, 'roster.json'), JSON.stringify(mixedRtcRoster) + '\n', { flag: 'wx' });
}
catch {
    console.error('Cannot create run files. Use a fresh run ID and a writable parent directory.');
    process.exitCode = 1;
}
