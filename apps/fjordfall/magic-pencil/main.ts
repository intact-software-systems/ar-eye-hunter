import { rallar } from '@shared-web/browser/rallar.ts';
import { button, element } from '../creature/elements.ts';
import { SaveStatus } from '../creature/save-status.ts';
import { Hand } from './hand.ts';
import { Outing } from './outing.ts';
import { Play } from './play.ts';
import { checkPages } from './sketch/check-pages.ts';
import './bay.css';

async function start() {
    const store = await rallar.data.open<Outing['record']>('bay', {
        dbName: 'fjordfall-magic-pencil-v1',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    const current = await store.get('current');
    const restored = current === undefined ? new Outing() : Outing.restore(current);
    const game = restored ?? Outing.restore((await store.get('previous'))!);
    if (!game) {
        throw new Error('Unreadable drawing');
    }
    if (/\/sketchbook(?:\.html)?\/?$/.test(location.pathname)) {
        game.book = true;
        game.sheets = true;
    }
    let previous = restored ? current : undefined;
    const save = new SaveStatus(async () => {
        const data = game.record;
        if (previous) {
            await store.set('previous', previous);
        }
        await store.set('current', data);
        previous = data;
    });
    const play = new Play(game, () => {
        void save.request();
    });
    new Hand(play);
    if (!restored) {
        play.say('Recovered the last saved drawing.');
    }
}
void start().catch(() => {
    element('cue').textContent = 'Couldn’t open the bay. Your saved work is untouched.';
    button('retry').hidden = false;
    button('retry').onclick = () => location.reload();
});
void (import.meta.env.PROD ? checkPages() : Promise.resolve('online')).then((status) => {
    const offline = element('offline');
    if (status === 'update') {
        const refresh = document.createElement('button');
        refresh.textContent = 'Open update';
        refresh.onclick = () => {
            const saved = element('saved').textContent;
            if (saved && saved !== 'Saved') {
                element('cue').textContent = 'Save your drawing before opening the update.';
                return;
            }
            location.reload();
        };
        offline.replaceChildren(refresh);
        return;
    }
    offline.textContent = status === 'ready' ? 'Ready offline' : 'Stay online';
    offline.classList.toggle('ready', status === 'ready');
});
