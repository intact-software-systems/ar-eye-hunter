import type { ALParsedControlMessage, ALServerControlMessage } from './al-control.ts';

/** The WS server's own word to an origin (a receipt or an ordering report), which no peer may speak or relay. */
export function isALServerControlMessage(control: ALParsedControlMessage): control is ALServerControlMessage {
    return control.type === 'receipt' || control.type === 'ordering-report';
}
