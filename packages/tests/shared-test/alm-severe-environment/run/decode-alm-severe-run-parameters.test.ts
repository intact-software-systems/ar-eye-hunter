import { describe, expect, it } from 'vitest';

import { getAlmSevereEntryLimitOfBuild } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import {
    decodeAlmSevereRunParameters,
    type AlmSevereRunValues
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';

const VALUES: AlmSevereRunValues = {
    condition: 'mobile-like',
    carrier: 'rtc',
    seed: '1',
    outputDirectory: '/runs',
    recorderDirectory: '/recorder',
    settledMs: undefined,
    badMs: '',
    recoveryMs: undefined,
    apiMode: 'postgres',
    relayedApiPort: '18081',
    networkImpairment: undefined,
    apiBaseUrl: 'http://localhost:18080'
};
const ENTRY_LIMIT = { maxRoundTripMs: 496 };

function toIssues(values: Partial<AlmSevereRunValues>): readonly string[] {
    return decodeAlmSevereRunParameters({ ...VALUES, ...values }, ENTRY_LIMIT).left ?? [];
}

describe('the parameters of a severe-environment run', () => {
    it('take the profile\'s own phase lengths, the bad one from the condition, where none is stated', () => {
        const decoded = decodeAlmSevereRunParameters(VALUES, ENTRY_LIMIT).right;
        expect(decoded).toMatchObject({
            carrier: 'rtc',
            seed: 1,
            phaseLengths: { settledMs: 30_000, badMs: 150_000, recoveryMs: 60_000 },
            hasTrialPhases: false
        });
    });

    it('say that phases are a trial\'s when one is shortened', () => {
        const decoded = decodeAlmSevereRunParameters({ ...VALUES, badMs: '10000' }, ENTRY_LIMIT).right;
        expect(decoded).toMatchObject({ phaseLengths: { badMs: 10_000 }, hasTrialPhases: true });
    });

    it('refuse the poor condition on this build, whose pages cannot connect within it', () => {
        const refused = decodeAlmSevereRunParameters({ ...VALUES, condition: 'poor' }, getAlmSevereEntryLimitOfBuild());
        expect(refused.left).toHaveLength(1);
        expect(refused.left?.[0]).toContain('800 ms');
        expect(refused.left?.[0]).toContain('496 ms');
    });

    it('accept the narrow condition, whose messages are larger than the others\'', () => {
        const { condition } = decodeAlmSevereRunParameters(
            { ...VALUES, condition: 'narrow' },
            getAlmSevereEntryLimitOfBuild()
        ).right ?? {};
        expect(condition?.payloadBytes.value).toBe(3900);
    });

    it('name every refused value at once', () => {
        const issues = toIssues({
            condition: 'worse',
            carrier: 'udp',
            seed: '-1',
            outputDirectory: 'runs',
            recorderDirectory: undefined,
            settledMs: '1500',
            recoveryMs: '0',
            apiMode: 'memory',
            relayedApiPort: undefined
        });
        const names = [
            'SEVERE_CONDITION=worse',
            'SEVERE_CARRIER=udp',
            'SEVERE_SEED=-1',
            'SEVERE_OUTPUT_DIR=runs',
            'STORAGE_DIR=',
            'SEVERE_SETTLED_MS=1500',
            'SEVERE_RECOVERY_MS=0',
            'RELAYED_API_PORT is required',
            'API_MODE=memory is not accepted; accepted values: postgres, since'
        ];
        expect(issues).toHaveLength(names.length);
        names.forEach((name) => expect(issues.join('\n')).toContain(name));
    });

    it('refuse an impairment of the lane\'s own beside the condition\'s', () => {
        expect(toIssues({ networkImpairment: '{}' })).toEqual([expect.stringContaining('NETWORK_IMPAIRMENT')]);
    });
});
