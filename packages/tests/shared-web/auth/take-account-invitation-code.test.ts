import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let page: URL;

beforeEach(() => {
    vi.resetModules();
    const visit: { state: object; } = { state: { visit: 1 } };
    vi.stubGlobal('history', {
        get state() {
            return visit.state;
        },
        replaceState(state: object, _title: string, url: string) {
            visit.state = state;
            page = new URL(url, page);
            vi.stubGlobal('location', page);
        }
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

async function openPage(address: string) {
    page = new URL(address);
    vi.stubGlobal('location', page);
    const { takeAccountInvitationCode } = await import('@shared-web/browser/auth/take-account-invitation-code.ts');
    return takeAccountInvitationCode;
}

it.each([
    ['https://game.test/town/?mode=quick#account-code=summer-party-2027', 'https://game.test/town/?mode=quick'],
    ['https://game.test/#rallar-room?room=a%20b&account-code=summer-party-2027', 'https://game.test/#rallar-room?room=a%20b'],
    ['https://game.test/#account-code=summer-party-2027&studio', 'https://game.test/#studio']
])('moves the code out of %s and keeps it for the page', async (address, left) => {
    const take = await openPage(address);
    expect(take()).toBe('summer-party-2027');
    expect(page.href).toBe(left);
    expect(history.state).toEqual({ visit: 1 });
    expect(take()).toBe('summer-party-2027');
});

it('leaves an address without a code as it is', async () => {
    const take = await openPage('https://game.test/?account-code=in-the-query#room=a&invite=b');
    const opened = page;
    expect(take()).toBe('');
    expect(page).toBe(opened);
});
