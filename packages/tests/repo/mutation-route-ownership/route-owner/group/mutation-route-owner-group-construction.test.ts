import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { MUTATION_ROUTE_INVENTORY, validateMutationRouteInventory } from '../../routing/mutation-routing-inventory.ts';

interface QuickJoinRouteMutationCase {
    readonly name: string;
    readonly filePath: string;
    readonly before: string;
    readonly after: string;
}

const ROOT_ROUTES = 'apps/api-v1/src/group-state/register-group-state-routes.ts';
const PRESENCE_ROUTES = 'apps/api-v1/src/group-state/register-group-presence-routes.ts';
const QUICK_JOIN_ROUTE = 'apps/api-v1/src/group-state/register-group-quick-join-route.ts';
const ROOT_PRESENCE_CALL = '  registerGroupPresenceRoutes(app, dependencies, authorization);';
const PRIVATE_PRESENCE_CALL = '  registerConnectGroupPresenceRoute(app, dependencies, authorization);';

describe('group HTTP mutation route construction', () => {
    it('rejects guest invitation preview registered by the temporary room creation family', () => {
        const filePath = 'apps/api-v1/src/group-state/guests/register-temporary-room-routes.ts';
        const scope = '/api/state/apps/:applicationId/workspaces/:workspaceId';
        const misplacedPreview = `
            export function registerTemporaryRoomRoutes(app, dependencies) {
                app.post("${scope}/temporary-rooms/requests/:requestId", () => new Response(null));
                app.post("${scope}/guest-events/requests/:requestId", () => new Response(null));
                app.post("${scope}/groups/:groupId/guests/preview", () => new Response(null));
            }
        `;
        const issues = validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
            sourceOverrides: new Map([[filePath, misplacedPreview]])
        });
        expect(issues).toContainEqual(expect.stringContaining('registration is absent from ' + filePath));
    });

    it('traces the scheduled guest route to its guest AppInbox and rejects a disconnected handoff', () => {
        const entry = MUTATION_ROUTE_INVENTORY.find((candidate) => candidate.entrypoint.endsWith('/session/guest/requests/:requestId'));
        expect(entry?.type).toBe('GROUP_GUEST_ADMIT');
        if (!entry) {
            throw new Error('Missing guest booking mutation route.');
        }
        const source = readFileSync(entry.sourcePath, 'utf8');
        const disconnected = source.replace('dependencies.writeGuestBooking(', 'dependencies.unrelatedOperation(');
        expect(disconnected).not.toBe(source);
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, { sourceOverrides: new Map([[entry.sourcePath, disconnected]]) }))
            .toEqual(expect.arrayContaining([expect.stringContaining(entry.entrypoint)]));
    });

    it('traces the single Quick Join route to its dedicated AppInbox owner', () => {
        expect(MUTATION_ROUTE_INVENTORY.find((entry) => entry.type === 'GROUP_QUICK_JOIN')).toMatchObject({
            sourcePath: QUICK_JOIN_ROUTE,
            enqueueMarker: 'writeQuickJoin',
            owner: 'GroupStateInboxService.writeQueuedQuickJoin'
        });
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY)).toEqual([]);
    });

    it.each([
        {
            name: 'missing root registration',
            filePath: ROOT_ROUTES,
            before: 'registerGroupQuickJoinRoute(app, dependencies);',
            after: ''
        },
        {
            name: 'wrong root arguments',
            filePath: ROOT_ROUTES,
            before: 'registerGroupQuickJoinRoute(app, dependencies);',
            after: 'registerGroupQuickJoinRoute(dependencies, app);'
        },
        { name: 'wrong HTTP method', filePath: QUICK_JOIN_ROUTE, before: 'app.post(', after: 'app.get(' },
        {
            name: 'disconnected handler',
            filePath: QUICK_JOIN_ROUTE,
            before: 'dependencies.writeQuickJoin(',
            after: 'dependencies.unrelatedOperation('
        }
    ])('rejects Quick Join with $name', ({ filePath, before, after }: QuickJoinRouteMutationCase) => {
        const source = readFileSync(filePath, 'utf8');
        const changed = source.replace(before, after);
        expect(changed).not.toBe(source);
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
            sourceOverrides: new Map([[filePath, changed]])
        })).toEqual(expect.arrayContaining([expect.stringContaining('GROUP_QUICK_JOIN')]));
    });

    it('follows an imported family binding renamed locally at the root', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const renamed = source.replace('import { registerGroupPresenceRoutes }', 'import { registerGroupPresenceRoutes as mountPresence }')
            .replace('registerGroupPresenceRoutes(app, dependencies, authorization)', 'mountPresence(app, dependencies, authorization)');
        expect(renamed).not.toBe(source);
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, { sourceOverrides: new Map([[ROOT_ROUTES, renamed]]) })).toEqual([]);
    });

    it('follows renamed private owners and independently renamed owner parameters', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const start = source.indexOf('function registerConnectGroupPresenceRoute');
        const renamed = (source.slice(0, start) + source.slice(start).replace(/\bapp\b/g, 'routeApp'))
            .replace(/\bregisterConnectGroupPresenceRoute\b/g, 'mountPresenceConnect');
        expect(renamed).not.toBe(source);
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, { sourceOverrides: new Map([[PRESENCE_ROUTES, renamed]]) })).toEqual([]);
    });

    it.each([ROOT_ROUTES, PRESENCE_ROUTES])('accepts equivalent local bindings in %s', (filePath) => {
        const source = readFileSync(filePath, 'utf8');
        const start = source.indexOf('export function');
        const renamed = source.slice(0, start) + source.slice(start)
            .replace(/\bapp\b/g, 'router')
            .replace(/\bdependencies\b/g, 'ports')
            .replace(/\bauthorization\b/g, 'access');
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
            sourceOverrides: new Map([[filePath, renamed]])
        })).toEqual([]);
    });

    it.each([ROOT_ROUTES, PRESENCE_ROUTES])('accepts reordered independent registrations and inert statements in %s', (filePath) => {
        const source = readFileSync(filePath, 'utf8');
        const calls = source.match(/^    register\w+\(.*\);$/gm) ?? [];
        let next = calls.length;
        const reordered = source.replace(/^    register\w+\(.*\);$/gm, () => calls[--next]!);
        const changed = reordered.replace('): void {', '): void {\n    const label = "group routes";');
        expect(validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
            sourceOverrides: new Map([[filePath, changed]])
        })).toEqual([]);
    });

    it('rejects a canonical family name rebound to a different imported family', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source
            .replace(
                'import { registerGroupMembershipRoutes } from \'./register-group-membership-routes.ts\';\n',
                ''
            )
            .replace(
                'import { registerGroupPresenceRoutes } from \'./register-group-presence-routes.ts\';',
                `import {
  registerGroupPresenceRoutes,
  registerGroupPresenceRoutes as registerGroupMembershipRoutes,
} from './register-group-presence-routes.ts';`
            );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects an uninventoryed live private owner and route in a family', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const mutated = source.replace(
            PRIVATE_PRESENCE_CALL,
            `${PRIVATE_PRESENCE_CALL}\n  registerUnexpectedGroupRoute(app);`
        ).concat(`
function registerUnexpectedGroupRoute(app: Hono): void {
  app.get('/api/state/unexpected-group-route', async () => new Response(null));
}
`);
        expectInvalid(PRESENCE_ROUTES, source, mutated);
    });

    it('rejects a family removed from the exported root', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            '  registerGroupMembershipRoutes(app, dependencies, authorization);\n',
            ''
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects a conditional family call in the exported root', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            ROOT_PRESENCE_CALL,
            `  if (false) registerGroupPresenceRoutes(app, dependencies, authorization);`
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects a duplicate family call in the exported root', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            ROOT_PRESENCE_CALL,
            `${ROOT_PRESENCE_CALL}\n${ROOT_PRESENCE_CALL}`
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects a family call after an exported-root return', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(ROOT_PRESENCE_CALL, `  return;\n${ROOT_PRESENCE_CALL}`);
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects wrong root-to-family arguments', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            ROOT_PRESENCE_CALL,
            '  registerGroupPresenceRoutes(undefined, dependencies, authorization);'
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects reordered root-to-family arguments', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            ROOT_PRESENCE_CALL,
            '  registerGroupPresenceRoutes(dependencies, app, authorization);'
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects an extra root-to-family argument', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            ROOT_PRESENCE_CALL,
            '  registerGroupPresenceRoutes(app, dependencies, authorization, app);'
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects a family call before authorization exists', () => {
        const source = readFileSync(ROOT_ROUTES, 'utf8');
        const mutated = source.replace(
            '  const authorization = createGroupStateRouteAuthorization(dependencies);',
            `${ROOT_PRESENCE_CALL.trim()}\n  const authorization = createGroupStateRouteAuthorization(dependencies);`
        );
        expectInvalid(ROOT_ROUTES, source, mutated);
    });

    it('rejects a different app passed from a family to its private owner', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const mutated = source.replace(
            PRIVATE_PRESENCE_CALL,
            '  registerConnectGroupPresenceRoute(undefined, dependencies, authorization);'
        );
        expectInvalid(PRESENCE_ROUTES, source, mutated);
    });

    it('rejects reordered family-to-private-owner arguments', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const mutated = source.replace(
            PRIVATE_PRESENCE_CALL,
            '  registerConnectGroupPresenceRoute(dependencies, app, authorization);'
        );
        expectInvalid(PRESENCE_ROUTES, source, mutated);
    });

    it('rejects a missing family-to-private-owner argument', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const mutated = source.replace(
            PRIVATE_PRESENCE_CALL,
            '  registerConnectGroupPresenceRoute(app, dependencies);'
        );
        expectInvalid(PRESENCE_ROUTES, source, mutated);
    });

    it('rejects an extra family-to-private-owner argument', () => {
        const source = readFileSync(PRESENCE_ROUTES, 'utf8');
        const mutated = source.replace(
            PRIVATE_PRESENCE_CALL,
            '  registerConnectGroupPresenceRoute(app, dependencies, authorization, app);'
        );
        expectInvalid(PRESENCE_ROUTES, source, mutated);
    });
});

function expectInvalid(filePath: string, source: string, mutated: string): void {
    expect(mutated).not.toBe(source);
    expect(
        validateMutationRouteInventory(MUTATION_ROUTE_INVENTORY, {
            sourceOverrides: new Map([[filePath, mutated]])
        })
    ).toEqual(expect.arrayContaining([expect.stringContaining('registration is absent')]));
}
