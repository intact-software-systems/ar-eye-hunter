import { expect, it } from 'vitest';

import { isPassedCommandFrame } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/start-passed-command-watch.ts';

const ENVELOPE = { kind: 'event', protocolVersion: 1, runId: 'run', agentId: 'agent', atEpochMs: 1 };
const PASSED = {
    topic: 'rallar.bb.command.result',
    commandId: 'cell-sender-armed',
    payload: { kind: 'barrier', ok: true }
};

it.each([
    ['the event that the command passed', { ...ENVELOPE, payload: PASSED }, true],
    ['the event that it failed', { ...ENVELOPE, payload: { ...PASSED, payload: { ok: false } } }, false],
    ['the event that it started', { ...ENVELOPE, payload: { ...PASSED, topic: 'rallar.bb.command.started' } }, false],
    ['the event of a command whose id holds this one\'s', {
        ...ENVELOPE,
        payload: { ...PASSED, commandId: 'cell-sender-armed-2' }
    }, false],
    ['a heartbeat', { kind: 'heartbeat', protocolVersion: 1, runId: 'cell-sender-armed', agentId: 'agent' }, false]
])('tells %s from the others', (_, frame, isPassed) => {
    expect(isPassedCommandFrame(JSON.stringify(frame), 'cell-sender-armed')).toBe(isPassed);
});

it('parses no frame that does not name the command, such as one that is no JSON', () => {
    expect(isPassedCommandFrame('ping', 'cell-sender-armed')).toBe(false);
});
