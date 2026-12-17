import {
  BOSS_STATION,
  DESK_STATIONS,
  FURNITURE_ITEMS,
  GRID_COLS,
  GRID_ROWS,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  TILE_H,
  TILE_W,
  gridToScreen,
  type FacingDir,
  type FurnitureItem,
} from './officeLayout';
import type { EnvironmentAnimState, SimCharacter } from './simulation';
import { drawChibiCharacter } from './sprites';

interface Renderable {
  depth: number;
  draw: () => void;
}

const OUTLINE = '#3A2618';

function isoPt(gx: number, gy: number, z = 0): { x: number; y: number } {
  const p = gridToScreen(gx, gy);
  return { x: p.sx, y: p.sy - TILE_H / 2 - z };
}

function drawQuad(
  ctx: CanvasRenderingContext2D,
  pts: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }],
  fill: string,
  stroke?: string
) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/**
 * Draws an angled parallelogram on a front-left (+gx) vertical plane at fixed gy.
 */
function drawIsoLeftQuad(
  ctx: CanvasRenderingContext2D,
  gx0: number,
  gx1: number,
  gy: number,
  z0: number,
  z1: number,
  fill: string,
  stroke?: string
) {
  drawQuad(
    ctx,
    [isoPt(gx0, gy, z1), isoPt(gx1, gy, z1), isoPt(gx1, gy, z0), isoPt(gx0, gy, z0)],
    fill,
    stroke
  );
}

/**
 * Draws an angled parallelogram on a front-right (+gy) vertical plane at fixed gx.
 */
function drawIsoRightQuad(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy0: number,
  gy1: number,
  z0: number,
  z1: number,
  fill: string,
  stroke?: string
) {
  drawQuad(
    ctx,
    [isoPt(gx, gy0, z1), isoPt(gx, gy1, z1), isoPt(gx, gy1, z0), isoPt(gx, gy0, z0)],
    fill,
    stroke
  );
}

function drawIsoTile(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  fill: string,
  stroke?: string
) {
  const { sx, sy } = gridToScreen(gx, gy);
  const hw = TILE_W / 2;
  const hh = TILE_H / 2;
  ctx.beginPath();
  ctx.moveTo(sx, sy - hh);
  ctx.lineTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx - hw, sy);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }
}

/**
 * Draws a beveled, outlined 2.5D isometric block with angled trapezoidal/parallelogram sides.
 */
function drawDetailedIsoBlock(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  height: number,
  topColor: string,
  leftColor: string,
  rightColor: string,
  highlightColor: string,
  w = 1,
  h = 1,
  insetX = 0.08,
  insetY = 0.08,
  baseZ = 0
) {
  const x0 = gx + insetX;
  const y0 = gy + insetY;
  const x1 = gx + w - insetX;
  const y1 = gy + h - insetY;

  const top = isoPt(x0, y0, baseZ);
  const right = isoPt(x1, y0, baseZ);
  const bottom = isoPt(x1, y1, baseZ);
  const left = isoPt(x0, y1, baseZ);

  if (baseZ === 0) {
    ctx.fillStyle = 'rgba(34, 21, 13, 0.22)';
    ctx.beginPath();
    ctx.moveTo(left.x - 2, left.y + 1);
    ctx.lineTo(bottom.x, bottom.y + 3);
    ctx.lineTo(right.x + 2, right.y + 1);
    ctx.lineTo(top.x, top.y + 1);
    ctx.closePath();
    ctx.fill();
  }

  // Front-left face (along +gx at y1)
  drawQuad(
    ctx,
    [
      { x: left.x, y: left.y - height },
      { x: bottom.x, y: bottom.y - height },
      bottom,
      left,
    ],
    leftColor
  );

  // Front-right face (along +gy at x1)
  drawQuad(
    ctx,
    [
      { x: bottom.x, y: bottom.y - height },
      { x: right.x, y: right.y - height },
      right,
      bottom,
    ],
    rightColor
  );

  // Top face
  drawQuad(
    ctx,
    [
      { x: top.x, y: top.y - height },
      { x: right.x, y: right.y - height },
      { x: bottom.x, y: bottom.y - height },
      { x: left.x, y: left.y - height },
    ],
    topColor
  );

  // Top back bevel highlight
  ctx.strokeStyle = highlightColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left.x, left.y - height);
  ctx.lineTo(top.x, top.y - height);
  ctx.lineTo(right.x, right.y - height);
  ctx.stroke();

  // Front edge bevel highlight
  ctx.strokeStyle = 'rgba(255, 245, 230, 0.28)';
  ctx.beginPath();
  ctx.moveTo(left.x, left.y - height);
  ctx.lineTo(bottom.x, bottom.y - height);
  ctx.lineTo(right.x, right.y - height);
  ctx.stroke();

  // Warm pixel-art outer contour
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left.x, left.y - height);
  ctx.lineTo(top.x, top.y - height);
  ctx.lineTo(right.x, right.y - height);
  ctx.lineTo(right.x, right.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(left.x, left.y);
  ctx.closePath();
  ctx.stroke();
}

/**
 * Draws a tapered 2.5D trapezoid frustum (wider at top than bottom) for pots, bins, and bases.
 */
function drawIsoTaperedBlock(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  height: number,
  topColor: string,
  leftColor: string,
  rightColor: string,
  botInset = 0.28,
  topInset = 0.16
) {
  const bTop = isoPt(gx + botInset, gy + botInset, 0);
  const bRight = isoPt(gx + 1 - botInset, gy + botInset, 0);
  const bBottom = isoPt(gx + 1 - botInset, gy + 1 - botInset, 0);
  const bLeft = isoPt(gx + botInset, gy + 1 - botInset, 0);

  const tTop = isoPt(gx + topInset, gy + topInset, height);
  const tRight = isoPt(gx + 1 - topInset, gy + topInset, height);
  const tBottom = isoPt(gx + 1 - topInset, gy + 1 - topInset, height);
  const tLeft = isoPt(gx + topInset, gy + 1 - topInset, height);

  ctx.fillStyle = 'rgba(34, 21, 13, 0.22)';
  ctx.beginPath();
  ctx.moveTo(bLeft.x - 1, bLeft.y + 1);
  ctx.lineTo(bBottom.x, bBottom.y + 2);
  ctx.lineTo(bRight.x + 1, bRight.y + 1);
  ctx.lineTo(bTop.x, bTop.y + 1);
  ctx.closePath();
  ctx.fill();

  drawQuad(ctx, [tLeft, tBottom, bBottom, bLeft], leftColor, OUTLINE);
  drawQuad(ctx, [tBottom, tRight, bRight, bBottom], rightColor, OUTLINE);
  drawQuad(ctx, [tTop, tRight, tBottom, tLeft], topColor, OUTLINE);
}

function drawFloorAndWalls(ctx: CanvasRenderingContext2D, time: number) {
  const grad = ctx.createRadialGradient(480, 260, 60, 480, 260, 540);
  grad.addColorStop(0, '#2E231D');
  grad.addColorStop(1, '#191310');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

  const hh = TILE_H / 2;

  // --- FLOOR TILES (16-bit Honey-Oak Plank Texture & Bathroom Tile) ---
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const isBathFloor = gx >= 17 && gy <= 3;
      if (isBathFloor) {
        const checker = (gx + gy) % 2 === 0;
        drawIsoTile(
          ctx,
          gx,
          gy,
          checker ? '#E4ECE8' : '#CEDAD4',
          'rgba(95, 118, 110, 0.25)'
        );
      } else {
        const plankTone = (gx * 5 + gy * 3) % 5;
        const fills = ['#DCA972', '#D49E66', '#E0B17D', '#CE965E', '#D8A36D'];
        drawIsoTile(ctx, gx, gy, fills[plankTone], 'rgba(130, 82, 42, 0.2)');

        if ((gx + gy * 2) % 4 === 0) {
          const { sx, sy } = gridToScreen(gx, gy);
          ctx.fillStyle = 'rgba(116, 70, 34, 0.16)';
          ctx.fillRect(Math.round(sx - 5), Math.round(sy), 6, 1);
        }
      }
    }
  }

  // Floor slab cutaway rim
  const frontLeftTop = gridToScreen(0, GRID_ROWS);
  const frontBottom = gridToScreen(GRID_COLS, GRID_ROWS);
  const frontRightTop = gridToScreen(GRID_COLS, 0);

  ctx.beginPath();
  ctx.moveTo(frontLeftTop.sx, frontLeftTop.sy - hh);
  ctx.lineTo(frontBottom.sx, frontBottom.sy - hh);
  ctx.lineTo(frontBottom.sx, frontBottom.sy - hh + 12);
  ctx.lineTo(frontLeftTop.sx, frontLeftTop.sy - hh + 12);
  ctx.closePath();
  ctx.fillStyle = '#754E32';
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(frontBottom.sx, frontBottom.sy - hh);
  ctx.lineTo(frontRightTop.sx, frontRightTop.sy - hh);
  ctx.lineTo(frontRightTop.sx, frontRightTop.sy - hh + 12);
  ctx.lineTo(frontBottom.sx, frontBottom.sy - hh + 12);
  ctx.closePath();
  ctx.fillStyle = '#5B3B24';
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();

  // --- TWO CONNECTING STUDIO WALLS ---
  const wallH = 98;
  const corner = gridToScreen(0, 0);
  const leftEnd = gridToScreen(0, GRID_ROWS);
  const rightEnd = gridToScreen(GRID_COLS, 0);

  ctx.beginPath();
  ctx.moveTo(leftEnd.sx, leftEnd.sy - hh - wallH);
  ctx.lineTo(corner.sx, corner.sy - hh - wallH);
  ctx.lineTo(corner.sx, corner.sy - hh);
  ctx.lineTo(leftEnd.sx, leftEnd.sy - hh);
  ctx.closePath();
  ctx.fillStyle = '#EFE5D5';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(leftEnd.sx, leftEnd.sy - hh - 24);
  ctx.lineTo(corner.sx, corner.sy - hh - 24);
  ctx.lineTo(corner.sx, corner.sy - hh);
  ctx.lineTo(leftEnd.sx, leftEnd.sy - hh);
  ctx.closePath();
  ctx.fillStyle = '#B88656';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(corner.sx, corner.sy - hh - wallH);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh - wallH);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh);
  ctx.lineTo(corner.sx, corner.sy - hh);
  ctx.closePath();
  ctx.fillStyle = '#E4D8C6';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(corner.sx, corner.sy - hh - 24);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh - 24);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh);
  ctx.lineTo(corner.sx, corner.sy - hh);
  ctx.closePath();
  ctx.fillStyle = '#A37448';
  ctx.fill();

  ctx.strokeStyle = '#7C5432';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftEnd.sx, leftEnd.sy - hh - 24);
  ctx.lineTo(corner.sx, corner.sy - hh - 24);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh - 24);
  ctx.stroke();

  ctx.strokeStyle = '#6E492B';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(leftEnd.sx, leftEnd.sy - hh - wallH);
  ctx.lineTo(corner.sx, corner.sy - hh - wallH);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh - wallH);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(42, 26, 16, 0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(leftEnd.sx, leftEnd.sy - hh);
  ctx.lineTo(corner.sx, corner.sy - hh);
  ctx.lineTo(rightEnd.sx, rightEnd.sy - hh);
  ctx.stroke();

  // --- SUNLIT WINDOWS ---
  drawWallWindow(ctx, 2.4, 5.4, time);
  drawWallWindow(ctx, 8.4, 11.4, time);

  // --- FRAMED STUDIO ART ---
  drawLeftWallPainting(ctx, 13.2);
  drawRightWallPainting(ctx, 3.6);

  // Warm sunlight beams cast diagonally from windows
  ctx.save();
  ctx.fillStyle = 'rgba(255, 245, 205, 0.14)';
  for (const wy of [2.6, 8.6]) {
    const p1 = gridToScreen(0, wy);
    const p2 = gridToScreen(0, wy + 2.8);
    const p3 = gridToScreen(5.2, wy + 3.8);
    const p4 = gridToScreen(5.2, wy + 1);
    ctx.beginPath();
    ctx.moveTo(p1.sx, p1.sy - hh);
    ctx.lineTo(p2.sx, p2.sy - hh);
    ctx.lineTo(p3.sx, p3.sy - hh);
    ctx.lineTo(p4.sx, p4.sy - hh);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawWallWindow(
  ctx: CanvasRenderingContext2D,
  gyStart: number,
  gyEnd: number,
  time: number
) {
  const hh = TILE_H / 2;
  const a = gridToScreen(0, gyStart);
  const b = gridToScreen(0, gyEnd);

  const topOffset = 76;
  const botOffset = 32;

  ctx.beginPath();
  ctx.moveTo(b.sx, b.sy - hh - topOffset - 3);
  ctx.lineTo(a.sx, a.sy - hh - topOffset - 3);
  ctx.lineTo(a.sx, a.sy - hh - botOffset + 4);
  ctx.lineTo(b.sx, b.sy - hh - botOffset + 4);
  ctx.closePath();
  ctx.fillStyle = '#8C5E38';
  ctx.fill();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(b.sx + 3, b.sy - hh - topOffset + 1);
  ctx.lineTo(a.sx - 3, a.sy - hh - topOffset + 1);
  ctx.lineTo(a.sx - 3, a.sy - hh - botOffset - 1);
  ctx.lineTo(b.sx + 3, b.sy - hh - botOffset - 1);
  ctx.closePath();
  ctx.clip();

  const minX = Math.min(a.sx, b.sx);
  const minY = Math.min(a.sy, b.sy) - hh - topOffset;
  ctx.fillStyle = '#92CBEB';
  ctx.fillRect(minX - 6, minY - 12, 85, 80);

  ctx.fillStyle = '#BDE3F7';
  ctx.fillRect(minX - 6, minY + 18, 85, 35);

  const cloudDrift = ((time * 4 + gyStart * 8) % 64) - 14;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(Math.round(b.sx + cloudDrift), Math.round(b.sy - hh - topOffset + 10), 16, 4);
  ctx.fillRect(Math.round(b.sx + cloudDrift + 3), Math.round(b.sy - hh - topOffset + 7), 10, 3);

  const sway = Math.round(Math.sin(time * 1.4 + gyStart) * 1.5);
  ctx.fillStyle = '#4B8B5A';
  ctx.fillRect(Math.round(b.sx - 4), Math.round(b.sy - hh - botOffset - 14 + sway), 68, 24);
  ctx.fillStyle = '#68AD78';
  ctx.fillRect(Math.round(b.sx + 6), Math.round(b.sy - hh - botOffset - 19 - sway), 22, 10);
  ctx.fillStyle = '#84C792';
  ctx.fillRect(Math.round(b.sx + 32), Math.round(b.sy - hh - botOffset - 17 + sway), 16, 8);

  const midX = (a.sx + b.sx) / 2;
  const midY = (a.sy + b.sy) / 2 - hh;
  ctx.strokeStyle = '#7A502E';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(midX, midY - topOffset);
  ctx.lineTo(midX, midY - botOffset);
  ctx.moveTo(b.sx, b.sy - hh - (topOffset + botOffset) / 2);
  ctx.lineTo(a.sx, a.sy - hh - (topOffset + botOffset) / 2);
  ctx.stroke();

  ctx.restore();
}

function drawLeftWallPainting(ctx: CanvasRenderingContext2D, gy: number) {
  drawIsoRightQuad(ctx, 0.02, gy - 0.85, gy + 0.85, 38, 68, '#6E4A2E', OUTLINE);
  drawIsoRightQuad(ctx, 0.03, gy - 0.65, gy + 0.65, 42, 64, '#F7C98E');
  drawIsoRightQuad(ctx, 0.04, gy - 0.65, gy + 0.65, 42, 50, '#C96A4B');
  drawIsoRightQuad(ctx, 0.05, gy - 0.5, gy + 0.5, 42, 46, '#4B7E68');
}

function drawRightWallPainting(ctx: CanvasRenderingContext2D, gx: number) {
  drawIsoLeftQuad(ctx, gx - 0.95, gx + 0.95, 0.02, 38, 70, '#6E4A2E', OUTLINE);
  drawIsoLeftQuad(ctx, gx - 0.72, gx + 0.72, 0.03, 42, 65, '#EDF2EE');
  drawIsoLeftQuad(ctx, gx - 0.45, gx + 0.45, 0.04, 46, 60, '#4B7E68');
  drawIsoLeftQuad(ctx, gx - 0.2, gx + 0.2, 0.05, 50, 56, '#E08A44');
}

function drawChairIso(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  facing: FacingDir,
  seatColor: string,
  seatHi: string,
  seatDark: string
) {
  const base = isoPt(gx + 0.5, gy + 0.5, 0);
  // Subtle pedestal post
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(Math.round(base.x - 4), Math.round(base.y - 2), 8, 2);
  ctx.fillRect(Math.round(base.x - 1), Math.round(base.y - 7), 2, 6);

  // Beveled isometric seat cushion
  drawDetailedIsoBlock(ctx, gx, gy, 5, seatHi, seatColor, seatDark, '#D6DCE3', 1, 1, 0.24, 0.24, 4);

  // Angled isometric backrest positioned along the back edge matching chair facing
  if (facing === 'se') {
    // Facing +gx: backrest sits behind at gx + 0.22
    drawIsoRightQuad(ctx, gx + 0.22, gy + 0.24, gy + 0.76, 8, 18, seatColor, OUTLINE);
    drawIsoRightQuad(ctx, gx + 0.23, gy + 0.28, gy + 0.72, 16, 18, seatHi);
  } else if (facing === 'nw') {
    // Facing -gx: low-profile backrest sits behind at gx + 0.78
    drawIsoRightQuad(ctx, gx + 0.78, gy + 0.24, gy + 0.76, 7, 15, seatColor, OUTLINE);
    drawIsoRightQuad(ctx, gx + 0.77, gy + 0.28, gy + 0.72, 13, 15, seatHi);
  } else if (facing === 'sw') {
    // Facing +gy: backrest sits behind at gy + 0.22
    drawIsoLeftQuad(ctx, gx + 0.24, gx + 0.76, gy + 0.22, 8, 18, seatColor, OUTLINE);
    drawIsoLeftQuad(ctx, gx + 0.28, gx + 0.72, gy + 0.23, 16, 18, seatHi);
  } else {
    // Facing -gy: backrest sits behind at gy + 0.78
    drawIsoLeftQuad(ctx, gx + 0.24, gx + 0.76, gy + 0.78, 7, 15, seatColor, OUTLINE);
    drawIsoLeftQuad(ctx, gx + 0.28, gx + 0.72, gy + 0.77, 13, 15, seatHi);
  }
}

function drawMonitorIso(
  ctx: CanvasRenderingContext2D,
  gx0: number,
  gx1: number,
  gy: number,
  zBase: number,
  st: string | undefined,
  time: number
) {
  // Monitor stand post
  const mid = isoPt((gx0 + gx1) / 2, gy, zBase);
  ctx.fillStyle = '#2B313C';
  ctx.fillRect(Math.round(mid.x - 2), Math.round(mid.y - 5), 4, 5);

  // Angled isometric widescreen bezel (tilted parallel to desk front-left plane!)
  drawIsoLeftQuad(ctx, gx0, gx1, gy, zBase + 3, zBase + 15, '#2B313C', OUTLINE);
  // Subtle top bezel edge thickness
  drawQuad(
    ctx,
    [
      isoPt(gx0, gy - 0.06, zBase + 15),
      isoPt(gx1, gy - 0.06, zBase + 15),
      isoPt(gx1, gy, zBase + 15),
      isoPt(gx0, gy, zBase + 15),
    ],
    '#434C5E',
    OUTLINE
  );

  // Animated display screen inside angled bezel
  const sx0 = gx0 + 0.06;
  const sx1 = gx1 - 0.06;
  if (st === 'error') {
    const blink = Math.floor(time * 6) % 2 === 0;
    drawIsoLeftQuad(ctx, sx0, sx1, gy + 0.01, zBase + 4.5, zBase + 13.5, blink ? '#DC2626' : '#7F1D1D');
    drawIsoLeftQuad(ctx, (sx0 + sx1) / 2 - 0.04, (sx0 + sx1) / 2 + 0.04, gy + 0.02, zBase + 7, zBase + 12, '#FEF2F2');
  } else if (st === 'working' || st === 'recovering') {
    drawIsoLeftQuad(ctx, sx0, sx1, gy + 0.01, zBase + 4.5, zBase + 13.5, '#141E2B');
    const lineOff = (Math.floor(time * 5) % 3) * 1.5;
    drawIsoLeftQuad(
      ctx,
      sx0 + 0.05,
      sx1 - 0.12,
      gy + 0.02,
      zBase + 10.5 - lineOff,
      zBase + 11.8 - lineOff,
      st === 'recovering' ? '#A5B4FC' : '#6EE7B7'
    );
    drawIsoLeftQuad(ctx, sx0 + 0.05, sx1 - 0.06, gy + 0.02, zBase + 8, zBase + 9.2, '#FCD34D');
    drawIsoLeftQuad(ctx, sx0 + 0.05, sx1 - 0.18, gy + 0.02, zBase + 5.8, zBase + 7, '#93C5FD');
  } else if (st === 'completed') {
    drawIsoLeftQuad(ctx, sx0, sx1, gy + 0.01, zBase + 4.5, zBase + 13.5, '#064E3B');
    drawIsoLeftQuad(ctx, sx0 + 0.12, sx1 - 0.12, gy + 0.02, zBase + 7, zBase + 10.5, '#6EE7B7');
  } else {
    drawIsoLeftQuad(ctx, sx0, sx1, gy + 0.01, zBase + 4.5, zBase + 13.5, '#2A384A');
    drawIsoLeftQuad(ctx, sx0 + 0.1, sx1 - 0.15, gy + 0.02, zBase + 8.5, zBase + 9.8, '#64748B');
  }
}

function drawFurnitureItem(
  ctx: CanvasRenderingContext2D,
  item: FurnitureItem,
  time: number,
  env: EnvironmentAnimState,
  characters: SimCharacter[]
) {
  const pos = gridToScreen(item.x, item.y);
  const cx = Math.round(pos.sx);
  const cy = Math.round(pos.sy);

  switch (item.kind) {
    case 'rug': {
      const w = item.w ?? 4;
      const h = item.h ?? 3;
      const top = gridToScreen(item.x, item.y);
      const right = gridToScreen(item.x + w, item.y);
      const bottom = gridToScreen(item.x + w, item.y + h);
      const left = gridToScreen(item.x, item.y + h);
      const hh = TILE_H / 2;
      const isBossRug = item.id === 'boss_rug';
      ctx.beginPath();
      ctx.moveTo(top.sx, top.sy - hh);
      ctx.lineTo(right.sx, right.sy - hh);
      ctx.lineTo(bottom.sx, bottom.sy - hh);
      ctx.lineTo(left.sx, left.sy - hh);
      ctx.closePath();
      ctx.fillStyle = isBossRug ? '#9E4B3B' : '#C97859';
      ctx.fill();
      ctx.strokeStyle = isBossRug ? '#F4C97A' : '#F2DEC8';
      ctx.lineWidth = isBossRug ? 2 : 3;
      ctx.stroke();

      const mid = gridToScreen(item.x + w / 2, item.y + h / 2);
      ctx.fillStyle = isBossRug ? '#B8624D' : '#DF9E7E';
      ctx.beginPath();
      ctx.moveTo(mid.sx, mid.sy - 8);
      ctx.lineTo(mid.sx + 16, mid.sy);
      ctx.lineTo(mid.sx, mid.sy + 8);
      ctx.lineTo(mid.sx - 16, mid.sy);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'chair': {
      drawChairIso(ctx, item.x, item.y, item.facing ?? 'se', '#51606E', '#6D7E8F', '#36414B');
      break;
    }

    case 'boss_chair': {
      drawChairIso(ctx, item.x, item.y, 'se', '#7A3E32', '#9C5243', '#572B22');
      break;
    }

    case 'dining_chair': {
      drawChairIso(ctx, item.x, item.y, item.facing ?? 'ne', '#8C5E3A', '#AD784E', '#664328');
      break;
    }

    case 'boss_desk': {
      // Executive dark mahogany desk with angled side legs & brass trim
      const legL = isoPt(item.x + 0.14, item.y + 0.85, 0);
      const legR = isoPt(item.x + 0.85, item.y + 0.14, 0);
      ctx.fillStyle = '#3B2216';
      ctx.fillRect(Math.round(legL.x - 1), Math.round(legL.y - 12), 3, 12);
      ctx.fillRect(Math.round(legR.x - 1), Math.round(legR.y - 12), 3, 12);

      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        15,
        '#9E5838',
        '#7A4128',
        '#5E301C',
        '#C77B58',
        1,
        1,
        0.02,
        0.02
      );
      // Angled gold nameplate/trim on front-right desk apron
      drawIsoRightQuad(ctx, item.x + 0.98, item.y + 0.25, item.y + 0.75, 9, 12, '#F59E0B', OUTLINE);

      // Dual angled executive monitors
      const boss = characters.find((c) => !c.leaving && c.profile.isOrchestrator);
      const delegating =
        boss?.profile.lastDelegatedAt && Date.now() - boss.profile.lastDelegatedAt < 2400;
      drawMonitorIso(
        ctx,
        item.x + 0.12,
        item.x + 0.58,
        item.y + 0.45,
        15,
        delegating ? 'working' : 'working',
        time
      );
      // Brass executive lamp on corner
      const lamp = isoPt(item.x + 0.78, item.y + 0.24, 15);
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(Math.round(lamp.x - 2), Math.round(lamp.y - 7), 4, 7);
      ctx.fillStyle = '#FEF3C7';
      ctx.fillRect(Math.round(lamp.x - 3), Math.round(lamp.y - 9), 6, 3);
      break;
    }

    case 'desk': {
      const legL = isoPt(item.x + 0.14, item.y + 0.86, 0);
      const legR = isoPt(item.x + 0.86, item.y + 0.14, 0);
      const legB = isoPt(item.x + 0.86, item.y + 0.86, 0);
      ctx.fillStyle = '#52341C';
      ctx.fillRect(Math.round(legL.x - 1), Math.round(legL.y - 10), 3, 10);
      ctx.fillRect(Math.round(legR.x - 1), Math.round(legR.y - 10), 3, 10);
      ctx.fillRect(Math.round(legB.x - 1), Math.round(legB.y - 10), 3, 10);

      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        13,
        '#D89F68',
        '#B27946',
        '#8F5C32',
        '#EBC094',
        1,
        1,
        0.04,
        0.04
      );

      const assigned = characters.find(
        (c) => !c.leaving && c.profile.assignedDeskId === item.deskId
      );
      const st = assigned?.profile.status;

      // Angled isometric PC tower on back-right corner of desk
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.68,
        item.y + 0.1,
        11,
        '#4B5563',
        '#374151',
        '#1F2937',
        '#6B7280',
        0.26,
        0.32,
        0,
        0,
        13
      );
      const ledPt = isoPt(item.x + 0.78, item.y + 0.42, 21);
      ctx.fillStyle = st === 'error' ? '#EF4444' : '#4ADE80';
      ctx.fillRect(Math.round(ledPt.x), Math.round(ledPt.y), 2, 2);

      // Angled isometric keyboard aligned for employee sitting at (x - 1, y) facing 'se'
      drawQuad(
        ctx,
        [
          isoPt(item.x + 0.16, item.y + 0.26, 13.5),
          isoPt(item.x + 0.34, item.y + 0.26, 13.5),
          isoPt(item.x + 0.34, item.y + 0.64, 13.5),
          isoPt(item.x + 0.16, item.y + 0.64, 13.5),
        ],
        '#F3F4F6',
        '#3B424E'
      );

      // Angled widescreen monitor matching Orchestrator desk angle
      drawMonitorIso(ctx, item.x + 0.24, item.x + 0.72, item.y + 0.54, 13, st, time);
      break;
    }

    case 'bookshelf': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        38,
        '#B27C4E',
        '#8C5D36',
        '#6E4627',
        '#CFA072',
        1,
        1,
        0.08,
        0.08
      );
      // Angled book rows on the front-left face (for back-right wall) or front-right face (for left wall)
      const colors = ['#D97706', '#4B7E68', '#C96A4B', '#4D6B99', '#EDE0C8'];
      const onRightFace = item.x <= 2;
      for (let row = 0; row < 3; row++) {
        const z0 = 6 + row * 10;
        const z1 = z0 + 7;
        if (onRightFace) {
          drawIsoRightQuad(ctx, item.x + 0.92, item.y + 0.16, item.y + 0.84, z0, z1, '#382213');
          for (let b = 0; b < 5; b++) {
            const g0 = item.y + 0.18 + b * 0.13;
            drawIsoRightQuad(
              ctx,
              item.x + 0.93,
              g0,
              g0 + 0.1,
              z0,
              z1 - (b % 2),
              colors[(row + b + item.x) % colors.length]
            );
          }
        } else {
          drawIsoLeftQuad(ctx, item.x + 0.16, item.x + 0.84, item.y + 0.92, z0, z1, '#382213');
          for (let b = 0; b < 5; b++) {
            const g0 = item.x + 0.18 + b * 0.13;
            drawIsoLeftQuad(
              ctx,
              g0,
              g0 + 0.1,
              item.y + 0.93,
              z0,
              z1 - (b % 2),
              colors[(row + b + item.x) % colors.length]
            );
          }
        }
      }
      break;
    }

    case 'cabinet': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        20,
        '#D4C0AA',
        '#B39C84',
        '#917B64',
        '#EDE0D1',
        1,
        1,
        0.08,
        0.08
      );
      // Angled drawer seams
      drawIsoLeftQuad(ctx, item.x + 0.18, item.x + 0.82, item.y + 0.93, 12, 13.5, '#5C4B3E');
      drawIsoLeftQuad(ctx, item.x + 0.18, item.x + 0.82, item.y + 0.93, 5, 6.5, '#5C4B3E');
      break;
    }

    case 'coffee_counter': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        20,
        '#E2D2BF',
        '#A67B52',
        '#855F3D',
        '#F4E9DC',
        1,
        1,
        0.06,
        0.06
      );
      // Angled isometric espresso machine body
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.22,
        item.y + 0.22,
        15,
        '#4B5563',
        '#3A404A',
        '#252A32',
        '#6B7280',
        0.56,
        0.52,
        0,
        0,
        20
      );
      drawIsoLeftQuad(ctx, item.x + 0.34, item.x + 0.64, item.y + 0.75, 22, 29, '#D97706');
      const steamPt = isoPt(item.x + 0.5, item.y + 0.5, 36);
      if (env.coffeeBrewing || Math.floor(time * 2) % 3 === 0) {
        const sOff = Math.floor(time * 4) % 4;
        ctx.fillStyle = 'rgba(255, 252, 245, 0.85)';
        ctx.fillRect(Math.round(steamPt.x - 2), Math.round(steamPt.y - sOff), 2, 2);
        ctx.fillRect(Math.round(steamPt.x + 1), Math.round(steamPt.y - 3 - sOff), 2, 2);
      }
      break;
    }

    case 'microwave_counter': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        20,
        '#E2D2BF',
        '#A67B52',
        '#855F3D',
        '#F4E9DC',
        1,
        1,
        0.06,
        0.06
      );
      // Angled isometric microwave chassis
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.16,
        item.y + 0.22,
        11,
        '#F1F5F9',
        '#E2E8F0',
        '#94A3B8',
        '#FFFFFF',
        0.68,
        0.54,
        0,
        0,
        20
      );
      if (env.microwaveOpen) {
        drawIsoLeftQuad(ctx, item.x + 0.22, item.x + 0.62, item.y + 0.77, 22, 29, '#FEF3C7');
        // Swung-open isometric door wing
        drawIsoRightQuad(ctx, item.x + 0.14, item.y + 0.76, item.y + 1.08, 21, 30, '#CBD5E1', OUTLINE);
      } else {
        drawIsoLeftQuad(
          ctx,
          item.x + 0.22,
          item.x + 0.62,
          item.y + 0.77,
          22,
          29,
          env.microwaveHeating ? '#F59E0B' : '#334155'
        );
      }
      drawIsoLeftQuad(ctx, item.x + 0.68, item.x + 0.78, item.y + 0.77, 22, 29, '#475569');
      break;
    }

    case 'fridge': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        42,
        '#F8FAFC',
        '#D5DFEA',
        '#AEBCCE',
        '#FFFFFF',
        1,
        1,
        0.06,
        0.06
      );
      // Angled freezer seam & handles along front-left face
      drawIsoLeftQuad(ctx, item.x + 0.08, item.x + 0.92, item.y + 0.95, 28, 29, '#64748B');
      drawIsoLeftQuad(ctx, item.x + 0.18, item.x + 0.25, item.y + 0.95, 31, 37, '#64748B');
      drawIsoLeftQuad(ctx, item.x + 0.18, item.x + 0.25, item.y + 0.95, 14, 24, '#64748B');
      if (env.fridgeOpen) {
        drawIsoLeftQuad(ctx, item.x + 0.14, item.x + 0.84, item.y + 0.96, 6, 26, '#FEF9C3');
        drawIsoRightQuad(ctx, item.x + 0.06, item.y + 0.94, item.y + 1.38, 4, 34, '#E2E8F0', OUTLINE);
      }
      break;
    }

    case 'water_dispenser': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        21,
        '#FFFFFF',
        '#DCE4ED',
        '#B6C3D1',
        '#FFFFFF',
        1,
        1,
        0.16,
        0.16
      );
      // Angled isometric water jug on top
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.28,
        item.y + 0.28,
        13,
        '#93C5FD',
        '#60A5FA',
        '#3B82F6',
        '#DBEAFE',
        0.44,
        0.44,
        0,
        0,
        21
      );
      drawIsoLeftQuad(ctx, item.x + 0.3, item.x + 0.42, item.y + 0.85, 13, 16, '#EF4444');
      drawIsoLeftQuad(ctx, item.x + 0.56, item.x + 0.68, item.y + 0.85, 13, 16, '#3B82F6');
      break;
    }

    case 'dining_table': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        14,
        '#D89F68',
        '#B27946',
        '#8F5C32',
        '#EBC094',
        1,
        1,
        0.04,
        0.04
      );
      // Warm place-mat & meal plate on table when anyone is eating
      const someoneEating = characters.some(
        (c) => !c.leaving && c.fsmState === 'EATING' && Math.abs(c.gy - item.y) < 0.75
      );
      drawQuad(
        ctx,
        [
          isoPt(item.x + 0.24, item.y + 0.3, 14.5),
          isoPt(item.x + 0.58, item.y + 0.3, 14.5),
          isoPt(item.x + 0.58, item.y + 0.65, 14.5),
          isoPt(item.x + 0.24, item.y + 0.65, 14.5),
        ],
        '#FAF3E8'
      );
      if (someoneEating) {
        const platePt = isoPt(item.x + 0.42, item.y + 0.48, 15);
        ctx.fillStyle = '#E08A44';
        ctx.fillRect(Math.round(platePt.x - 3), Math.round(platePt.y - 2), 5, 3);
        ctx.fillStyle = '#4ADE80';
        ctx.fillRect(Math.round(platePt.x - 1), Math.round(platePt.y - 3), 2, 2);
      }
      break;
    }

    case 'sofa': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        10,
        '#648F7B',
        '#4A705E',
        '#385748',
        '#82B09B',
        1,
        1,
        0.06,
        0.06
      );
      // Angled isometric sofa backrest slab along back edge of tile
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.06,
        item.y + 0.06,
        11,
        '#73A18C',
        '#517A67',
        '#385748',
        '#95C2AD',
        0.88,
        0.24,
        0,
        0,
        10
      );
      // Angled pillow
      drawQuad(
        ctx,
        [
          isoPt(item.x + 0.22, item.y + 0.32, 12),
          isoPt(item.x + 0.5, item.y + 0.32, 12),
          isoPt(item.x + 0.5, item.y + 0.52, 10.5),
          isoPt(item.x + 0.22, item.y + 0.52, 10.5),
        ],
        '#E6B89C',
        OUTLINE
      );
      break;
    }

    case 'lounge_chair': {
      drawChairIso(ctx, item.x, item.y, item.facing ?? 'se', '#4A705E', '#73A18C', '#385748');
      break;
    }

    case 'tv_stand': {
      // Cozy walnut TV console table spanning 2 tiles in front of the lounge seats
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        9,
        '#8C5D36',
        '#6E4627',
        '#52341C',
        '#B27C4E',
        2,
        1,
        0.1,
        0.16
      );
      // Center TV pedestal post
      drawDetailedIsoBlock(
        ctx,
        item.x + 0.86,
        item.y + 0.36,
        5,
        '#374151',
        '#1F2937',
        '#111827',
        '#4B5563',
        0.28,
        0.22,
        0,
        0,
        9
      );

      // Subtle animated screen-glow projecting back toward the 6 seated lounge viewers
      const watchingTV = characters.some(
        (c) => !c.leaving && c.targetSpot?.type === 'sofa' && (c.fsmState === 'SITTING' || c.fsmState === 'DRINKING')
      );
      if (watchingTV) {
        const glowPulse = 0.12 + 0.06 * Math.sin(time * 4.5);
        const glowColor =
          Math.floor(time * 0.8) % 2 === 0
            ? `rgba(125, 211, 252, ${glowPulse})`
            : `rgba(253, 224, 71, ${glowPulse})`;
        drawQuad(
          ctx,
          [
            isoPt(item.x + 0.2, item.y + 0.45, 25),
            isoPt(item.x + 1.8, item.y + 0.45, 25),
            isoPt(item.x + 1.95, item.y - 0.35, 16),
            isoPt(item.x + 0.05, item.y - 0.35, 16),
          ],
          glowColor
        );
      }

      // Rear-view flat-screen TV casing facing the viewer (front-left plane along +gx)
      drawIsoLeftQuad(ctx, item.x + 0.18, item.x + 1.82, item.y + 0.48, 12, 27, '#222730', OUTLINE);
      // Slim top bezel thickness edge
      drawQuad(
        ctx,
        [
          isoPt(item.x + 0.18, item.y + 0.41, 27),
          isoPt(item.x + 1.82, item.y + 0.41, 27),
          isoPt(item.x + 1.82, item.y + 0.48, 27),
          isoPt(item.x + 0.18, item.y + 0.48, 27),
        ],
        '#3B4250',
        OUTLINE
      );
      // Rear VESA mount plate & cooling vents
      drawIsoLeftQuad(ctx, item.x + 0.68, item.x + 1.32, item.y + 0.49, 15, 23, '#161A21', '#3B4250');
      drawIsoLeftQuad(ctx, item.x + 0.35, item.x + 0.56, item.y + 0.49, 21, 22, '#11141A');
      drawIsoLeftQuad(ctx, item.x + 1.44, item.x + 1.65, item.y + 0.49, 21, 22, '#11141A');
      // Rear power LED indicator
      const ledPt = isoPt(item.x + 1.65, item.y + 0.5, 14);
      ctx.fillStyle = watchingTV ? '#4ADE80' : '#F59E0B';
      ctx.fillRect(Math.round(ledPt.x), Math.round(ledPt.y), 2, 2);
      break;
    }

    case 'coffee_table': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        8,
        '#C48E5C',
        '#9A6B40',
        '#7A522E',
        '#DFB287',
        1,
        1,
        0.16,
        0.16
      );
      const mug = isoPt(item.x + 0.5, item.y + 0.5, 9);
      ctx.fillStyle = '#FFF9EE';
      ctx.fillRect(Math.round(mug.x - 2), Math.round(mug.y - 3), 3, 3);
      break;
    }

    case 'speaker': {
      // Walnut studio hi-fi floor speaker with pulsing woofer, EQ bars & floating music notes
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        28,
        '#B27C4E',
        '#8C5D36',
        '#6E4627',
        '#CFA072',
        1,
        1,
        0.16,
        0.16
      );
      // Dark acoustic grille on front-left (+gx) face
      drawIsoLeftQuad(ctx, item.x + 0.24, item.x + 0.76, item.y + 0.85, 4, 25, '#252A32', OUTLINE);

      // Pulsing speaker woofer cone
      const beat = Math.floor(time * 6) % 2;
      const wooferInset = beat === 0 ? 0.34 : 0.31;
      drawIsoLeftQuad(
        ctx,
        item.x + wooferInset,
        item.x + 1 - wooferInset,
        item.y + 0.86,
        7,
        15,
        beat === 0 ? '#4B5563' : '#64748B',
        '#111827'
      );
      // Tweeter cone
      drawIsoLeftQuad(ctx, item.x + 0.42, item.x + 0.58, item.y + 0.86, 18, 22, '#D97706');

      // Animated equalizer bars on front-right side
      const eq1 = 4 + (Math.floor(time * 9) % 5);
      const eq2 = 4 + (Math.floor(time * 7 + 2) % 5);
      drawIsoRightQuad(ctx, item.x + 0.85, item.y + 0.3, item.y + 0.42, 4, 4 + eq1, '#22C55E');
      drawIsoRightQuad(ctx, item.x + 0.85, item.y + 0.52, item.y + 0.64, 4, 4 + eq2, '#F59E0B');

      // Animated floating music notes rising above speaker
      const topPt = isoPt(item.x + 0.5, item.y + 0.5, 32);
      ctx.save();
      ctx.font = 'bold 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      for (let i = 0; i < 2; i++) {
        const phase = (time * 0.75 + i * 0.5) % 1;
        const noteX = Math.round(topPt.x + Math.sin(time * 3 + i * 2.5) * 6 + (i === 0 ? -4 : 5));
        const noteY = Math.round(topPt.y - phase * 24);
        ctx.globalAlpha = Math.max(0, 1 - phase * 0.9);
        ctx.fillStyle = OUTLINE;
        ctx.fillText(i === 0 ? '♪' : '♫', noteX + 1, noteY + 1);
        ctx.fillStyle = i === 0 ? '#FDE047' : '#FDBA74';
        ctx.fillText(i === 0 ? '♪' : '♫', noteX, noteY);
      }
      ctx.restore();
      break;
    }

    case 'plant': {
      // Tapered trapezoid isometric terracotta pot!
      drawIsoTaperedBlock(ctx, item.x, item.y, 12, '#DF805B', '#C4633F', '#9A482A', 0.3, 0.18);
      // Lush rounded canopy above pot
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(cx - 10, cy - 26, 20, 12);
      ctx.fillRect(cx - 7, cy - 32, 14, 18);
      ctx.fillStyle = '#3E7B56';
      ctx.fillRect(cx - 9, cy - 25, 18, 10);
      ctx.fillStyle = '#58A375';
      ctx.fillRect(cx - 6, cy - 30, 12, 9);
      ctx.fillStyle = '#7BC496';
      ctx.fillRect(cx - 4, cy - 31, 6, 4);
      break;
    }

    case 'trash': {
      // Tapered trapezoid isometric wastebasket!
      drawIsoTaperedBlock(ctx, item.x, item.y, 14, '#94A3B8', '#64748B', '#475569', 0.34, 0.24);
      break;
    }

    case 'bathroom_wall': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        56,
        '#ECE4D8',
        '#D9CEBF',
        '#C2B5A3',
        '#F7F2EA',
        1,
        1,
        0.02,
        0.02
      );
      break;
    }

    case 'bathroom_door': {
      const occupied = env.bathroomOccupiedBy !== null;
      // Overhead bathroom wall lintel matching 56px wall height
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        10,
        '#ECE4D8',
        '#D9CEBF',
        '#C2B5A3',
        '#F7F2EA',
        1,
        1,
        0.02,
        0.02,
        46
      );
      // Front-facing visible doorframe & occupied indicator along +gx wall (gy = 3.98)
      drawIsoLeftQuad(ctx, item.x + 0.06, item.x + 0.94, item.y + 0.97, 45, 51, '#7A5438', OUTLINE);
      const ind = isoPt(item.x + 0.5, item.y + 0.98, 48);
      ctx.fillStyle = occupied ? '#EF4444' : '#22C55E';
      ctx.fillRect(Math.round(ind.x - 2), Math.round(ind.y - 1), 5, 3);

      if (env.bathroomDoorOpen) {
        // Swung-open door leaf into the studio floor
        drawIsoRightQuad(ctx, item.x + 0.08, item.y + 0.96, item.y + 1.65, 0, 45, '#AD7D54', OUTLINE);
      } else {
        // Closed front-facing wooden door with frosted window & brass handle
        drawIsoLeftQuad(ctx, item.x + 0.08, item.x + 0.92, item.y + 0.95, 0, 45, '#9C6F49', OUTLINE);
        drawIsoLeftQuad(ctx, item.x + 0.22, item.x + 0.78, item.y + 0.96, 25, 41, '#D8E6E1', '#6E4A2E');
        drawIsoLeftQuad(ctx, item.x + 0.22, item.x + 0.78, item.y + 0.96, 6, 20, '#BF8F64');
        const knob = isoPt(item.x + 0.78, item.y + 0.97, 21);
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(Math.round(knob.x - 1), Math.round(knob.y - 1), 3, 3);
      }
      break;
    }

    case 'bathroom_fixture': {
      drawDetailedIsoBlock(
        ctx,
        item.x,
        item.y,
        16,
        '#FFFFFF',
        '#E2E8F0',
        '#CBD5E1',
        '#FFFFFF',
        1,
        1,
        0.16,
        0.16
      );
      drawIsoLeftQuad(ctx, item.x + 0.35, item.x + 0.65, item.y + 0.85, 16, 21, '#94A3B8');
      break;
    }
  }
}

function drawDelegationArcs(
  ctx: CanvasRenderingContext2D,
  characters: SimCharacter[],
  time: number
) {
  const boss = characters.find((c) => !c.leaving && c.profile.isOrchestrator);
  if (!boss) return;

  const now = Date.now();
  const origin = isoPt(BOSS_STATION.deskTile.x + 0.5, BOSS_STATION.deskTile.y + 0.5, 24);

  for (const emp of characters) {
    if (emp.leaving || emp.profile.isOrchestrator) continue;
    if (!emp.profile.taskStartTime || now - emp.profile.taskStartTime > 2600) continue;

    const target = isoPt(emp.gx + 0.5, emp.gy + 0.5, 22);
    const progress = ((now - emp.profile.taskStartTime) / 2600) % 1;

    // Subtle dotted amber arc from Boss corner desk to employee
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -time * 24;
    ctx.beginPath();
    const ctrlX = (origin.x + target.x) / 2;
    const ctrlY = Math.min(origin.y, target.y) - 34;
    ctx.moveTo(origin.x, origin.y);
    ctx.quadraticCurveTo(ctrlX, ctrlY, target.x, target.y);
    ctx.stroke();

    // Moving golden task packet dot along curve
    const t = progress;
    const pxX = (1 - t) * (1 - t) * origin.x + 2 * (1 - t) * t * ctrlX + t * t * target.x;
    const pxY = (1 - t) * (1 - t) * origin.y + 2 * (1 - t) * t * ctrlY + t * t * target.y;
    ctx.setLineDash([]);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(Math.round(pxX - 3), Math.round(pxY - 3), 6, 6);
    ctx.fillStyle = '#FDE047';
    ctx.fillRect(Math.round(pxX - 2), Math.round(pxY - 2), 4, 4);
    ctx.restore();
  }
}

export function renderOfficeScene(
  ctx: CanvasRenderingContext2D,
  characters: SimCharacter[],
  env: EnvironmentAnimState,
  time: number,
  selectedId: string | null,
  hoveredId: string | null
) {
  ctx.imageSmoothingEnabled = false;
  drawFloorAndWalls(ctx, time);

  const queue: Renderable[] = [];
  const now = Date.now();

  for (const item of FURNITURE_ITEMS) {
    const baseDepth =
      item.kind === 'rug'
        ? -100
        : item.kind === 'tv_stand'
          ? item.x + 0.5 + item.y
          : item.kind === 'chair' ||
              item.kind === 'boss_chair' ||
              item.kind === 'dining_chair' ||
              item.kind === 'sofa' ||
              item.kind === 'lounge_chair'
            ? item.x + item.y - 0.12
            : item.x + item.y;

    queue.push({
      depth: baseDepth,
      draw: () => drawFurnitureItem(ctx, item, time, env, characters),
    });
  }

  for (const char of characters) {
    const isAtDesk =
      (char.profile.isOrchestrator &&
        Math.abs(char.gx - BOSS_STATION.chairTile.x) < 0.3 &&
        Math.abs(char.gy - BOSS_STATION.chairTile.y) < 0.3) ||
      DESK_STATIONS.some(
        (d) =>
          Math.abs(char.gx - d.chairTile.x) < 0.3 &&
          Math.abs(char.gy - d.chairTile.y) < 0.3
      );
    const depth = char.gx + char.gy + (isAtDesk ? 0.05 : 0.15);
    const isDelegating = Boolean(
      char.profile.isOrchestrator &&
        char.profile.lastDelegatedAt &&
        now - char.profile.lastDelegatedAt < 2600
    );
    const isChatting = Boolean(
      char.profile.isOrchestrator &&
        (char.profile.currentTask || '').toLowerCase().startsWith('chatting')
    );

    queue.push({
      depth,
      draw: () => {
        const { sx, sy } = gridToScreen(char.gx, char.gy);
        drawChibiCharacter({
          ctx,
          sx,
          sy,
          appearance: char.appearance,
          fsmState: char.fsmState,
          taskStatus: char.profile.status,
          facing: char.facing,
          animTime: char.animTime,
          selected: char.id === selectedId,
          hovered: char.id === hoveredId,
          label: char.profile.profileName,
          isOrchestrator: char.profile.isOrchestrator,
          isDelegating,
          isTalking: char.isTalkingInPlaySpot,
          isChatting,
          opacity: char.opacity,
        });
      },
    });
  }

  queue.sort((a, b) => a.depth - b.depth);
  for (const entry of queue) {
    entry.draw();
  }

  drawDelegationArcs(ctx, characters, time);
}
