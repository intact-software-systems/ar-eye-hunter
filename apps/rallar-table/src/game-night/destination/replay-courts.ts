import type { ComponentType } from 'react';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { goGames } from '../../../public-description.ts';
import type { ReplayedGame } from '../../../replayed-games.ts';
import type { PartyGame } from '../../party/party-game.ts';
import type { TurnState } from '../../table-match.ts';
import { createReplayCourt, type ReplayCourt, type ReplayCourtGame } from './create-replay-court.tsx';

/** Loads the rules, board and help of one game, and of no other, when a player opens its court. */
export const replayCourts: Readonly<Record<ReplayedGame, () => Promise<ReplayCourt>>> = {
    checkers: async () => {
        const [{ checkers, colours }, { isPath }, { CheckersBoard }, { CheckersHelp }] = await Promise.all([
            import('../../checkers/checkers.ts'),
            import('../../checkers/is-position.ts'),
            import('../../checkers/checkers-board.tsx'),
            import('../../checkers/checkers-game.tsx')
        ]);
        return createReplayCourt({
            rules: checkers,
            isAction: isPath,
            turnKey: 'path',
            colours,
            Board: CheckersBoard,
            Help: CheckersHelp
        });
    },
    chess: async () => {
        const [{ chess, colours }, { isAction }, { ChessBoard }, { ChessHelp }] = await Promise.all([
            import('../../chess/chess.ts'),
            import('../../chess/is-position.ts'),
            import('../../chess/chess-board.tsx'),
            import('../../chess/chess-game.tsx')
        ]);
        return createReplayCourt({
            rules: chess,
            isAction,
            turnKey: 'turn',
            colours,
            Board: ChessBoard,
            Help: ChessHelp
        });
    },
    'four-in-a-row': async () => {
        const [{ fourInARow, colours }, { isAction }, { FourInARowBoard }, { FourInARowHelp }] = await Promise.all([
            import('../../four-in-a-row/four-in-a-row.ts'),
            import('../../four-in-a-row/is-position.ts'),
            import('../../four-in-a-row/four-in-a-row-board.tsx'),
            import('../../four-in-a-row/four-in-a-row-game.tsx')
        ]);
        return createReplayCourt({
            rules: fourInARow,
            isAction,
            turnKey: 'turn',
            colours,
            Board: FourInARowBoard,
            Help: FourInARowHelp
        });
    },
    hex: async () => {
        const [{ hex, colours }, { isAction }, { HexBoard }, { HexHelp }] = await Promise.all([
            import('../../hex/hex.ts'),
            import('../../hex/is-position.ts'),
            import('../../hex/hex-board.tsx'),
            import('../../hex/hex-game.tsx')
        ]);
        return createReplayCourt({
            rules: hex,
            isAction,
            turnKey: 'turn',
            colours,
            Board: HexBoard,
            Help: HexHelp
        });
    },
    hnefatafl: async () => {
        const [{ hnefatafl, colours }, { isAction }, { HnefataflBoard }, { HnefataflHelp }] = await Promise.all([
            import('../../hnefatafl/hnefatafl.ts'),
            import('../../hnefatafl/is-position.ts'),
            import('../../hnefatafl/hnefatafl-board.tsx'),
            import('../../hnefatafl/hnefatafl-game.tsx')
        ]);
        return createReplayCourt({
            rules: hnefatafl,
            isAction,
            turnKey: 'turn',
            colours,
            Board: HnefataflBoard,
            Help: HnefataflHelp
        });
    },
    mancala: async () => {
        const [{ mancala, colours }, { isAction }, { MancalaBoard }, { MancalaHelp }] = await Promise.all([
            import('../../mancala/mancala.ts'),
            import('../../mancala/is-position.ts'),
            import('../../mancala/mancala-board.tsx'),
            import('../../mancala/mancala-game.tsx')
        ]);
        return createReplayCourt({
            rules: mancala,
            isAction,
            turnKey: 'turn',
            colours,
            Board: MancalaBoard,
            Help: MancalaHelp
        });
    },
    'nine-mens-morris': async () => {
        const [{ morris, colours }, { isAction }, { MorrisBoard }, { MorrisHelp }] = await Promise.all([
            import('../../morris/morris.ts'),
            import('../../morris/is-position.ts'),
            import('../../morris/morris-board.tsx'),
            import('../../morris/morris-game.tsx')
        ]);
        return createReplayCourt({
            rules: morris,
            isAction,
            turnKey: 'turn',
            colours,
            Board: MorrisBoard,
            Help: MorrisHelp
        });
    },
    reversi: async () => {
        const [{ reversi, colours }, { isAction }, { ReversiBoard }, { ReversiHelp }] = await Promise.all([
            import('../../reversi/reversi.ts'),
            import('../../reversi/is-position.ts'),
            import('../../reversi/reversi-board.tsx'),
            import('../../reversi/reversi-game.tsx')
        ]);
        return createReplayCourt({
            rules: reversi,
            isAction,
            turnKey: 'turn',
            colours,
            Board: ReversiBoard,
            Help: ReversiHelp
        });
    },
    shogi: async () => {
        const [{ shogi, colours }, { isAction }, { ShogiBoard }, { ShogiHelp }] = await Promise.all([
            import('../../shogi/shogi.ts'),
            import('../../shogi/is-position.ts'),
            import('../../shogi/shogi-board.tsx'),
            import('../../shogi/shogi-game.tsx')
        ]);
        return createReplayCourt({
            rules: shogi,
            isAction,
            turnKey: 'turn',
            colours,
            Board: ShogiBoard,
            Help: ShogiHelp
        });
    },
    xiangqi: async () => {
        const [{ xiangqi, colours }, { isAction }, { XiangqiBoard }, { XiangqiHelp }] = await Promise.all([
            import('../../xiangqi/xiangqi.ts'),
            import('../../xiangqi/is-position.ts'),
            import('../../xiangqi/xiangqi-board.tsx'),
            import('../../xiangqi/xiangqi-game.tsx')
        ]);
        return createReplayCourt({
            rules: xiangqi,
            isAction,
            turnKey: 'turn',
            colours,
            Board: XiangqiBoard,
            Help: XiangqiHelp
        });
    },
    'black-hole': async () => {
        const [{ blackHole }, { BlackHoleBoard }, { BlackHoleHelp }] = await Promise.all([
            import('../../black-hole/black-hole.ts'),
            import('../../black-hole/black-hole-board.tsx'),
            import('../../black-hole/black-hole-game.tsx')
        ]);
        return toPartyCourt(blackHole, BlackHoleBoard, BlackHoleHelp);
    },
    'chinese-checkers': async () => {
        const [{ chineseCheckers }, { ChineseCheckersBoard }, { ChineseCheckersHelp }] = await Promise.all([
            import('../../chinese-checkers/chinese-checkers.ts'),
            import('../../chinese-checkers/chinese-checkers-board.tsx'),
            import('../../chinese-checkers/chinese-checkers-game.tsx')
        ]);
        return toPartyCourt(chineseCheckers, ChineseCheckersBoard, ChineseCheckersHelp);
    },
    'harbor-tiles': async () => {
        const [{ harborTiles }, { HarborTilesBoard }, { HarborTilesHelp }] = await Promise.all([
            import('../../harbor-tiles/harbor-tiles.ts'),
            import('../../harbor-tiles/harbor-tiles-board.tsx'),
            import('../../harbor-tiles/harbor-tiles-game.tsx')
        ]);
        return toPartyCourt(harborTiles, HarborTilesBoard, HarborTilesHelp);
    },
    'night-market': async () => {
        const [{ nightMarket }, { NightMarketBoard }, { NightMarketHelp }] = await Promise.all([
            import('../../night-market/night-market.ts'),
            import('../../night-market/night-market-board.tsx'),
            import('../../night-market/night-market-game.tsx')
        ]);
        return toPartyCourt(nightMarket, NightMarketBoard, NightMarketHelp);
    },
    'ridge-lines': async () => {
        const [{ ridgeLines }, { RidgeLinesBoard }, { RidgeLinesHelp }] = await Promise.all([
            import('../../ridge-lines/ridge-lines.ts'),
            import('../../ridge-lines/ridge-lines-board.tsx'),
            import('../../ridge-lines/ridge-lines-game.tsx')
        ]);
        return toPartyCourt(ridgeLines, RidgeLinesBoard, RidgeLinesHelp);
    },
    go: () => readGoCourt('go'),
    'go-13': () => readGoCourt('go-13'),
    'go-19': () => readGoCourt('go-19')
};

async function readGoCourt(size: typeof goGames[number]['id']): Promise<ReplayCourt> {
    const [{ definitionFor }, { GoBoard }, { GoHelp }] = await Promise.all([
        import('../../go/go.ts'),
        import('../../go/go-board.tsx'),
        import('../../go/go-game.tsx')
    ]);
    return toPartyCourt(definitionFor(size), GoBoard, GoHelp);
}

function toPartyCourt<P extends TurnState<number>, A extends ApiJsonValue>(
    definition: PartyGame<P, A, P>,
    Board: ReplayCourtGame<P, A>['Board'],
    Help: ComponentType
): ReplayCourt {
    return createReplayCourt({
        rules: definition.rules(2),
        isAction: definition.isAction,
        turnKey: 'turn',
        colours: definition.colours(2),
        Board,
        Help
    });
}
