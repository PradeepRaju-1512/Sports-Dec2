export interface MatchPosterInput {
  tournamentLabel: string;
  sportName: string;
  roundLabel: string;
  status: "UPCOMING" | "LIVE" | "COMPLETED";
  teamAName: string;
  teamAShort: string;
  teamAScore: string;
  teamBName: string;
  teamBShort: string;
  teamBScore: string;
  resultNote?: string | null;
  motmName?: string | null;
  venue?: string | null;
  isWalkover?: boolean;
}

export interface AuctionSoldPosterInput {
  auctionName: string;
  sportName: string;
  trackLabel: string;
  playerName: string;
  batchBranch: string;
  playerClass: "CLUB" | "NON_CLUB";
  photoUrl?: string | null;
  franchiseName: string;
  franchiseShort: string;
  franchiseAccent?: string | null;
  soldPrice: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const next = current ? `${current} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = w;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function deliverCanvasPng(
  canvas: HTMLCanvasElement,
  filename: string,
  shareTitle: string
): Promise<void> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/png")
  );
  if (!blob) {
    throw new Error("Could not generate PNG image.");
  }

  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { title?: string; files?: File[] }) => Promise<void>;
  };

  if (typeof nav.share === "function" && typeof nav.canShare === "function") {
    try {
      if (nav.canShare({ files: [file] })) {
        await nav.share({ title: shareTitle, files: [file] });
        return;
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        return;
      }
      // Fall back to direct download if Web Share fails
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function drawPosterChrome(ctx: CanvasRenderingContext2D, headerTag: string) {
  const W = 1080;
  const H = 1080;

  // Obsidian background with subtle radial glow
  ctx.fillStyle = "#0B0B0F";
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createRadialGradient(540, 260, 40, 540, 540, 720);
  grad.addColorStop(0, "rgba(185, 28, 28, 0.22)");
  grad.addColorStop(0.55, "rgba(217, 119, 6, 0.08)");
  grad.addColorStop(1, "rgba(11, 11, 15, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer editorial frame
  ctx.strokeStyle = "rgba(217, 119, 6, 0.55)";
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 20);
  ctx.stroke();

  // Top crimson accent bar
  ctx.fillStyle = "#B91C1C";
  ctx.fillRect(72, 74, 96, 6);

  // Header brand
  ctx.fillStyle = "#F59E0B";
  ctx.font = "700 24px Inter, system-ui, sans-serif";
  ctx.fillText("IIIT TIRUCHIRAPPALLI • OFFICIAL SPORTS PORTAL", 72, 114);

  ctx.fillStyle = "#8B8680";
  ctx.font = "600 20px JetBrains Mono, monospace";
  const tagWidth = ctx.measureText(headerTag).width;
  ctx.fillText(headerTag, W - 72 - tagWidth, 114);

  // Footer watermark
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(72, H - 108);
  ctx.lineTo(W - 72, H - 108);
  ctx.stroke();

  ctx.fillStyle = "#8B8680";
  ctx.font = "600 20px Inter, system-ui, sans-serif";
  ctx.fillText("IIITT SPORTS & PROTHYMOS", 72, H - 68);

  const rightMark = "VERIFIED MATCHDAY CARD";
  const rmW = ctx.measureText(rightMark).width;
  ctx.fillStyle = "#D97706";
  ctx.fillText(rightMark, W - 72 - rmW, H - 68);
}

export async function downloadMatchSummaryPoster(input: MatchPosterInput): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  drawPosterChrome(ctx, input.status === "LIVE" ? "LIVE MATCH" : "FINAL RESULT");

  // Tournament & Sport title
  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 44px Oswald, Inter, sans-serif";
  ctx.fillText(input.tournamentLabel.toUpperCase(), 72, 194, 936);

  ctx.fillStyle = "#D97706";
  ctx.font = "700 26px Inter, system-ui, sans-serif";
  const subText = `${input.sportName.toUpperCase()}  •  ${input.roundLabel.toUpperCase()}${
    input.isWalkover ? "  •  WALKOVER" : ""
  }`;
  ctx.fillText(subText, 72, 238, 936);

  // Score Card Container
  ctx.fillStyle = "#141418";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 72, 286, 936, 440, 18);
  ctx.fill();
  ctx.stroke();

  // Team A row
  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 40px Oswald, Inter, sans-serif";
  ctx.fillText(input.teamAName, 112, 376, 520);

  ctx.fillStyle = "#8B8680";
  ctx.font = "600 20px JetBrains Mono, monospace";
  ctx.fillText(input.teamAShort, 112, 412);

  ctx.fillStyle = "#F59E0B";
  ctx.font = "700 44px JetBrains Mono, monospace";
  const aScoreW = ctx.measureText(input.teamAScore).width;
  ctx.fillText(input.teamAScore, 968 - Math.min(aScoreW, 380), 388, 380);

  // Divider with VS badge
  ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(112, 488);
  ctx.lineTo(968, 488);
  ctx.stroke();

  ctx.fillStyle = "#B91C1C";
  drawRoundedRect(ctx, 502, 464, 76, 46, 10);
  ctx.fill();
  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 22px Inter, sans-serif";
  ctx.fillText("VS", 525, 495);

  // Team B row
  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 40px Oswald, Inter, sans-serif";
  ctx.fillText(input.teamBName, 112, 588, 520);

  ctx.fillStyle = "#8B8680";
  ctx.font = "600 20px JetBrains Mono, monospace";
  ctx.fillText(input.teamBShort, 112, 624);

  ctx.fillStyle = "#F59E0B";
  ctx.font = "700 44px JetBrains Mono, monospace";
  const bScoreW = ctx.measureText(input.teamBScore).width;
  ctx.fillText(input.teamBScore, 968 - Math.min(bScoreW, 380), 600, 380);

  // Result Note
  if (input.resultNote) {
    ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
    ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 72, 756, 936, 96, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#10B981";
    ctx.font = "700 26px Inter, system-ui, sans-serif";
    const lines = wrapText(ctx, input.resultNote, 880).slice(0, 2);
    lines.forEach((line, idx) => {
      ctx.fillText(line, 100, 800 + idx * 32, 880);
    });
  }

  // Player of the Match & Venue
  if (input.motmName) {
    ctx.fillStyle = "#D97706";
    ctx.font = "700 22px Inter, sans-serif";
    ctx.fillText(`PLAYER OF THE MATCH:  ${input.motmName.toUpperCase()}`, 72, 908, 936);
  }
  if (input.venue) {
    ctx.fillStyle = "#8B8680";
    ctx.font = "500 20px Inter, sans-serif";
    ctx.fillText(`VENUE: ${input.venue}`, 72, 944, 936);
  }

  const slug = `${input.teamAShort}-vs-${input.teamBShort}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  await deliverCanvasPng(
    canvas,
    `iiitt-${slug}-summary.png`,
    `${input.teamAName} vs ${input.teamBName} — IIITT Sports`
  );
}

function loadSafeImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function downloadAuctionSoldPoster(input: AuctionSoldPosterInput): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");

  drawPosterChrome(ctx, `PROTHYMOS • ${input.trackLabel}`);

  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 40px Oswald, Inter, sans-serif";
  ctx.fillText(input.auctionName.toUpperCase(), 72, 188, 936);

  ctx.fillStyle = "#D97706";
  ctx.font = "700 26px Inter, system-ui, sans-serif";
  ctx.fillText(`${input.sportName.toUpperCase()}  •  OFFICIAL AUCTION SIGNING`, 72, 228, 936);

  // Player Photo / Initials Box
  const boxX = 72;
  const boxY = 274;
  const boxSize = 320;
  ctx.fillStyle = "#141418";
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, 18);
  ctx.fill();
  ctx.stroke();

  let drewPhoto = false;
  if (input.photoUrl) {
    const img = await loadSafeImage(input.photoUrl);
    if (img) {
      try {
        ctx.save();
        drawRoundedRect(ctx, boxX + 4, boxY + 4, boxSize - 8, boxSize - 8, 14);
        ctx.clip();
        const scale = Math.max((boxSize - 8) / img.width, (boxSize - 8) / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(
          img,
          boxX + (boxSize - dw) / 2,
          boxY + (boxSize - dh) / 2,
          dw,
          dh
        );
        ctx.restore();
        drewPhoto = true;
      } catch {
        drewPhoto = false;
      }
    }
  }

  if (!drewPhoto) {
    const initials = input.playerName
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    ctx.fillStyle = "#D97706";
    ctx.font = "700 112px Oswald, Inter, sans-serif";
    const iw = ctx.measureText(initials).width;
    ctx.fillText(initials, boxX + (boxSize - iw) / 2, boxY + 200);
  }

  // Player Info Column
  const infoX = 432;
  ctx.fillStyle = input.playerClass === "CLUB" ? "rgba(16, 185, 129, 0.2)" : "rgba(217, 119, 6, 0.2)";
  ctx.strokeStyle = input.playerClass === "CLUB" ? "#10B981" : "#D97706";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, infoX, 282, 220, 42, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = input.playerClass === "CLUB" ? "#10B981" : "#F59E0B";
  ctx.font = "700 18px JetBrains Mono, monospace";
  ctx.fillText(input.playerClass === "CLUB" ? "CLUB PLAYER" : "NON-CLUB", infoX + 22, 310);

  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 54px Oswald, Inter, sans-serif";
  const nameLines = wrapText(ctx, input.playerName.toUpperCase(), 570).slice(0, 2);
  nameLines.forEach((line, idx) => {
    ctx.fillText(line, infoX, 392 + idx * 62, 570);
  });

  ctx.fillStyle = "#D6CFC2";
  ctx.font = "600 24px Inter, system-ui, sans-serif";
  ctx.fillText(input.batchBranch, infoX, 534, 570);

  // SOLD Stamp + Franchise Banner
  const accent = input.franchiseAccent || "#D97706";
  ctx.fillStyle = "#141418";
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 72, 646, 936, 268, 18);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#10B981";
  ctx.strokeStyle = "#10B981";
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 112, 684, 152, 54, 10);
  ctx.stroke();
  ctx.font = "700 32px Oswald, Inter, sans-serif";
  ctx.fillText("SOLD", 152, 723);

  ctx.fillStyle = "#8B8680";
  ctx.font = "600 20px Inter, sans-serif";
  ctx.fillText("SIGNED BY FRANCHISE", 112, 786);

  ctx.fillStyle = "#F5F2EB";
  ctx.font = "700 44px Oswald, Inter, sans-serif";
  ctx.fillText(`${input.franchiseName} (${input.franchiseShort})`, 112, 844, 540);

  ctx.fillStyle = "#F59E0B";
  ctx.font = "700 66px JetBrains Mono, monospace";
  const priceText = `₹${input.soldPrice.toLocaleString()}`;
  const priceW = ctx.measureText(priceText).width;
  ctx.fillText(priceText, 968 - Math.min(priceW, 340), 826, 340);

  const slug = input.playerName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  await deliverCanvasPng(
    canvas,
    `prothymos-sold-${slug}.png`,
    `${input.playerName} SOLD to ${input.franchiseName} — Prothymos`
  );
}
