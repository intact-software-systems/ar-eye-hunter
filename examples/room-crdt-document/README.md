# Room CRDT Document

Use Rallar CRDT for collaborative authored state such as checklists, plans, or
review notes. Do not use it for competitive live match truth.

```ts
import { rallar } from '@shared-web/browser/rallar.ts';

type Checklist = {
    items?: Record<string, { text: string; done: boolean; }>;
};

const doc = await rallar.crdt.open<Checklist>('room-checklist', {
    documentType: 'checklist',
    documentId: currentRoom.group.groupId,
    scope: {
        kind: 'room',
        roomRef: currentRoom.group
    },
    transport: 'ws-then-rtc',
    initialValue: { items: {} }
});

doc.subscribe((snapshot) => {
    renderChecklist(snapshot.value.items ?? {});
});

const itemId = crypto.randomUUID();
const added = await doc.applyLocal({
    kind: 'batch',
    operations: [
        {
            kind: 'map.set',
            path: ['items', itemId],
            value: { text: 'Check north entrance', done: false }
        }
    ]
});
added.foldLeft((refusal) => {
    renderNotShared(refusal.update.updateId, refusal.reason);
});

await doc.applyLocal({
    kind: 'batch',
    operations: [
        {
            kind: 'map.set',
            path: ['items', itemId, 'done'],
            value: true
        }
    ]
});

const health = doc.health();
renderCrdtHealth(health);
```

Each mutation method answers an `Either`. `Left` is an update the page refused
to send because its envelope is over the update topic's declared limit: the
edit is in the local document, peers and the server never receive it, and it is
listed in `failedPendingUpdates()` with `retryable: false`. See
[A refused update](../../docs/rallar-crdt-guide.md#a-refused-update).

Use `roomRef` instead of a bare room ID when a browser can work across multiple
applications or workspaces.
