import {
    assert,
    expect,
    it
} from 'vitest';

import { createReferee } from '../server/create-referee.ts';

const player = { groupId: 'mist', principalId: 'a', owner: 'a', gameId: 'mist-patrol', version: 1, count: 2 };
function patrol() {
    const table = createReferee(player);
    assert(table, 'Two seats must be able to start a patrol');
    table.join('a');
    table.join('b');
    const id = table.read('a').match!.id;
    function play(action: string) {
        const match = table!.read('a').match!;
        table!.accept(match.position.side ? 'b' : 'a', { kind: 'turn', id, revision: match.revision, action });
        return table!.read('a').match!;
    }
    return { table, play, id };
}

it('accepts one private permutation per seat and rejects invalid or stale moves', () => {
    expect(createReferee({ ...player, count: 3 })).toBeUndefined();
    const { table, play, id } = patrol();
    for (const action of ['deploy RRR', 'deploy LRTT', 'deploy RT', 'step A1 A2', 'deploy LRT ']) {
        expect(play(action).revision).toBe(0);
    }
    table.accept('b', { kind: 'turn', id, revision: 0, action: 'deploy LRT' });
    expect(play('deploy LRT')).toMatchObject({
        revision: 1,
        position: { board: [{ role: 'Lark' }, { role: 'Reed' }, { role: 'Tide' }, ...Array(12).fill(null)] }
    });
    const hidden = table.read('b').match;
    expect(hidden).toMatchObject({ history: ['Red deployed'], position: { board: [{ role: null }, { role: null }, { role: null }, ...Array(12).fill(null)] } });
    expect(JSON.stringify(hidden)).not.toMatch(/Lark|Reed|Tide|LRT|orders/);
    table.accept('a', { kind: 'turn', id, revision: 0, action: 'deploy RLT' });
    expect(table.read('b').match).toEqual(hidden);
    expect(play('deploy TLR').revision).toBe(2);
    for (const action of ['deploy TLR', 'step A1 B1', 'step A5 A4', 'step A1 B2', 'step C1 A2', 'scout A1 A5', 'step A1 A3']) {
        expect(play(action).revision).toBe(2);
    }
});

it('scouts across the mist and reveals both sides of a contest', () => {
    const { play, table } = patrol();
    for (const move of ['deploy LRT', 'deploy RTL', 'step A1 A2', 'step A5 A4']) {
        play(move);
    }
    expect(play('scout A2 A4')).toMatchObject({ revision: 5, position: { board: expect.arrayContaining([{ seat: 1, role: 'Reed', revealed: true }]) } });
    expect(table.read('b').match?.position).toMatchObject({ board: expect.arrayContaining([{ seat: 0, role: null, revealed: false }]) });
    play('step A4 A3');
    const after = play('step A2 A3');
    expect(after.position).toMatchObject({ board: expect.arrayContaining([{ seat: 0, role: 'Lark', revealed: true }]) });
    expect(after.history.at(-1)).toMatch(/Lark.*Reed/);
});
const capture = ['deploy LRT', 'deploy TLR', 'step A1 A2', 'step B5 B4', 'step A2 A3', 'step B4 B5', 'step C1 C2', 'step B5 B4', 'step C2 C3'];
it('requires a complete response before awarding both beacons', () => {
    const { play } = patrol();
    for (const move of capture) {
        expect(play(move).result).toBeUndefined();
    }
    expect(play('step B4 B5').result).toMatchObject({ winner: 0, reason: expect.stringMatching(/beacons/) });
    expect(play('step B1 B2').revision).toBe(10);
});
it('allows a rival to break the claim with a contest on the last reply', () => {
    const { play } = patrol();
    for (const move of capture) {
        play(move === 'step B5 B4' ? 'step A5 A4' : move === 'step B4 B5' ? 'step A4 A5' : move);
    }
    expect(play('step A4 A3')).toMatchObject({ revision: 10, position: { board: expect.arrayContaining([{ seat: 1, role: 'Tide', revealed: true }]) } });
    expect(play('step B1 B2').revision).toBe(11);
});
it('draws at dusk if no one claims both beacons', () => {
    const { play } = patrol();
    play('deploy LRT');
    play('deploy RTL');
    for (let round = 0; round < 10; round++) {
        for (const move of ['step A1 A2', 'step A5 A4', 'step A2 A1', 'step A4 A5']) {
            play(move);
        }
    }
    expect(play('step A1 A2')).toMatchObject({ revision: 42, result: { winner: 'draw' } });
});

it('ends blocked play after the last rival falls and draws if neither side can hold two', () => {
    const { table, play } = patrol();
    play('deploy LRT');
    play('deploy RTL');
    for (const lane of 'ABC') {
        if (lane === 'C') {
            play('step A3 A4');
            play('step C5 C4');
            play('step C1 C2');
            play('step C4 C3');
            play('step C2 C3');
            break;
        }
        play('step ' + lane + '1 ' + lane + '2');
        play('step ' + lane + '5 ' + lane + '4');
        play('step ' + lane + '2 ' + lane + '3');
        play('step ' + lane + '4 ' + lane + '3');
    }
    expect(table.read('a').match?.result).toMatchObject({ winner: 0, reason: expect.stringMatching(/blocked/) });
    const tied = patrol();
    const actions = [
        'deploy LRT',
        'deploy LRT',
        'step A1 A2',
        'step B5 B4',
        'step A2 A3',
        'step A5 A4',
        'step A3 A4',
        'step B4 B3',
        'step B1 B2',
        'step B3 B2'
    ];
    for (const move of actions) {
        tied.play(move);
    }
    expect(tied.table.read('a').match?.result).toMatchObject({ winner: 'draw', reason: expect.stringMatching(/Neither/) });
});

it('retains the defending equal at a beacon and makes the survivor public', () => {
    const { play, table } = patrol();
    for (const action of ['deploy LRT', 'deploy LRT', 'step A1 A2', 'step A5 A4', 'step A2 A3', 'step A4 A3']) {
        play(action);
    }
    expect(table.read('b').match).toMatchObject({
        revision: 6,
        position: { board: expect.arrayContaining([{ seat: 0, role: 'Lark', revealed: true }]) }
    });
});
