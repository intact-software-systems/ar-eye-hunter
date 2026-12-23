import type { ArenaMatchStartRefusal } from '../game/arena-runtime/state/use-arena-match-start-state.ts';

export function toMatchStartRefusalLabel(refusal: ArenaMatchStartRefusal): string {
    switch (refusal.reason) {
        case 'session-refused':
            return refusal.message;
        case 'interrupted':
            return 'The match did not start: this page lost its connection or no longer directs the arena.';
        case 'page-slept':
            return 'The match did not start: this page was asleep. Start it again.';
        case 'server-unconfirmed':
            return 'The match did not start: the server did not confirm it. Start it again.';
        case 'match-active':
            return 'The match did not start: this arena already has one.';
        case 'invalid-duration':
            return 'The match did not start: choose 1, 3 or 5 minutes.';
    }
}
