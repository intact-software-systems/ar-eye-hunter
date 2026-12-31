import { lazy } from 'react';

import { publicDescription as checkers } from '../public-description.ts';
import { festivalFacesMetadata } from './festival-faces/festival-faces-metadata.ts';
import {
    backgammonGame,
    chessGame,
    fourInARowGame,
    hexGame,
    hnefataflGame,
    mancalaGame,
    morrisGame,
    reversiGame,
    shogiGame,
    xiangqiGame
} from './games.ts';
import { harborTilesMetadata } from './harbor-tiles/harbor-tiles-metadata.ts';
import { lanternCaseMetadata } from './lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from './mist-patrol/mist-patrol-metadata.ts';
import { nightMarketMetadata } from './night-market/night-market-metadata.ts';
import {
    battleshipGame,
    blackHoleGame,
    chineseCheckersGame,
    dominoesGame,
    go13Game,
    go19Game,
    goGame,
    goGames,
    ludoGame,
    stigespillGames,
    sugorokuGame
} from './party/games.ts';
import { ridgeLinesMetadata } from './ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from './signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from './waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from './word-ferries/word-ferries-metadata.ts';

export const catalogue = [
    {
        ...checkers,
        category: 'Strategy',
        duration: '15–30 min',
        help: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersHelp })),
        load: lazy(async () => ({ default: (await import('./checkers/checkers-game.tsx')).CheckersGame })),
        friend: lazy(async () => ({ default: (await import('./checkers/friend-match.tsx')).FriendMatch }))
    },
    {
        ...morrisGame,
        name: 'Nine Men’s Morris',
        image: '/morris.webp',
        category: 'Strategy',
        duration: '15–30 min',
        objective: 'Line up three stones to capture one of your rival’s.',
        help: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisHelp })),
        load: lazy(async () => ({ default: (await import('./morris/morris-game.tsx')).MorrisGame })),
        friend: lazy(async () => ({ default: (await import('./morris/friend-match.tsx')).FriendMatch }))
    },
    {
        ...reversiGame,
        name: 'Reversi',
        image: '/reversi.webp',
        category: 'Strategy',
        duration: '10–20 min',
        objective: 'Trap discs between yours to flip them to your colour.',
        help: lazy(async () => ({ default: (await import('./reversi/reversi-game.tsx')).ReversiHelp })),
        load: lazy(async () => ({ default: (await import('./reversi/reversi-game.tsx')).ReversiGame })),
        friend: lazy(async () => ({ default: (await import('./reversi/friend-match.tsx')).FriendMatch }))
    },
    {
        ...fourInARowGame,
        name: 'Four in a Row',
        image: '/four-in-a-row.webp',
        category: 'Strategy',
        duration: '5–10 min',
        objective: 'Drop your discs and connect four before your rival.',
        help: lazy(async () => ({ default: (await import('./four-in-a-row/four-in-a-row-game.tsx')).FourInARowHelp })),
        load: lazy(async () => ({ default: (await import('./four-in-a-row/four-in-a-row-game.tsx')).FourInARowGame })),
        friend: lazy(async () => ({ default: (await import('./four-in-a-row/friend-match.tsx')).FriendMatch }))
    },
    {
        ...chessGame,
        name: 'Chess',
        image: '/chess.webp',
        category: 'Strategy',
        duration: '20–45 min',
        objective: 'Outmanoeuvre your opponent and checkmate their king.',
        help: lazy(async () => ({ default: (await import('./chess/chess-game.tsx')).ChessHelp })),
        load: lazy(async () => ({ default: (await import('./chess/chess-game.tsx')).ChessGame })),
        friend: lazy(async () => ({ default: (await import('./chess/friend-match.tsx')).FriendMatch }))
    },
    {
        ...hnefataflGame,
        name: 'Hnefatafl',
        image: '/hnefatafl.webp',
        category: 'Strategy',
        duration: '20–45 min',
        objective: 'Lead the king to safety or close the siege.',
        help: lazy(async () => ({ default: (await import('./hnefatafl/hnefatafl-game.tsx')).HnefataflHelp })),
        load: lazy(async () => ({ default: (await import('./hnefatafl/hnefatafl-game.tsx')).HnefataflGame })),
        friend: lazy(async () => ({ default: (await import('./hnefatafl/friend-match.tsx')).FriendMatch }))
    },
    {
        ...backgammonGame,
        name: 'Backgammon',
        image: '/backgammon.webp',
        category: 'Strategy',
        duration: '15–30 min',
        objective: 'Roll the dice, hit exposed checkers and race home.',
        help: lazy(async () => ({ default: (await import('./backgammon/backgammon-game.tsx')).BackgammonHelp })),
        load: lazy(async () => ({ default: (await import('./backgammon/backgammon-game.tsx')).BackgammonGame })),
        friend: lazy(async () => ({ default: (await import('./backgammon/friend-match.tsx')).FriendMatch }))
    },
    {
        ...mancalaGame,
        name: 'Mancala',
        image: '/mancala.webp',
        category: 'Strategy',
        duration: '10–20 min',
        objective: 'Sow seeds and fill your store.',
        help: lazy(async () => ({ default: (await import('./mancala/mancala-game.tsx')).MancalaHelp })),
        load: lazy(async () => ({ default: (await import('./mancala/mancala-game.tsx')).MancalaGame })),
        friend: lazy(async () => ({ default: (await import('./mancala/friend-match.tsx')).FriendMatch }))
    },
    {
        ...ludoGame,
        name: 'Ludo',
        image: '/ludo.webp',
        category: 'Strategy',
        duration: '20–40 min',
        objective: 'Race four pawns home and send rivals back.',
        help: lazy(async () => ({ default: (await import('./ludo/ludo-game.tsx')).LudoHelp })),
        load: lazy(async () => ({ default: (await import('./ludo/ludo-game.tsx')).LudoGame })),
        friend: lazy(async () => ({ default: (await import('./ludo/friend-match.tsx')).FriendMatch }))
    },
    {
        ...chineseCheckersGame,
        name: 'Chinese Checkers',
        image: '/chinese-checkers.webp',
        category: 'Strategy',
        duration: '20–40 min',
        objective: 'Hop across the star to fill the opposite camp.',
        help: lazy(async () => ({
            default: (await import('./chinese-checkers/chinese-checkers-game.tsx')).ChineseCheckersHelp
        })),
        load: lazy(async () => ({
            default: (await import('./chinese-checkers/chinese-checkers-game.tsx')).ChineseCheckersGame
        })),
        friend: lazy(async () => ({ default: (await import('./chinese-checkers/friend-match.tsx')).FriendMatch }))
    },
    {
        ...battleshipGame,
        name: 'Battleship',
        image: '/battleship.webp',
        category: 'Strategy',
        duration: '15–30 min',
        objective: 'Place your fleet in secret and hunt your rival’s ships.',
        help: lazy(async () => ({ default: (await import('./battleship/battleship-game.tsx')).BattleshipHelp })),
        load: lazy(async () => ({ default: (await import('./battleship/battleship-game.tsx')).BattleshipGame })),
        friend: lazy(async () => ({ default: (await import('./battleship/friend-match.tsx')).FriendMatch }))
    },
    {
        ...dominoesGame,
        name: 'Dominoes',
        image: '/dominoes.webp',
        category: 'Strategy',
        duration: '10–20 min',
        objective: 'Match the ends and empty your hand.',
        help: lazy(async () => ({ default: (await import('./dominoes/dominoes-game.tsx')).DominoesHelp })),
        load: lazy(async () => ({ default: (await import('./dominoes/dominoes-game.tsx')).DominoesGame })),
        friend: lazy(async () => ({ default: (await import('./dominoes/friend-match.tsx')).FriendMatch }))
    },
    goEntry(goGame),
    {
        ...hexGame,
        name: 'Hex',
        image: '/hex.webp',
        category: 'Strategy',
        duration: '11×11 board',
        objective: 'Connect your two edges with a chain of stones.',
        help: lazy(async () => ({ default: (await import('./hex/hex-game.tsx')).HexHelp })),
        load: lazy(async () => ({ default: (await import('./hex/hex-game.tsx')).HexGame })),
        friend: lazy(async () => ({ default: (await import('./hex/friend-match.tsx')).FriendMatch }))
    },
    {
        ...shogiGame,
        name: 'Shogi',
        image: '/shogi.webp',
        category: 'Strategy',
        duration: '9×9 board',
        objective: 'Capture, promote and drop pieces to trap the king.',
        help: lazy(async () => ({ default: (await import('./shogi/shogi-game.tsx')).ShogiHelp })),
        load: lazy(async () => ({ default: (await import('./shogi/shogi-game.tsx')).ShogiGame })),
        friend: lazy(async () => ({ default: (await import('./shogi/friend-match.tsx')).FriendMatch }))
    },
    goEntry(go13Game),
    {
        ...xiangqiGame,
        name: 'Xiangqi',
        image: '/xiangqi.webp',
        category: 'Strategy',
        duration: '9×10 board',
        objective: 'Cross the river and trap the opposing general.',
        help: lazy(async () => ({ default: (await import('./xiangqi/xiangqi-game.tsx')).XiangqiHelp })),
        load: lazy(async () => ({ default: (await import('./xiangqi/xiangqi-game.tsx')).XiangqiGame })),
        friend: lazy(async () => ({ default: (await import('./xiangqi/friend-match.tsx')).FriendMatch }))
    },
    goEntry(go19Game),
    {
        ...mistPatrolMetadata,
        image: '/mist-patrol.svg',
        category: 'Strategy',
        duration: '5–15 min',
        objective: 'Scout hidden patrols and hold both beacons for a full round.',
        help: lazy(async () => ({ default: (await import('./mist-patrol/mist-patrol-game.tsx')).MistPatrolHelp })),
        load: lazy(async () => ({ default: (await import('./mist-patrol/mist-patrol-game.tsx')).MistPatrolGame })),
        friend: lazy(async () => ({ default: (await import('./mist-patrol/mist-patrol-game.tsx')).FriendMatch }))
    },
    {
        ...festivalFacesMetadata,
        image: '/festival-faces.svg',
        category: 'Memory',
        duration: '5–10 min',
        objective: 'Study the mask and rebuild it from memory.',
        help: lazy(async () => ({
            default: (await import('./festival-faces/festival-faces-game.tsx')).FestivalFacesHelp
        })),
        load: lazy(async () => ({
            default: (await import('./festival-faces/festival-faces-game.tsx')).FestivalFacesGame
        })),
        friend: lazy(async () => ({ default: (await import('./festival-faces/festival-faces-game.tsx')).FriendMatch }))
    },
    {
        ...ridgeLinesMetadata,
        image: '/ridge-lines.svg',
        category: 'Strategy',
        duration: '10–15 min',
        objective: 'Keep your camps connected to the three ridges.',
        help: lazy(async () => ({ default: (await import('./ridge-lines/ridge-lines-game.tsx')).RidgeLinesHelp })),
        load: lazy(async () => ({ default: (await import('./ridge-lines/ridge-lines-game.tsx')).RidgeLinesGame })),
        friend: lazy(async () => ({ default: (await import('./ridge-lines/ridge-lines-game.tsx')).FriendMatch }))
    },
    {
        ...nightMarketMetadata,
        image: '/night-market.svg',
        category: 'Economy',
        duration: '10–15 min',
        objective: 'Invest in stalls and sell your stock before the market closes.',
        help: lazy(async () => ({ default: (await import('./night-market/night-market-game.tsx')).NightMarketHelp })),
        load: lazy(async () => ({ default: (await import('./night-market/night-market-game.tsx')).NightMarketGame })),
        friend: lazy(async () => ({ default: (await import('./night-market/night-market-game.tsx')).FriendMatch }))
    },
    {
        ...waypointsMetadata,
        image: '/waypoints.svg',
        category: 'Journey',
        duration: '10–15 min',
        objective: 'Learn skills, build together and reach your secret goal.',
        help: lazy(async () => ({ default: (await import('./waypoints/waypoints-game.tsx')).WaypointsHelp })),
        load: lazy(async () => ({ default: (await import('./waypoints/waypoints-game.tsx')).WaypointsGame })),
        friend: lazy(async () => ({ default: (await import('./waypoints/waypoints-game.tsx')).FriendMatch }))
    },
    {
        ...lanternCaseMetadata,
        image: '/lantern-case.svg',
        category: 'Deduction',
        duration: '10–15 min',
        objective: 'Inspect private leads and solve the mystery in the fewest clues.',
        help: lazy(async () => ({ default: (await import('./lantern-case/lantern-case-game.tsx')).LanternCaseHelp })),
        load: lazy(async () => ({ default: (await import('./lantern-case/lantern-case-game.tsx')).LanternCaseGame })),
        friend: lazy(async () => ({ default: (await import('./lantern-case/lantern-case-game.tsx')).FriendMatch }))
    },
    {
        ...wordFerriesMetadata,
        image: '/word-ferries.svg',
        category: 'Words',
        duration: '10–15 min',
        objective: 'Deliver words from your cargo and visit six ports.',
        help: lazy(async () => ({ default: (await import('./word-ferries/word-ferries-game.tsx')).WordFerriesHelp })),
        load: lazy(async () => ({ default: (await import('./word-ferries/word-ferries-game.tsx')).WordFerriesGame })),
        friend: lazy(async () => ({ default: (await import('./word-ferries/word-ferries-game.tsx')).FriendMatch }))
    },
    {
        ...signalRunsMetadata,
        image: '/signal-runs.svg',
        category: 'Strategy',
        duration: '10–15 min',
        objective: 'Link numbered signals and race to claim the public routes.',
        help: lazy(async () => ({ default: (await import('./signal-runs/signal-runs-game.tsx')).SignalRunsHelp })),
        load: lazy(async () => ({ default: (await import('./signal-runs/signal-runs-game.tsx')).SignalRunsGame })),
        friend: lazy(async () => ({ default: (await import('./signal-runs/signal-runs-game.tsx')).FriendMatch }))
    },
    {
        ...harborTilesMetadata,
        image: '/harbor-tiles.svg',
        category: 'Strategy',
        duration: '5–10 min',
        objective: 'Join ports from your dock and claim the brightest lighthouses.',
        help: lazy(async () => ({ default: (await import('./harbor-tiles/harbor-tiles-game.tsx')).HarborTilesHelp })),
        load: lazy(async () => ({ default: (await import('./harbor-tiles/harbor-tiles-game.tsx')).HarborTilesGame })),
        friend: lazy(async () => ({ default: (await import('./harbor-tiles/harbor-tiles-game.tsx')).FriendMatch }))
    },
    ...stigespillGames.map(stigespillEntry),
    {
        ...sugorokuGame,
        image: '/sugoroku.svg',
        category: 'Race',
        duration: '5–10 min',
        objective: 'Follow the river or cross the ridge to reach the summit.',
        help: lazy(async () => ({ default: (await import('./sugoroku/sugoroku-game.tsx')).SugorokuHelp })),
        load: lazy(async () => ({ default: (await import('./sugoroku/sugoroku-game.tsx')).SugorokuGame })),
        friend: lazy(async () => ({ default: (await import('./sugoroku/sugoroku-game.tsx')).FriendMatch }))
    },
    {
        ...blackHoleGame,
        name: 'Black Hole',
        image: '/black-hole.svg',
        category: 'Strategy',
        duration: '5–10 min',
        objective: 'Leave the lower sum around the last empty cell.',
        help: lazy(async () => ({ default: (await import('./black-hole/black-hole-game.tsx')).BlackHoleHelp })),
        load: lazy(async () => ({ default: (await import('./black-hole/black-hole-game.tsx')).BlackHoleGame })),
        friend: lazy(async () => ({ default: (await import('./black-hole/black-hole-game.tsx')).FriendMatch }))
    }
];

function goEntry(game: typeof goGames[number]) {
    return {
        ...game,
        name: game.size + '×' + game.size + ' Go',
        image: '/go.webp',
        category: 'Strategy',
        duration: game.size === 9 ? '10–25 min' : game.size + '×' + game.size + ' board',
        objective: game.size === 9
            ? 'Surround territory and capture stones on a small board.'
            : 'Connect groups and surround territory on a larger board.',
        help: lazy(async () => ({ default: (await import('./go/go-game.tsx')).GoHelp })),
        load: lazy(async () => ({ default: (await import('./go/go-game.tsx')).setupFor(game.id) })),
        friend: lazy(async () => ({ default: (await import('./go/friend-match.tsx')).FriendMatch }))
    };
}

export function playerCounts(game: typeof catalogue[number]): readonly number[] {
    return 'counts' in game ? game.counts : [2];
}

function stigespillEntry(game: typeof stigespillGames[number]) {
    const classic = game.pawns === 1;
    return {
        ...game,
        image: '/stigespill.svg',
        category: 'Race',
        duration: classic ? '5–10 min' : '10–20 min',
        objective: classic
            ? 'Climb to 100 with equal odds at every level.'
            : 'Choose which pawn to move and get both to 100.',
        help: lazy(async () => ({ default: (await import('./stigespill/stigespill-game.tsx')).StigespillHelp })),
        load: lazy(async () => ({ default: (await import('./stigespill/stigespill-game.tsx')).setupFor(game.id) })),
        friend: lazy(async () => ({ default: (await import('./stigespill/stigespill-game.tsx')).FriendMatch }))
    };
}
