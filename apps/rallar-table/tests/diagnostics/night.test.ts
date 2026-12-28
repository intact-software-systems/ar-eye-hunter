import { expect, it } from 'vitest';

import { Night } from '../../src/diagnostics/night.ts';

it('retains only the latest time for each milestone, separate from a new guest', () => {
    let now = 0;
    const evening = new Night(() => now);
    evening.synchronized(true);
    evening.setConsent('enabled');
    evening.record('Alert click recovered');
    for (now = 1; now < 100; now++) {
        evening.startRefresh();
    }
    const finish = evening.startRefresh();
    now++;
    finish(false);
    evening.record('Offer expired');
    const lines = evening.report(31000);
    expect(lines.filter((line) => line.includes('Private refresh started'))).toEqual([
        'Private refresh started · stale · 30s ago'
    ]);
    expect(lines).toContain('Alert click recovered · stale · 31s ago');
    expect(lines).toContain('Private refresh elapsed · 1 ms');
    expect(lines).toContain('Event consent · enabled');
    const newGuest = new Night(() => now);
    newGuest.synchronized(false);
    expect(newGuest.report(now)).toContain('Event consent · unknown');
    expect(newGuest.report(now).join('\n')).not.toMatch(/expired|click|refresh|host/i);
});

it('the second table keeps its own revision and sync age after the player closes their round', () => {
    const night = new Night(() => 0);
    const leave = night.observeRound({
        occurrence: 3,
        role: 'Player',
        status: 'online',
        revision: 12,
        sync: 9000,
        retries: 2
    });
    night.observeRound({
        occurrence: 2,
        role: 'Summary spectator',
        status: 'offline',
        revision: 7,
        sync: 1000,
        retries: 0
    });
    expect(night.report(10000).join('\n')).toContain('Occurrence 3 · Revision 12 · Sync 1s ago');
    leave();
    const report = night.report(10000).join('\n');
    expect(report).not.toContain('Player');
    expect(report).toContain('Summary spectator · offline');
    expect(report).toContain('Occurrence 2 · Revision 7 · Sync 9s ago');
});
