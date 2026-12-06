import type { RallarGameSendResult } from './rallar-game-send-result.ts';

/** Every send a stopped match refuses answers with this one result. */
export const RALLAR_GAME_STOPPED_SEND_RESULT: RallarGameSendResult = {
    status: 'stopped',
    reason: 'Rallar Game match is stopped.'
};

/** Every director-bound or director-only send answers with this one result while no director is fresh. */
export const RALLAR_GAME_NO_DIRECTOR_SEND_RESULT: RallarGameSendResult = {
    status: 'no-director',
    reason: 'No fresh director is available.'
};
