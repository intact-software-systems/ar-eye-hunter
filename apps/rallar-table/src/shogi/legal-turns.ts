import {
    JishogiDeclarationResult,
    JishogiDeclarationRule,
    judgeJishogiDeclaration,
    movableDirections,
    MoveType,
    resolveMoveType,
    Square,
    type Move,
    type Position
} from 'tsshogi';

export function canDeclare(game: Position): boolean {
    return judgeJishogiDeclaration(JishogiDeclarationRule.GENERAL27, game, game.color) === JishogiDeclarationResult.WIN;
}

// A lazy enumeration lets outcome detection stop on the first legal reply.
export function* legalTurns(game: Position): Generator<Move | 'declare'> {
    if (canDeclare(game)) {
        yield 'declare';
    }
    for (const from of game.board.listSquaresByColor(game.color)) {
        const piece = game.board.at(from)!;
        for (const direction of movableDirections(piece)) {
            const sliding = resolveMoveType(piece, direction) === MoveType.LONG;
            for (let to = from.neighbor(direction); to.valid; to = to.neighbor(direction)) {
                const move = game.createMove(from, to)!;
                if (game.isValidMove(move)) {
                    yield move;
                }
                if (piece.isPromotable() && game.isValidMove(move.withPromote())) {
                    yield move.withPromote();
                }
                if (!sliding || game.board.at(to)) {
                    break;
                }
            }
        }
    }
    for (const { type, count } of game.hand(game.color).counts) {
        if (count === 0) {
            continue;
        }
        for (const to of Square.all) {
            const drop = game.createMove(type, to)!;
            if (game.isValidMove(drop)) {
                yield drop;
            }
        }
    }
}
