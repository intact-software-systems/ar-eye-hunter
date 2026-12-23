import type { ArenaMatchStartRefusal } from '../game/arena-runtime/state/use-arena-match-start-state.ts';

/** `canStartAgain`: the start buttons are on, so an interrupted start can be tried again. */
export function toMatchStartRefusalLabel(refusal: ArenaMatchStartRefusal, canStartAgain: boolean): string {
    switch (refusal.reason) {
        case 'session-refused':
            return refusal.message;
        case 'interrupted':
            return `The match did not start: this page lost its connection or its place as the arena's director.${
                canStartAgain ? ' Start it again.' : ''
            }`;
        case 'not-in-time':
            return 'The match did not start in time. Start it again.';
        case 'server-refused':
            return 'The match did not start: the server refused it.';
        case 'server-unconfirmed':
            return 'The match did not start: the server did not confirm it. Start it again.';
        case 'match-active':
            return 'The match did not start: this arena already has one.';
        case 'invalid-duration':
            return 'The match did not start: choose 1, 3 or 5 minutes.';
    }
}
