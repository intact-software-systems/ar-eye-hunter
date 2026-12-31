import { afterEach, expect, it, vi } from 'vitest';

import { takePasswordLink, toPasswordLink } from '../../../../apps/rallar-black-box/src/password-page/password-link.ts';

const ISSUED = { username: 'Kåre & Co #1', code: 'ABCD-EFGH-JKMN-PQRS', expiresAtEpochMs: 3_600_000 };

afterEach(() => vi.unstubAllGlobals());

function openAddress(address: string) {
    const url = new URL(address);
    const shown: string[] = [];
    vi.stubGlobal('location', { hash: url.hash, pathname: url.pathname, search: url.search });
    vi.stubGlobal('history', { state: null, replaceState: (_state: null, _title: string, next: string) => shown.push(next) });
    return shown;
}

it('carries the username and the code behind the # alone, and takes them out of the address at once', () => {
    const link = toPasswordLink('https://console.example', ISSUED);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://console.example/password/');
    expect(url.search).toBe('');
    const shown = openAddress(link);

    expect(takePasswordLink()).toEqual(ISSUED);
    expect(shown).toEqual(['/password/']);
});

it('is no link without a username and a code, and an unreadable part does not stay in the address', () => {
    for (const hash of ['', '#', '#username=Player', '#code=ABCD']) {
        const shown = openAddress(`https://console.example/password/${hash}`);
        expect(takePasswordLink()).toBeNull();
        expect(shown).toHaveLength(hash.length > 1 ? 1 : 0);
    }
});

it('takes a link whose time is missing or unreadable', () => {
    openAddress('https://console.example/password/#username=Player&code=ABCD&until=soon');
    expect(takePasswordLink()).toEqual({ username: 'Player', code: 'ABCD', expiresAtEpochMs: null });
});
