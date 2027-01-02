import { seatColours } from '../party/seat-colours.ts';
import { toSeatRows } from '../party/to-seat-rows.ts';
import type { BoardProps } from '../table-match.ts';
import {
    bonus,
    canVisit,
    goals,
    points,
    routes,
    type Action,
    type View
} from './waypoints.ts';
import './waypoints.css';

interface WaypointsBoardProps extends BoardProps<View, Action, number> {
    readonly lastMove?: string;
    readonly watching?: boolean;
}

const skills = ['Timber', 'Stone', 'Sail'];
const landmarks = ['☕', '♠', '◆', '◢', '∩', '✦', '⚓'];

function destination(goal: number) {
    const [major, minor] = goals[goal];
    return '3 ' + skills[major] + ' + 2 ' + skills[minor];
}

export function WaypointsBoard(props: WaypointsBoardProps) {
    const { position, seat, ended, disabled, onTurn, lastMove, watching, orientation } = props;
    const { goal, round, side, travelers, projects } = position;
    const traveler = travelers[side];
    return (
        <div className="waypoints" role="group" aria-label="Waypoints board">
            <header>
                <strong>{ended ? 'Journey over' : 'Day ' + round + ' of 8'}</strong>
                <span>{ended ? position.result?.reason : seatColours[side] + ' · ' + traveler.time + ' h left'}</span>
            </header>
            <div className="waypoints-route" aria-hidden="true">
                {Array.from({ length: 8 }, (_, i) => <b key={i} data-reached={i < round}>{i + 1}</b>)}
            </div>
            {goal !== undefined && !ended && (
                <p className="waypoints-goal">
                    Your goal · {destination(goal)} · {bonus(travelers[seat], goal) ? '✓ ' : ''}+6
                </p>
            )}
            <Travelers position={position} orientation={orientation} />
            {position.goals.map((card, index) => (
                <p key={index}>{seatColours[index]} · {destination(card)} · +{bonus(travelers[index], card)}</p>
            ))}
            {lastMove && <p>{lastMove}</p>}
            {!ended && (
                <div className="waypoints-stops">
                    {routes.map((route, stop) => {
                        const project = stop - 4;
                        const cost = stop === 0 ? '+3 h' : project < 0 ? '1 h' : '2 h';
                        const detail = stop === 0
                            ? 'Recover time'
                            : project < 0
                            ? skills[stop - 1]
                            : skills[project] + ' + ' + skills[(project + 1) % 3];
                        return (
                            <button
                                key={route}
                                disabled={disabled || watching || !canVisit(traveler, stop)}
                                aria-label={route + ' · ' + detail + ' · ' + cost + ' · ' + points(projects, stop) +
                                    ' points'}
                                onClick={() => onTurn(stop)}
                            >
                                <span aria-hidden="true">{landmarks[stop]}</span>
                                <b>{route}</b>
                                <small>{detail}</small>
                                <small>{cost}{stop > 0 && ' · +' + points(projects, stop) + ' pts'}</small>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

function Travelers({ position, orientation }: Pick<WaypointsBoardProps, 'position' | 'orientation'>) {
    return (
        <table aria-label="Journey scores">
            <thead>
                <tr>
                    <th>Seat</th>
                    <th>Hours</th>
                    {skills.map((skill) => <th key={skill}>{skill}</th>)}
                    <th>Pts</th>
                </tr>
            </thead>
            <tbody>
                {toSeatRows(position.travelers, orientation).map(([index, { time, skills }]) => (
                    <tr key={index} aria-current={position.side === index && !position.result}>
                        <th scope="row">{seatColours[index]}</th>
                        <td>{time}</td>
                        {skills.map((rank, i) => <td key={i}>{rank}</td>)}
                        <td>{position.scores[index]}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
