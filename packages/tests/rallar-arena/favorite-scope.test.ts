import { expect, test } from 'vitest';

import { toFavoriteScope } from '../../../apps/rallar-arena/src/favorite-scope.ts';

test('favorites separate anonymous, source, workspace and principal without delimiter collisions', () => {
    expect(toFavoriteScope(undefined)).toBe('anonymous');
    const source = { baseUrl: '/cards', applicationId: 'cards', workspaceId: 'default', clientId: 'anonymous' };
    expect(toFavoriteScope(source)).toBe('["/cards","cards","default","anonymous"]');
    const scopes = [
        undefined,
        source,
        { ...source, baseUrl: '/party' },
        { ...source, applicationId: 'party' },
        { ...source, workspaceId: 'other' },
        { ...source, clientId: 'other' },
        { ...source, workspaceId: 'default:a' },
        { ...source, workspaceId: 'default%3Aa' },
        { ...source, clientId: 'a:anonymous' }
    ];
    expect(new Set(scopes.map(toFavoriteScope)).size).toBe(scopes.length);
});
