const PAGE_PATH = '/password/';

export interface PasswordLink {
    readonly username: string;
    readonly code: string;
    /** Null when the link does not say it. It only chooses the words after a refusal: the server decides. */
    readonly expiresAtEpochMs: number | null;
}

/** The address for a player who types the code by hand. */
export function toPasswordPageAddress(origin: string): string {
    return origin + PAGE_PATH;
}

/** The page's address with the username and the code behind the `#`, which never reaches a server. */
export function toPasswordLink(
    origin: string,
    { username, code, expiresAtEpochMs }: PasswordLink & { readonly expiresAtEpochMs: number; }
): string {
    const parts = new URLSearchParams({ username, code, until: String(expiresAtEpochMs) });
    return `${toPasswordPageAddress(origin)}#${parts}`;
}

/** Reads the link that opened the page and takes it out of the address, so that a screenshot does not pass it on. */
export function takePasswordLink(): PasswordLink | null {
    if (location.hash === '') {
        return null;
    }
    const parts = new URLSearchParams(location.hash.slice(1));
    history.replaceState(history.state, '', location.pathname + location.search);
    const username = parts.get('username');
    const code = parts.get('code');
    const until = Number(parts.get('until') || Number.NaN);
    return username && code
        ? { username, code, expiresAtEpochMs: Number.isSafeInteger(until) ? until : null }
        : null;
}
