import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import HarborTilesWorker from './computer.worker.ts?worker&inline';
import { HarborTilesBoard } from './harbor-tiles-board.tsx';
import { harborTiles } from './harbor-tiles.ts';

function createWorker() {
    return new HarborTilesWorker();
}

export function HarborTilesGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={harborTiles}
            Board={HarborTilesBoard}
            createWorker={createWorker}
            Help={HarborTilesHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={harborTiles} Board={HarborTilesBoard} />;
}

export function HarborTilesHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Build from your corner dock. Each shape is yours to use once. Join either ringed end to one of your own
                rings or your dock, edge to edge. Other sides may touch. Never overlap or leave the chart.
            </p>
            <p>
                Pick a shape, then rotate or flip it. Tap a dashed square to preview from the marked start, or focus it
                and press Enter. Check both ends and choose Place. Try Pier at B1 for six points.
            </p>
            <p>
                Each new square scores one, plus the printed bonuses on lighthouses. Red goes first. In two-player games
                Blue starts with six points to balance the race for the centre.
            </p>
            <p>
                Blocked players pass automatically. When nobody can build, the highest score wins. Equal leaders draw.
            </p>
        </details>
    );
}
