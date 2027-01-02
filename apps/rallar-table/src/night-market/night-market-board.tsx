import { seatColours } from '../party/seat-colours.ts';
import { toSeatRows } from '../party/to-seat-rows.ts';
import type { BoardProps } from '../table-match.ts';
import {
    forecast,
    legalOrders,
    orders,
    salePrice,
    stalls,
    type Action,
    type Position
} from './night-market.ts';
import './night-market.css';

interface NightMarketProps extends BoardProps<Position, Action, number> {
    readonly watching?: boolean;
    readonly lastMove?: string;
}

const goods = [
    <g key="tea">
        <path d="M47 14h6a8 8 0 0 1 0 16h-7" stroke="#ffdb98" strokeWidth="4" fill="none" />
        <path d="M10 12h40q0 28-20 28T10 12" fill="#8ddad1" />
        <ellipse cx="30" cy="12" rx="20" ry="6" fill="#ffeac5" />
        <ellipse cx="30" cy="13" rx="16" ry="4" fill="#9e4c20" />
        <path d="M16 25q11 12 23-2" fill="none" stroke="#186266" strokeWidth="3" />
    </g>,
    <g key="silk">
        <path d="M4 11Q18 0 32 9T62 7L58 33Q46 44 30 35T2 37Z" fill="#dca3f7" />
        <path d="M7 17Q18 9 32 17T58 15M6 30Q18 21 30 28T56 28" fill="none" stroke="#782367" strokeWidth="3" />
        <path d="M21 15L26 23L20 29L14 21ZM43 20L48 28L42 34L36 26Z" fill="#ffefac" />
    </g>,
    <g key="spice">
        <path d="M7 24Q30 -13 56 24" fill="#ff9852" />
        <path d="M2 22H62L48 40H16Z" fill="#f9d190" />
        <path d="M9 29H54" stroke="#b74a3d" strokeWidth="5" />
        <path d="M39 14L47 3M42 18L55 11" stroke="#a66e40" strokeWidth="6" />
    </g>
];

export function NightMarketBoard(props: NightMarketProps) {
    const { position, lastMove, watching, ended, disabled, onTurn } = props;
    const legal = legalOrders(position);
    return (
        <div role="group" aria-label="Night Market board" className="night-market">
            <b>Day {position.day} of 6</b>
            <div className="market-merchants">
                {toSeatRows(position.scores, props.orientation).map(([seat, score]) => (
                    <div key={seat} className={'colour' + seat}>
                        <b>{seatColours[seat]} · {score} {score === 1 ? 'coin' : 'coins'}</b>
                        <span>{position.stock[seat]} {position.stock[seat] === 1 ? 'crate' : 'crates'}</span>
                    </div>
                ))}
            </div>
            <div className="market-stalls">
                {stalls.map((name, index) => <Stall key={name} {...props} stall={index} legal={legal} />)}
            </div>
            {lastMove && <span>{lastMove}</span>}
            {position.result && <p>{position.result.reason}</p>}
            {!watching && !ended && (
                <>
                    <button aria-label="Restock" disabled={disabled} onClick={() => onTurn(0)}>
                        Restock · +3 crates
                    </button>
                    <p>Sell one crate per trade. Invest for +3 on future sales at that stall.</p>
                </>
            )}
            <Forecast day={position.day} />
        </div>
    );
}

function Stall(
    { position, watching, ended, disabled, onTurn, stall, legal }: NightMarketProps & {
        readonly stall: number;
        readonly legal: readonly Action[];
    }
) {
    const sale = stall + 1;
    const invest = sale + stalls.length;
    const seller = position.sellers[stall];
    const investors = position.investors[stall].map((seat) => seatColours[seat]).join(', ');
    return (
        <section className="market-stall" aria-label={stalls[stall]}>
            <svg viewBox="0 0 64 44" aria-hidden="true">{goods[stall]}</svg>
            <b>{stalls[stall]}</b>
            <span>{seller === -1 ? 'Open' : seatColours[seller] + ' sold'}</span>
            <small>+3 · {investors || 'None'}</small>
            {!watching && !ended && (
                <>
                    <button
                        aria-label={orders[sale]}
                        disabled={disabled || !legal.includes(sale)}
                        onClick={() => onTurn(sale)}
                    >
                        Sell · {salePrice(position, stall, position.side)}
                    </button>
                    <button
                        aria-label={orders[invest]}
                        disabled={disabled || !legal.includes(invest)}
                        onClick={() => onTurn(invest)}
                    >
                        Invest
                    </button>
                </>
            )}
        </section>
    );
}

function Forecast({ day }: { readonly day: number; }) {
    return (
        <table>
            <caption>Daily prices before bonuses</caption>
            <thead>
                <tr>
                    <th>Day</th>
                    {forecast.map((_, index) => <th key={index} aria-current={day === index + 1}>{index + 1}</th>)}
                </tr>
            </thead>
            <tbody>
                {stalls.map((name, stall) => (
                    <tr key={name}>
                        <th>{name}</th>
                        {forecast.map((prices, index) => (
                            <td key={index} aria-current={day === index + 1}>{prices[stall]}</td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
