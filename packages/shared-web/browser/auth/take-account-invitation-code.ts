const PARAMETER = 'account-code=';

let taken = '';

/**
 * The invitation code that the page's address brought as `#account-code=…`, or an empty string. A fragment never
 * reaches a server. The first call moves the code out of the address, so that a copied address or a screenshot does
 * not pass it on; the page keeps it until it is closed.
 */
export function takeAccountInvitationCode(): string {
    const parts = location.hash.slice(1).split('&');
    const index = parts.findIndex((part) => part.startsWith(PARAMETER));
    if (index !== -1) {
        // The server accepts only characters that a fragment carries unchanged.
        taken = parts[index].slice(PARAMETER.length);
        const rest = parts.toSpliced(index, 1).join('&');
        history.replaceState(history.state, '', location.pathname + location.search + (rest && `#${rest}`));
    }
    return taken;
}
