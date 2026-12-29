import { publicRoot } from '../../../../../scripts/public-apps/public-root.ts';
import { checkersCourt } from '../../../../rallar-table/server/checkers-court.ts';
import { checkersEventPolicy } from '../../../../rallar-table/server/checkers-event-policy.ts';
import type { HostedGame } from '../hosted-game.ts';
import { installTemporaryGame } from '../serve-temporary-game.ts';

const table = new URL(publicRoot(checkersCourt.binding.applicationId)).origin;
const night = new URL(publicRoot('rallar-game-night')).origin;

export default {
    binding: checkersCourt.binding,
    origins: [table, night],
    event: checkersEventPolicy(table, night),
    install: (api) => installTemporaryGame(api, checkersCourt)
} satisfies HostedGame;
