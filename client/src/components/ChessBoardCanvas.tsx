import React from "react";

const PIECE_UNICODE: Record<string, string> = {
  K: "♔",
  Q: "♕",
  R: "♖",
  B: "♗",
  N: "♘",
  P: "♙",
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
const RANKS = ["8", "7", "6", "5", "4", "3", "2", "1"];

function parseFenBoard(fen: string): Record<string, string> {
  const boardPart = (fen.split(" ")[0] ?? "").split("/");
  const map: Record<string, string> = {};
  for (let r = 0; r < 8 && r < boardPart.length; r++) {
    let fileIdx = 0;
    for (const ch of boardPart[r]) {
      if (ch >= "1" && ch <= "8") {
        fileIdx += Number(ch);
      } else {
        const sq = `${FILES[fileIdx]}${RANKS[r]}`;
        map[sq] = ch;
        fileIdx += 1;
      }
    }
  }
  return map;
}

interface ChessBoardCanvasProps {
  fen: string;
  flipped?: boolean;
  lastMove?: { from: string; to: string } | null;
  inCheck?: boolean;
  selectedSquare?: string | null;
  legalTargets?: string[];
  compact?: boolean;
  highContrast?: boolean;
  onSquareClick?: (square: string) => void;
}

export function ChessBoardCanvas({
  fen,
  flipped = false,
  lastMove = null,
  inCheck = false,
  selectedSquare = null,
  legalTargets = [],
  compact = false,
  highContrast = false,
  onSquareClick,
}: ChessBoardCanvasProps) {
  const pieces = parseFenBoard(fen);
  const turn = fen.split(" ")[1] === "b" ? "b" : "w";
  const checkKingChar = turn === "w" ? "K" : "k";
  const legalSet = new Set(legalTargets);

  const displayRanks = flipped ? [...RANKS].reverse() : RANKS;
  const displayFiles = flipped ? [...FILES].reverse() : FILES;

  return (
    <div
      className={`grid grid-cols-8 aspect-square w-full rounded overflow-hidden border ${
        highContrast ? "border-white/50" : "border-[#D97706]/40"
      } select-none`}
    >
      {displayRanks.map((rank, rIdx) =>
        displayFiles.map((file, fIdx) => {
          const sq = `${file}${rank}`;
          const fileNum = FILES.indexOf(file);
          const rankNum = Number(rank);
          const isLight = (fileNum + rankNum) % 2 === 1;
          const piece = pieces[sq];
          const isSelected = selectedSquare === sq;
          const isLegal = legalSet.has(sq);
          const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
          const isKingInCheck = inCheck && piece === checkKingChar;

          let bg = isLight
            ? highContrast
              ? "bg-stone-200"
              : "bg-[#E7DFCF]"
            : highContrast
            ? "bg-stone-700"
            : "bg-[#7C5A3C]";

          if (isLast) {
            bg = isLight ? "bg-[#FDE68A]" : "bg-[#B45309]";
          }
          if (isSelected) {
            bg = "bg-[#10B981]";
          }
          if (isKingInCheck) {
            bg = "bg-[#DC2626]";
          }

          const isWhitePiece = piece ? piece === piece.toUpperCase() : false;
          const pieceLabel = piece
            ? `${isWhitePiece ? "White" : "Black"} ${piece.toUpperCase()}`
            : "empty";

          return (
            <button
              key={sq}
              type="button"
              disabled={!onSquareClick}
              onClick={() => onSquareClick?.(sq)}
              aria-label={`Square ${sq} ${pieceLabel}`}
              className={`relative flex items-center justify-center ${bg} ${
                onSquareClick ? "cursor-pointer hover:brightness-105" : "cursor-default"
              }`}
            >
              {fIdx === 0 && !compact && (
                <span
                  className={`absolute top-0.5 left-0.5 text-[8px] font-mono leading-none ${
                    isLight ? "text-stone-700" : "text-stone-200"
                  }`}
                >
                  {rank}
                </span>
              )}
              {rIdx === 7 && !compact && (
                <span
                  className={`absolute bottom-0.5 right-0.5 text-[8px] font-mono leading-none ${
                    isLight ? "text-stone-700" : "text-stone-200"
                  }`}
                >
                  {file}
                </span>
              )}
              {piece && (
                <span
                  className={`leading-none ${
                    compact ? "text-base sm:text-lg" : "text-2xl sm:text-3xl"
                  } ${
                    isWhitePiece
                      ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
                      : "text-[#111113] drop-shadow-[0_1px_1px_rgba(255,255,255,0.45)]"
                  }`}
                >
                  {PIECE_UNICODE[piece] ?? piece}
                </span>
              )}
              {isLegal && !piece && (
                <span className="w-2.5 h-2.5 rounded-full bg-black/35" />
              )}
              {isLegal && piece && (
                <span className="absolute inset-0.5 rounded-full border-2 border-[#08080A]/60 pointer-events-none" />
              )}
            </button>
          );
        })
      )}
    </div>
  );
}
