import type { RoomMatchWords } from '@shared-react/temporary-game/room-match-notices.tsx';

export const courtWords: RoomMatchWords = {
    away: 'Your opponent is away. The game waits for them, and your own move still counts.',
    endings: {
        reporting: 'Saving the result…',
        'report-missing': 'Waiting for your opponent’s page to confirm the result.',
        agreed: 'Both players confirmed the result.',
        disputed: 'You and your opponent have different results, so this game gives no points.'
    }
};
