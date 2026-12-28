import { evaluateRallarCrdtFeaturePolicy } from '@shared/crdt/mod.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { validDecodeApiV1ConfigurationInput } from './api-v1-configuration-test-fixture.ts';

test('a final deny-all policy leaves only the declared application, workspace, scope and type enabled', () => {
    const document = {
        applicationId: 'drawing',
        workspaceId: 'default',
        documentType: 'sketch',
        documentId: 'first',
        scope: 'principal',
        principalId: 'owner'
    } as const;
    const grant = {
        applicationId: 'drawing',
        workspaceId: 'default',
        documentType: 'sketch',
        scope: 'principal',
        rollout: 'production'
    };
    const deny = { documentType: '*', rollout: 'disabled' };
    for (const rules of [[grant, deny], [deny, grant]]) {
        const { environmentSource } = readApiV1ConfigurationEnvironment({
            RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify(rules)
        });
        const configuration = decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), environmentSource });
        const policies = configuration.crdt.documentTypePolicies;
        for (const operation of ['ws-send', 'durable-append', 'durable-catch-up'] as const) {
            assert.equal(evaluateRallarCrdtFeaturePolicy({ document, operation, policies }).allowed, rules[0] === grant);
            for (
                const other of [
                    { ...document, applicationId: 'elsewhere' },
                    { ...document, workspaceId: 'elsewhere' },
                    { ...document, documentType: 'other' },
                    { ...document, scope: 'app' as const }
                ]
            ) {
                assert.equal(evaluateRallarCrdtFeaturePolicy({ document: other, operation, policies }).allowed, false);
            }
        }
    }
});
