import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { findMutationBoundaryViolationsFromRoots } from '../boundary/mutation-boundary-analysis.ts';
import { MUTATION_ROUTE_INVENTORY, validateMutationRouteInventory } from '../routing/mutation-routing-inventory.ts';

// Retain permanently as cross-domain semantic route-provenance evidence.
const CAPABILITY_FIXTURES = 'packages/tests/repo/mutation-route-ownership/fixtures/mutation-boundary-capability-receivers';

it('follows mutable capability provenance through production receiver shapes', () => {
    for (
        const name of [
            'parameter.ts',
            'bracket.ts',
            'constructor.ts',
            'declared-property.ts',
            'destructured.ts'
        ]
    ) {
        const root = `${CAPABILITY_FIXTURES}/${name}`;
        expect(findMutationBoundaryViolationsFromRoots([root]), root).toEqual([
            expect.objectContaining({
                filePath: root,
                directMutatorCalls: ['ClientStateRepository.insertPrincipal']
            })
        ]);
    }
    expect(findMutationBoundaryViolationsFromRoots([`${CAPABILITY_FIXTURES}/read-only.ts`])).toEqual(
        []
    );
});

it('rejects a dead correct type after an HTTP handler is given the wrong handoff type', () => {
    const item = requireEntry(AppInboxType.CLIENT_PRINCIPAL_UPSERT, 'HTTP');
    const source = readFileSync(item.sourcePath, 'utf8');
    const mutated = source
        .replace(
            'type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,',
            'type: AppInboxType.CLIENT_INSTANCE_UPSERT,'
        )
        .replace(
            'const request = withActor(requestBody, authSession);',
            `const request = withActor(requestBody, authSession);
        const deadCorrectType = (): void => {
          void AppInboxType.CLIENT_PRINCIPAL_UPSERT;
          void deps.writeClientAppInbox;
        };
        void deadCorrectType;`
        );

    expect(validateWithOverride(item.sourcePath, mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining('registered handler is not connected')])
    );
});

it('rejects a rerouted websocket callback even when dead markers remain', () => {
    const item = requireEntry(AppInboxType.RTC_RTT_SUBMIT, 'WS_INBOX');
    const source = readFileSync(item.sourcePath, 'utf8');
    const mutated = source.replace('await options.enqueueMutation({', 'await Promise.resolve({') +
        `
function deadWsHandoff(enqueueMutation: (...args: never[]) => unknown): void {
  void enqueueMutation;
  void AppInboxType.RTC_RTT_SUBMIT;
}
`;
    expect(mutated).not.toBe(source);

    expect(validateWithOverride(item.sourcePath, mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining('registered handler is not connected')])
    );
});

it('rejects a lifecycle type dispatched to the wrong owner with a dead correct call', () => {
    const item = requireEntry(AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT, 'WS_LIFECYCLE');
    const source = readFileSync(item.dispatchSourcePath, 'utf8');
    const live = 'await this.handler.writeQueuedAuthorisedWsDisconnect(input, context)';
    const mutated = source.replace(live, 'await this.handler.writeQueuedAuthorisedWsConnect(input, context)') +
        `
class DeadLifecycleOwner {
  write(): void { void this.handler.writeQueuedAuthorisedWsDisconnect; }
  private readonly handler = { writeQueuedAuthorisedWsDisconnect(): void {} };
}
`;
    expect(source).toContain(live);

    expect(validateWithOverride(item.dispatchSourcePath, mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining('owner dispatch is not connected')])
    );
});

it('rejects a cross-file admin handoff with the wrong type and dead correct evidence', () => {
    const item = MUTATION_ROUTE_INVENTORY.find((entry) => entry.entrypoint.includes('/topology/recompute'));
    if (!item) {
        throw new Error('Admin topology route is absent');
    }
    const source = readFileSync(item.enqueueSourcePath, 'utf8');
    const mutated = source.replace(
        'writeAuthenticatedHttpEntryUntilCompletionResult(',
        'writeAuthenticatedEntryUntilCompletionResult('
    ) +
        '\nfunction deadAdminType(): void { ' +
        'void AppInboxType.TOPOLOGY_RECONFIGURE; ' +
        'void writeAuthenticatedHttpEntryUntilCompletionResult; }\n';
    expect(mutated).not.toBe(source);

    expect(validateWithOverride(item.enqueueSourcePath, mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining('registered handler is not connected')])
    );
});

it('rejects a cross-file auth handoff with the wrong discriminator', () => {
    const item = requireEntry(AppInboxType.AUTH_USER_REGISTER, 'HTTP');
    const source = readFileSync(item.typeOwnerSourcePath, 'utf8');
    const discriminator = "kind: 'register-user',";
    expect(source).toContain(discriminator);
    const wrongType = source.replace(discriminator, "kind: 'issue-session',") +
        "\nfunction deadAuthType(): void { void 'register-user'; }\n";

    expect(validateWithOverride(item.typeOwnerSourcePath, wrongType)).toEqual(
        expect.arrayContaining([expect.stringContaining('registered handler is not connected')])
    );
});

it('rejects a cross-file auth handoff rerouted away from its owner', () => {
    const item = requireEntry(AppInboxType.AUTH_USER_REGISTER, 'HTTP');
    const source = readFileSync(item.dispatchSourcePath, 'utf8');
    const dispatch = 'await this.authInboxHandler.writeQueuedAuthMutation(command, context)';
    expect(source).toContain(dispatch);
    const wrongOwner = source.replace(dispatch, 'await Promise.resolve(command)') +
        '\nclass DeadAuthOwner { write(): void { void this.authInboxHandler.writeQueuedAuthMutation; } private readonly authInboxHandler = { writeQueuedAuthMutation(): void {} }; }\n';

    expect(validateWithOverride(item.dispatchSourcePath, wrongOwner)).toEqual(
        expect.arrayContaining([expect.stringContaining('owner dispatch is not connected')])
    );
});

it('rejects a websocket connect handoff moved to an unreachable helper', () => {
    const item = requireEntry(AppInboxType.CLIENT_AUTHORISED_WS_CONNECT, 'HTTP');
    const source = readFileSync(item.sourcePath, 'utf8');
    const live = 'return await input.appClientInboxService.writeAuthorisedWsClientConnect(connect.enqueue);';
    const mutated = source.replace(live, 'return undefined;') +
        `
async function deadWsConnectHandoff(input: RegisterWsRoutesInput, connect: AuthorisedWsConnect): Promise<void> {
  await input.appClientInboxService.writeAuthorisedWsClientConnect(connect.enqueue);
}
`;
    expect(source).toContain(live);

    expect(validateWithOverride(item.sourcePath, mutated)).toEqual(
        expect.arrayContaining([expect.stringContaining('registered handler is not connected')])
    );
});

function requireEntry(type: AppInboxType, transport: string) {
    const item = MUTATION_ROUTE_INVENTORY.find(
        (entry) => entry.type === type && entry.transport === transport
    );
    if (!item) {
        throw new Error(`${transport}:${type} route is absent`);
    }
    return item;
}

function validateWithOverride(filePath: string, source: string): readonly string[] {
    return validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
        sourceOverrides: new Map([[filePath, source]])
    });
}
