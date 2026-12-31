import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { NightMarketBoard } from './night-market-board.tsx';
import { nightMarket } from './night-market.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function NightMarketGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={nightMarket}
            Board={NightMarketBoard}
            createWorker={createWorker}
            Help={NightMarketHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={nightMarket} Board={NightMarketBoard} />;
}

export function NightMarketHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red opens the market. Each merchant starts with two crates. Take one action each day. The opening seat
                rotates after everyone acts. After six days, most coins wins. Tied leaders draw. Spare crates earn
                nothing.
            </p>
            <p>
                Sell one crate at any open stall to earn the listed price. Each stall accepts only one sale a day.
                Choose Restock instead to collect three free crates, even if every stall has closed.
            </p>
            <p>
                Spend a turn investing in a stall for a permanent bonus of three coins on your own sales there. Each
                merchant may invest once per stall, even after a sale. For example, if you invest in Tea on day one,
                selling there on day two earns four coins. Check the forecast before choosing.
            </p>
        </details>
    );
}
