import { awake } from '../creature/play/eyes.ts';
import { Playground } from './playground.ts';
import '../creature/studio.css';
import '../creature/lesson.css';
import './island.css';
import { rallar } from '@shared-web/browser/rallar.ts';
import { bindControls } from '../creature/bind-controls.ts';
import { checkOffline } from '../creature/check-offline.ts';
import { button, element } from '../creature/elements.ts';
import template from '../creature/index.html?raw';
import { SaveStatus } from '../creature/save-status.ts';
import { Sketchbook } from '../creature/sketchbook.ts';
import { Stage } from '../creature/stage.ts';
import { Studio } from '../creature/studio.ts';

const connection = element('connection');
const workshop = element('workshop');
const island = element('island');
const create = button('create');
const back = document.createElement('button');
back.id = 'home';
back.ariaLabel = 'Back to island';
back.textContent = '← Island';
const markup = new DOMParser().parseFromString(template, 'text/html');
workshop.append(markup.querySelector('main')!);
workshop.querySelector('.brand')!.replaceWith(back);
const canvas = workshop.querySelector('canvas')!;

async function start() {
    const store = await rallar.data.open<ReturnType<Sketchbook['toRecord']>>('friend', {
        dbName: 'fjordfall-first-friend',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    const draft = await store.get('drawing');
    const book = draft === undefined ? new Sketchbook() : Sketchbook.fromRecord(draft);
    const saves = new SaveStatus(async () => {
        const record = book.toRecord();
        Sketchbook.fromRecord(record);
        await store.set('drawing', record);
    });
    let editor: Studio | undefined;
    const play = button('play');
    const world = new Playground(document.querySelector<HTMLCanvasElement>('#shore')!, () => create.click());
    play.onclick = () => world.play();
    let timer = 0;
    function cancelReturn() {
        window.clearTimeout(timer);
    }
    workshop.addEventListener('pointerdown', cancelReturn);
    workshop.addEventListener('keydown', cancelReturn);
    function returnHome() {
        cancelReturn();
        editor?.stage.puppet.watch([]);
        workshop.hidden = true;
        island.hidden = false;
        const body = book.current;
        play.hidden = !awake(body);
        create.querySelector('span')!.textContent = awake(body)
            ? 'Shape friend'
            : body.raw.length
            ? 'Keep drawing'
            : 'Draw a friend';
        world.show(body);
    }
    create.onclick = () => {
        world.pause();
        workshop.hidden = false;
        island.hidden = true;
        if (!editor) {
            editor = new Studio(book, new Stage(canvas), saves);
            bindControls(editor, canvas);
            new ResizeObserver(() => {
                if (workshop.hidden) {
                    editor?.stage.puppet.watch([]);
                }
            }).observe(element('paper'));
            const life = button('life');
            let wasAwake = false;
            life.addEventListener('click', () => {
                wasAwake = awake(book.current);
            }, true);
            life.addEventListener('click', () => {
                if (!wasAwake && awake(book.current)) {
                    timer = window.setTimeout(returnHome, 1450);
                }
            });
        }
        const paper = element('paper');
        editor.stage.resize(paper.clientWidth, paper.clientHeight);
        editor.stage.front();
        editor.refresh();
        canvas.focus({ preventScroll: true });
    };
    back.onclick = () => {
        returnHome();
        create.focus({ preventScroll: true });
    };
    returnHome();
    create.disabled = false;
    const ready = await checkOffline();
    const network = ready ? 'Ready offline' : 'Online only';
    element('network').textContent = network;
    const saved = element('saved');
    function status() {
        connection.textContent = saved.textContent === 'Unsaved'
            ? 'Unsaved · Open drawing to retry'
            : saved.textContent === 'Saving…'
            ? 'Saving…'
            : network;
    }
    new MutationObserver(status).observe(saved, { childList: true });
    status();
}

void start().catch(() => {
    connection.textContent = 'Could not open the island. Check storage and WebGL, then reload.';
});
