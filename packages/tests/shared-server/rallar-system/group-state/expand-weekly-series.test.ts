import { expect, it } from 'vitest';
import { expandWeeklySeries } from '@shared-server/rallar-system/group-state/schedule/expand-weekly-series.ts';

const season = { firstDate: '2026-03-22', endDate: '2026-04-05', localTime: '18:00', timeZone: 'Europe/Oslo' };

it('includes the last date and keeps local start time across the spring clock change', () => {
    expect(expandWeeklySeries(season)).toEqual([
        { localDate: '2026-03-22', startsAtEpochMs: Date.parse('2026-03-22T17:00Z') },
        { localDate: '2026-03-29', startsAtEpochMs: Date.parse('2026-03-29T16:00Z') },
        { localDate: '2026-04-05', startsAtEpochMs: Date.parse('2026-04-05T16:00Z') }
    ]);
});

it.each([
    { endDate: '2026-03-21' }, { firstDate: '2026-02-30' }, { timeZone: '+02:00' },
    { timeZone: 'Mars/Olympus' }, { localTime: '24:00' }, { endDate: '2126-03-22' }
])('rejects invalid or unbounded seasons %o', override => {
    expect(() => expandWeeklySeries({ ...season, ...override })).toThrow();
});

it.each([
    ['2026-03-29', '2026-03-29T01:30Z'],
    ['2026-10-25', '2026-10-25T00:30Z']
])('resolves a clock change on %s to one occurrence', (date, instant) => {
    expect(expandWeeklySeries({ ...season, firstDate: date, endDate: date, localTime: '02:30' }))
        .toEqual([{ localDate: date, startsAtEpochMs: Date.parse(instant) }]);
});
