/**
 * Runs in a player's page. `expected` is `taken:` or `offered:` and the seat's button. A page that waits for its host
 * offers no seat either, so it shows nothing about who sits there.
 */
export function readSeatShownAt(expected: string): number | false {
    if (document.body.innerText.includes('Waiting for host…')) {
        return false;
    }
    const [offered, seat] = expected.split(':');
    const isOffered = [...document.querySelectorAll('button')]
        .some((candidate) => candidate.textContent?.includes(seat) && candidate.checkVisibility());
    return isOffered === (offered === 'offered') && Date.now();
}
