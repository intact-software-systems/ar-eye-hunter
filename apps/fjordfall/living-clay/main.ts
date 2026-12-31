import { rallar } from '@shared-web/browser/rallar.ts';
import { checkOffline } from '../creature/check-offline.ts';
import { button, element } from '../creature/elements.ts';
import { SaveStatus } from '../creature/save-status.ts';
import { Creation } from './creation.ts';
import { Journey } from './journey.ts';
import { TouchInput } from './touch-input.ts';
import { Voyage } from './voyage.ts';
import './island.css';

function restore(record: Journey['record']) {
    if (record?.version !== 1 || typeof record.awake !== 'boolean') {
        return;
    }
    const friend = record.friend === null ? undefined : Creation.restore(record.friend);
    const trip = Voyage.restore(record.trip);
    if (!trip || !friend && (record.awake || record.friend !== null)) {
        return;
    }
    trip.reconcile(!!friend?.canFly);
    return { trip, friend, awake: record.awake };
}

async function start() {
    const store = await rallar.data.open<Journey['record']>('clay', {
        dbName: 'fjordfall-living-clay-v3',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    const current = await store.get('current');
    const state = current === undefined ? { trip: new Voyage(), friend: undefined, awake: false } : restore(current);
    const previous = state ?? restore((await store.get('previous'))!);
    if (!previous) {
        throw new Error('No readable save');
    }
    let last = state ? current : undefined;
    let pending: Journey['record'];
    const save = new SaveStatus(async () => {
        const data = pending;
        if (!Voyage.restore(data.trip) || data.awake && !data.friend) {
            throw new Error('Cannot save this journey');
        }
        if (last) {
            await store.set('previous', last);
        }
        await store.set('current', data);
        last = data;
    });
    const game = new Journey(previous, (data) => {
        pending = data;
        void save.request();
    });
    new TouchInput(game);
    if (!state) {
        game.say('Your previous save was recovered.');
    }
}

void checkOffline().then((ready) => {
    element('offline').textContent = ready ? 'Ready offline' : 'Keep this tab open';
    element('offline').classList.toggle('ready', ready);
});
void start().catch(() => {
    element('cue').textContent = 'Couldn’t open your island. Your save is untouched.';
    const retry = button('retry');
    retry.hidden = false;
    retry.onclick = () => location.reload();
});
