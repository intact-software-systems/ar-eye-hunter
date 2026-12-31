import { publicOrigins } from '../../../../../scripts/public-apps/public-root.ts';
import { checkersCourt } from '../../../../rallar-table/server/checkers-court.ts';
import { checkersEventPolicy } from '../../../../rallar-table/server/checkers-event-policy.ts';
import { installTemporaryGame } from '../serve-temporary-game.ts';
import type { HostedGame } from './hosted-game.ts';

const table = publicOrigins(checkersCourt.binding.applicationId);
const night = publicOrigins('rallar-game-night');

export default {
    binding: checkersCourt.binding,
    origins: [...table, ...night],
    // A launch starts and ends on the public address only, so Game Night on its workers.dev address is refused one.
    event: checkersEventPolicy(table[0], night[0]),
    install: (api) => installTemporaryGame(api, checkersCourt)
} satisfies HostedGame;
