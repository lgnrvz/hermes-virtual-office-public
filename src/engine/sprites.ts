import type { CharacterFSMState, TaskStatus } from '../types/hermes';
import type { FacingDir } from './officeLayout';

export interface ChibiAppearance {
  skin: string;
  skinHighlight: string;
  skinShadow: string;
  hair: string;
  hairHighlight: string;
  hairShadow: string;
  hairStyle: 'bob' | 'spiky' | 'ponytail' | 'parted' | 'curly' | 'bun';
  shirt: string;
  shirtHighlight: string;
  shirtShadow: string;
  pants: string;
  pantsShadow: string;
  accessory: 'none' | 'glasses' | 'headset' | 'beanie' | 'scarf' | 'cap';
  accessoryColor: string;
}

const OUTLINE = '#2A1C14';

const SKIN_TONES = [
  { hi: '#FFE8D4', skin: '#FAD2B4', shadow: '#D99E79' },
  { hi: '#FAD4B4', skin: '#EEBA90', shadow: '#C8895E' },
  { hi: '#E6AF87', skin: '#D4946B', shadow: '#AA6B46' },
  { hi: '#BC825C', skin: '#A36844', shadow: '#7A492C' },
  { hi: '#FFF0E2', skin: '#FFE0C4', shadow: '#DCB08D' },
];

const HAIR_COLORS = [
  { hi: '#6B4C3B', hair: '#452E24', shadow: '#2C1C15' },
  { hi: '#AC7245', hair: '#804D29', shadow: '#583218' },
  { hi: '#F6CA7E', hair: '#DDA14B', shadow: '#B0772A' },
  { hi: '#DE7360', hair: '#B84A39', shadow: '#873124' },
  { hi: '#4A5468', hair: '#2A303D', shadow: '#181C24' },
  { hi: '#8C9CC4', hair: '#5E6E94', shadow: '#3E4A68' },
  { hi: '#75AD9D', hair: '#4A7F70', shadow: '#2F574C' },
];

const SHIRT_COLORS = [
  { hi: '#DE8264', shirt: '#C96A4B', shadow: '#96472E' },
  { hi: '#679C85', shirt: '#4B7E68', shadow: '#325948' },
  { hi: '#6A89BA', shirt: '#4D6B99', shadow: '#344A6E' },
  { hi: '#E8AD54', shirt: '#D4943A', shadow: '#9E6A20' },
  { hi: '#9C78A3', shirt: '#7C5A82', shadow: '#553B59' },
  { hi: '#EE957C', shirt: '#E07A5F', shadow: '#AD533B' },
  { hi: '#57778C', shirt: '#3D5A6C', shadow: '#263B47' },
  { hi: '#AB895D', shirt: '#8C6D46', shadow: '#614A2D' },
];

const PANTS_COLORS = [
  { main: '#384050', shadow: '#232934' },
  { main: '#4A5668', shadow: '#303947' },
  { main: '#57463B', shadow: '#3B2E26' },
  { main: '#37524E', shadow: '#233633' },
  { main: '#5E564F', shadow: '#403A35' },
];

const ACCESSORY_COLORS = ['#E8B94B', '#D95B55', '#4E98AD', '#5D8760', '#4A3C35'];
const HAIR_STYLES: ChibiAppearance['hairStyle'][] = [
  'bob',
  'spiky',
  'ponytail',
  'parted',
  'curly',
  'bun',
];
const ACCESSORIES: ChibiAppearance['accessory'][] = [
  'none',
  'glasses',
  'headset',
  'beanie',
  'scarf',
  'cap',
];

export function generateAppearance(seed: number): ChibiAppearance {
  const skin = SKIN_TONES[seed % SKIN_TONES.length];
  const hair = HAIR_COLORS[(seed >> 3) % HAIR_COLORS.length];
  const shirt = SHIRT_COLORS[(seed >> 6) % SHIRT_COLORS.length];
  const pants = PANTS_COLORS[(seed >> 9) % PANTS_COLORS.length];
  const hairStyle = HAIR_STYLES[(seed >> 12) % HAIR_STYLES.length];
  const accessory = ACCESSORIES[(seed >> 15) % ACCESSORIES.length];
  const accessoryColor = ACCESSORY_COLORS[(seed >> 18) % ACCESSORY_COLORS.length];

  return {
    skin: skin.skin,
    skinHighlight: skin.hi,
    skinShadow: skin.shadow,
    hair: hair.hair,
    hairHighlight: hair.hi,
    hairShadow: hair.shadow,
    hairStyle,
    shirt: shirt.shirt,
    shirtHighlight: shirt.hi,
    shirtShadow: shirt.shadow,
    pants: pants.main,
    pantsShadow: pants.shadow,
    accessory,
    accessoryColor,
  };
}

function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export interface DrawChibiParams {
  ctx: CanvasRenderingContext2D;
  sx: number;
  sy: number;
  appearance: ChibiAppearance;
  fsmState: CharacterFSMState;
  taskStatus: TaskStatus;
  facing: FacingDir;
  animTime: number;
  selected: boolean;
  hovered: boolean;
  label: string;
  isOrchestrator?: boolean;
  isDelegating?: boolean;
  isTalking?: boolean;
  isChatting?: boolean;
  opacity?: number;
}

export function drawChibiCharacter(params: DrawChibiParams) {
  const {
    ctx,
    sx,
    sy,
    appearance: app,
    fsmState,
    taskStatus,
    facing,
    animTime,
    selected,
    hovered,
    isOrchestrator = false,
    isDelegating = false,
    isTalking = false,
    isChatting = false,
    opacity = 1,
  } = params;

  ctx.save();
  ctx.globalAlpha = opacity;

  const isMoving = fsmState === 'WALKING' || fsmState === 'LEAVING';
  const isSitting =
    fsmState === 'WORKING' ||
    fsmState === 'ERROR' ||
    fsmState === 'RECOVERING' ||
    fsmState === 'SITTING' ||
    fsmState === 'EATING' ||
    (fsmState === 'IDLE' && (taskStatus === 'paused' || taskStatus === 'waiting'));
  const isTyping = fsmState === 'WORKING' || fsmState === 'RECOVERING';
  const isCelebrating = fsmState === 'CELEBRATING';
  const isSleeping =
    fsmState === 'SITTING' && !isTalking && Math.floor(animTime / 4) % 3 === 2;

  const walkCycle = Math.sin(animTime * 11);
  const bobY = isMoving
    ? Math.abs(Math.round(walkCycle * 2))
    : isCelebrating
      ? Math.abs(Math.round(Math.sin(animTime * 10) * 4))
      : Math.round(Math.sin(animTime * 2.6) * 0.7);

  const sitOffset = isSitting ? 3 : 0;
  const cx = Math.round(sx);
  const cy = Math.round(sy - bobY + sitOffset);

  // Soft elliptical pixel floor shadow
  ctx.fillStyle = 'rgba(34, 21, 13, 0.28)';
  ctx.fillRect(cx - 8, Math.round(sy) - 1, 16, 4);
  ctx.fillRect(cx - 6, Math.round(sy) - 2, 12, 6);

  // Selection / Hover highlight
  if (selected || hovered) {
    ctx.strokeStyle = selected ? '#F59E0B' : '#FFF7ED';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(cx, Math.round(sy) + 1, 11, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const facingRight = facing === 'se' || facing === 'ne';
  const isSideProfile = facing === 'ne' || facing === 'nw';
  const collarShift = isSideProfile ? (facingRight ? 2 : -2) : 0;

  // --- LEGS & ROUNDED SHOES (Outlined 16-bit silhouette) ---
  if (isSitting) {
    px(ctx, cx - 5, cy - 6, 4, 4, OUTLINE);
    px(ctx, cx + 1, cy - 6, 4, 4, OUTLINE);
    px(ctx, cx - 4, cy - 5, 3, 3, app.pants);
    px(ctx, cx + 1, cy - 5, 3, 3, app.pantsShadow);
    px(ctx, cx - 5, cy - 2, 4, 2, '#3B281E');
    px(ctx, cx + 1, cy - 2, 4, 2, '#2B1D15');
  } else {
    const lStep = isMoving ? Math.round(walkCycle * 2) : 0;
    const rStep = isMoving ? -lStep : 0;

    // Left leg + shoe
    px(ctx, cx - 5, cy - 8 + lStep, 5, 8, OUTLINE);
    px(ctx, cx - 4, cy - 7 + lStep, 3, 5, app.pants);
    px(ctx, cx - 4, cy - 3 + lStep, 3, 2, '#4A3428');
    px(ctx, cx - 4, cy - 2 + lStep, 2, 1, '#705242'); // shoe highlight

    // Right leg + shoe
    px(ctx, cx, cy - 8 + rStep, 5, 8, OUTLINE);
    px(ctx, cx + 1, cy - 7 + rStep, 3, 5, app.pantsShadow);
    px(ctx, cx + 1, cy - 3 + rStep, 3, 2, '#38261D');
  }

  // --- TORSO / SHIRT WITH SHADING RAMP & SIDE-TURNED COLLAR ---
  const torsoMain = isOrchestrator ? '#382B26' : app.shirt;
  const torsoHi = isOrchestrator ? '#57433B' : app.shirtHighlight;
  const torsoShadow = isOrchestrator ? '#241B17' : app.shirtShadow;
  // Rounded outlined torso
  px(ctx, cx - 7, cy - 17, 14, 11, OUTLINE);
  px(ctx, cx - 6, cy - 18, 12, 12, OUTLINE);
  px(ctx, cx - 6, cy - 17, 12, 9, torsoMain);
  px(ctx, cx - 5, cy - 17, 10, 2, torsoHi);
  px(ctx, facingRight ? cx - 6 : cx + 3, cy - 16, 3, 8, torsoShadow);
  px(ctx, cx - 6, cy - 9, 12, 1, torsoShadow);

  // Shirt collar stays visible in side profile too (shifted toward facing side)
  px(ctx, cx - 2 + collarShift, cy - 17, 4, 2, '#FAF3E8');
  if (isOrchestrator) {
    // Gold executive tie
    px(ctx, cx - 1 + collarShift, cy - 15, 2, 5, '#F59E0B');
  } else {
    px(ctx, cx - 1 + collarShift, cy - 15, 2, 1, app.skinShadow);
  }

  // Scarf accessory
  if (app.accessory === 'scarf' && !isOrchestrator) {
    px(ctx, cx - 6, cy - 17, 12, 3, app.accessoryColor);
    px(ctx, cx + (facingRight ? -4 : 1), cy - 14, 3, 4, app.accessoryColor);
  }

  // --- ARMS & HANDS ---
  const armSwing = isMoving ? Math.round(walkCycle * 2) : 0;
  const typeArm = isTyping ? (Math.floor(animTime * 11) % 2 === 0 ? -1 : 1) : 0;
  if (isCelebrating) {
    px(ctx, cx - 9, cy - 23, 3, 8, OUTLINE);
    px(ctx, cx + 6, cy - 23, 3, 8, OUTLINE);
    px(ctx, cx - 8, cy - 21, 2, 5, torsoMain);
    px(ctx, cx + 6, cy - 21, 2, 5, torsoMain);
    px(ctx, cx - 8, cy - 23, 2, 2, app.skin);
    px(ctx, cx + 6, cy - 23, 2, 2, app.skin);
  } else if (isDelegating) {
    // Boss extends right arm gesturing to employees while delegating
    px(ctx, cx - 9, cy - 16, 3, 8, OUTLINE);
    px(ctx, cx - 8, cy - 15, 2, 5, torsoMain);
    px(ctx, cx + 6, cy - 20, 4, 6, OUTLINE);
    px(ctx, cx + 6, cy - 19, 3, 4, torsoMain);
    px(ctx, cx + 8, cy - 21, 2, 2, app.skin);
  } else if (fsmState === 'EATING') {
    // Animated eating: holding bowl/plate & lifting fork/snack to mouth
    const chewBob = Math.round(Math.sin(animTime * 8) * 1.5);
    px(ctx, cx - 8, cy - 16, 3, 7, OUTLINE);
    px(ctx, cx - 7, cy - 15, 2, 5, torsoShadow);
    // Warm ceramic plate/bowl held forward
    px(ctx, cx - 2, cy - 13, 6, 3, OUTLINE);
    px(ctx, cx - 1, cy - 12, 4, 2, '#FFFDF9');
    px(ctx, cx, cy - 13, 2, 1, '#E08A44');
    // Animated eating arm lifting snack toward mouth
    px(ctx, cx + 5, cy - 18 + chewBob, 3, 6, OUTLINE);
    px(ctx, cx + 5, cy - 17 + chewBob, 2, 4, torsoMain);
    px(ctx, cx + 6, cy - 19 + chewBob, 2, 2, app.skin);
    px(ctx, cx + 5, cy - 20 + chewBob, 2, 2, '#F59E0B');
  } else if (fsmState === 'INTERACTING' || fsmState === 'DRINKING') {
    px(ctx, cx - 8, cy - 16, 3, 7, OUTLINE);
    px(ctx, cx - 7, cy - 15, 2, 5, torsoShadow);
    px(ctx, cx + 5, cy - 18, 3, 6, OUTLINE);
    px(ctx, cx + 5, cy - 17, 2, 4, torsoMain);
    px(ctx, cx + 6, cy - 19, 3, 3, fsmState === 'DRINKING' ? '#F5F0E6' : '#E08A44');
  } else if (isTalking) {
    // Animated talking gesture while hanging out in play/TV lounge
    const talkWave = Math.round(Math.sin(animTime * 7) * 1.5);
    px(ctx, cx - 9, cy - 16 - talkWave, 3, 7, OUTLINE);
    px(ctx, cx - 8, cy - 15 - talkWave, 2, 4, torsoMain);
    px(ctx, cx - 8, cy - 11 - talkWave, 2, 2, app.skin);

    px(ctx, cx + 6, cy - 17 + talkWave, 3, 7, OUTLINE);
    px(ctx, cx + 6, cy - 16 + talkWave, 2, 4, torsoShadow);
    px(ctx, cx + 6, cy - 12 + talkWave, 2, 2, app.skinShadow);
  } else {
    px(ctx, cx - 9, cy - 16 + armSwing + typeArm, 3, 8, OUTLINE);
    px(ctx, cx - 8, cy - 15 + armSwing + typeArm, 2, 5, torsoMain);
    px(ctx, cx - 8, cy - 10 + armSwing + typeArm, 2, 2, app.skin);

    px(ctx, cx + 6, cy - 16 - armSwing - typeArm, 3, 8, OUTLINE);
    px(ctx, cx + 6, cy - 15 - armSwing - typeArm, 2, 5, torsoShadow);
    px(ctx, cx + 6, cy - 10 - armSwing - typeArm, 2, 2, app.skinShadow);
  }

  // --- ROUNDED 16-BIT CHIBI HEAD (Front 3/4 or Side Profile — never full back of head) ---
  const headY = cy - 31;
  drawChibiHead(ctx, cx, headY, app, {
    facingRight,
    isSideProfile,
    closedEyes: isSleeping || fsmState === 'ERROR',
    isOrchestrator,
  });

  // Animated talking/chewing mouth expression
  if ((isTalking || isChatting) && Math.floor(animTime * 6) % 2 === 0) {
    const mx = isSideProfile ? (facingRight ? cx + 1 : cx - 3) : cx - 1;
    px(ctx, mx, headY + 11, 2, 1, '#9E4738');
  } else if (fsmState === 'EATING' && Math.floor(animTime * 5) % 2 === 0) {
    const mx = isSideProfile ? (facingRight ? cx + 1 : cx - 3) : cx - 1;
    px(ctx, mx, headY + 11, 2, 1, '#C96A4B');
  }

  // --- OVERHEAD STATUS BADGE OR CHAT BUBBLE ---
  if (isOrchestrator) {
    if (isDelegating) {
      drawDelegationBadge(ctx, cx, headY - 17, animTime);
    } else if (isChatting) {
      // Chatting with user: same 3-dot talking bubble other employees use
      drawTalkingBubble(ctx, cx, headY - 14, animTime);
    } else {
      // Working at desk / roaming idle: same status bubble as every employee
      drawStatusIcon(ctx, cx, headY - 15, fsmState, taskStatus, animTime);
      if (isTalking && taskStatus === 'idle') {
        drawTalkingBubble(ctx, cx, headY - 14, animTime);
      }
    }
  } else {
    drawStatusIcon(ctx, cx, headY - 15, fsmState, taskStatus, animTime);
    if (isTalking && taskStatus === 'idle') {
      drawTalkingBubble(ctx, cx, headY - 14, animTime);
    }
  }

  // Sleeping Zzz
  if (isSleeping) {
    const zFloat = Math.floor((animTime * 2) % 4);
    ctx.fillStyle = '#5C4B3E';
    ctx.font = 'bold 9px "JetBrains Mono", monospace';
    ctx.fillText('z', cx + 9, headY + 1 - zFloat);
  }

  ctx.restore();
}

export function drawChibiHead(
  ctx: CanvasRenderingContext2D,
  cx: number,
  headY: number,
  app: ChibiAppearance,
  opts: {
    facingRight: boolean;
    isSideProfile?: boolean;
    centeredPortrait?: boolean;
    closedEyes?: boolean;
    isOrchestrator?: boolean;
  }
) {
  const {
    facingRight,
    isSideProfile = false,
    centeredPortrait = false,
    closedEyes = false,
    isOrchestrator = false,
  } = opts;

  // Crisp rounded dark outline
  px(ctx, cx - 8, headY + 2, 16, 11, OUTLINE);
  px(ctx, cx - 7, headY + 1, 14, 13, OUTLINE);
  px(ctx, cx - 6, headY, 12, 15, OUTLINE);

  // Face skin fill (rounded interior)
  px(ctx, cx - 7, headY + 2, 14, 10, app.skin);
  px(ctx, cx - 6, headY + 1, 12, 12, app.skin);
  // Forehead highlight & chin shadow
  px(ctx, cx - 5, headY + 2, 8, 2, app.skinHighlight);
  px(ctx, cx - 5, headY + 12, 10, 1, app.skinShadow);

  // --- EXPRESSIVE EYES, CHEEKS & GLASSES (Side-profile for nw/ne, 3/4 front for sw/se) ---
  if (isSideProfile) {
    // Looking left (nw) or right (ne) in crisp 3/4 side-profile
    const farEyeX = facingRight ? cx + 4 : cx - 6;
    const nearEyeX = facingRight ? cx - 1 : cx - 2;
    const farBlushX = facingRight ? cx + 3 : cx - 5;
    const nearBlushX = facingRight ? cx - 2 : cx;

    if (closedEyes) {
      px(ctx, farEyeX, headY + 8, 2, 1, OUTLINE);
      px(ctx, nearEyeX, headY + 8, 3, 1, OUTLINE);
    } else {
      // Far eye (tucked toward profile edge) & near eye (3px wide) with crisp white glint
      px(ctx, farEyeX, headY + 6, 2, 3, '#1D1511');
      px(ctx, nearEyeX, headY + 6, 3, 3, '#1D1511');
      px(ctx, farEyeX, headY + 6, 1, 1, '#FFFDF9');
      px(ctx, nearEyeX, headY + 6, 1, 1, '#FFFDF9');
      // Subtle nose/cheek warmth on visible cheek
      px(ctx, farBlushX, headY + 9, 2, 1, '#F29A8E');
      px(ctx, nearBlushX, headY + 9, 2, 1, '#F29A8E');
    }

    if (app.accessory === 'glasses') {
      const farLensX = facingRight ? cx + 3 : cx - 7;
      const nearLensX = facingRight ? cx - 2 : cx - 3;
      const templeX = facingRight ? cx - 6 : cx + 2;
      px(ctx, farLensX, headY + 5, 4, 4, 'rgba(130, 180, 220, 0.32)');
      px(ctx, nearLensX, headY + 5, 5, 4, 'rgba(130, 180, 220, 0.32)');
      ctx.strokeStyle = '#3B302A';
      ctx.lineWidth = 1;
      ctx.strokeRect(farLensX + 0.5, headY + 5.5, 3, 3);
      ctx.strokeRect(nearLensX + 0.5, headY + 5.5, 4, 3);
      px(ctx, templeX, headY + 7, 4, 1, '#3B302A');
    }
  } else {
    const eyeShift = centeredPortrait ? 0 : facingRight ? 1 : -1;
    if (closedEyes) {
      px(ctx, cx - 5 + eyeShift, headY + 8, 3, 1, OUTLINE);
      px(ctx, cx + 2 + eyeShift, headY + 8, 3, 1, OUTLINE);
    } else {
      // Big cute 16-bit eyes with white glint pixel
      px(ctx, cx - 5 + eyeShift, headY + 6, 3, 3, '#1D1511');
      px(ctx, cx + 2 + eyeShift, headY + 6, 3, 3, '#1D1511');
      px(ctx, cx - 5 + eyeShift, headY + 6, 1, 1, '#FFFDF9');
      px(ctx, cx + 2 + eyeShift, headY + 6, 1, 1, '#FFFDF9');
      // Rosy cheek blush
      px(ctx, cx - 6 + eyeShift, headY + 9, 2, 1, '#F29A8E');
      px(ctx, cx + 4 + eyeShift, headY + 9, 2, 1, '#F29A8E');
    }

    if (app.accessory === 'glasses') {
      px(ctx, cx - 6 + eyeShift, headY + 5, 5, 4, 'rgba(130, 180, 220, 0.32)');
      px(ctx, cx + 1 + eyeShift, headY + 5, 5, 4, 'rgba(130, 180, 220, 0.32)');
      ctx.strokeStyle = '#3B302A';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - 6 + eyeShift + 0.5, headY + 5.5, 4, 3);
      ctx.strokeRect(cx + 1 + eyeShift + 0.5, headY + 5.5, 4, 3);
      px(ctx, cx - 1 + eyeShift, headY + 7, 2, 1, '#3B302A');
    }
  }

  // --- SCULPTED HAIR WITH OUTLINE & HIGHLIGHTS ---
  px(ctx, cx - 8, headY, 16, 6, OUTLINE);
  px(ctx, cx - 6, headY - 2, 12, 4, OUTLINE);

  px(ctx, cx - 7, headY + 1, 14, 4, app.hair);
  px(ctx, cx - 5, headY - 1, 10, 3, app.hair);
  px(ctx, cx - 4, headY, 7, 1, app.hairHighlight);
  px(ctx, cx - 7, headY + 4, 14, 1, app.hairShadow);

  if (isSideProfile) {
    // Side-swept hair covers the BACK half of the head while keeping the side-facing profile & ear clear
    if (facingRight) {
      px(ctx, cx - 7, headY + 4, 5, 9, app.hair);
      px(ctx, cx - 7, headY + 10, 4, 2, app.hairShadow);
      px(ctx, cx - 3, headY + 8, 2, 2, app.skinShadow); // ear peek
      px(ctx, cx + 2, headY + 4, 4, 2, app.hair); // front bangs
    } else {
      px(ctx, cx + 2, headY + 4, 5, 9, app.hair);
      px(ctx, cx + 3, headY + 10, 4, 2, app.hairShadow);
      px(ctx, cx + 1, headY + 8, 2, 2, app.skinShadow); // ear peek
      px(ctx, cx - 6, headY + 4, 4, 2, app.hair); // front bangs
    }
  } else {
    px(ctx, cx - 7, headY + 4, 2, 5, app.hair);
    px(ctx, cx + 5, headY + 4, 2, 5, app.hair);
    px(ctx, cx - 4, headY + 4, 3, 2, app.hair);
    px(ctx, cx + 1, headY + 4, 2, 2, app.hair);
  }

  if (app.hairStyle === 'spiky') {
    px(ctx, cx - 5, headY - 4, 3, 3, OUTLINE);
    px(ctx, cx - 1, headY - 5, 3, 3, OUTLINE);
    px(ctx, cx + 3, headY - 4, 3, 3, OUTLINE);
    px(ctx, cx - 4, headY - 3, 2, 3, app.hair);
    px(ctx, cx, headY - 4, 2, 3, app.hair);
    px(ctx, cx + 3, headY - 3, 2, 3, app.hair);
  } else if (app.hairStyle === 'bun') {
    const bunShift = isSideProfile ? (facingRight ? -2 : 2) : 0;
    px(ctx, cx - 3 + bunShift, headY - 5, 6, 4, OUTLINE);
    px(ctx, cx - 2 + bunShift, headY - 4, 4, 3, app.hair);
    px(ctx, cx - 1 + bunShift, headY - 4, 2, 1, app.hairHighlight);
  } else if (app.hairStyle === 'ponytail') {
    const pxX = facingRight ? cx - 9 : cx + 6;
    px(ctx, pxX, headY + 2, 4, 9, OUTLINE);
    px(ctx, pxX + 1, headY + 3, 2, 7, app.hair);
  } else if (app.hairStyle === 'bob') {
    if (isSideProfile) {
      const backX = facingRight ? cx - 8 : cx + 4;
      px(ctx, backX, headY + 4, 4, 9, OUTLINE);
      px(ctx, backX + 1, headY + 4, 2, 8, app.hair);
    } else {
      px(ctx, cx - 8, headY + 4, 2, 8, OUTLINE);
      px(ctx, cx + 6, headY + 4, 2, 8, OUTLINE);
      px(ctx, cx - 7, headY + 4, 2, 7, app.hair);
      px(ctx, cx + 5, headY + 4, 2, 7, app.hair);
    }
  } else if (app.hairStyle === 'curly') {
    if (isSideProfile) {
      const backX = facingRight ? cx - 9 : cx + 5;
      px(ctx, backX, headY + 1, 4, 9, OUTLINE);
      px(ctx, backX + 1, headY + 2, 2, 7, app.hair);
    } else {
      px(ctx, cx - 9, headY + 1, 3, 8, OUTLINE);
      px(ctx, cx + 6, headY + 1, 3, 8, OUTLINE);
      px(ctx, cx - 8, headY + 2, 2, 6, app.hair);
      px(ctx, cx + 6, headY + 2, 2, 6, app.hair);
    }
  }

  // Head accessories
  if (app.accessory === 'beanie') {
    px(ctx, cx - 7, headY - 2, 14, 5, OUTLINE);
    px(ctx, cx - 6, headY - 1, 12, 3, app.accessoryColor);
    px(ctx, cx - 3, headY - 4, 6, 2, app.accessoryColor);
  } else if (app.accessory === 'cap') {
    px(ctx, cx - 7, headY - 2, 14, 4, OUTLINE);
    px(ctx, cx - 6, headY - 1, 12, 3, app.accessoryColor);
    px(ctx, facingRight ? cx : cx - 9, headY + 1, 9, 2, app.accessoryColor);
  } else if (app.accessory === 'headset') {
    px(ctx, cx - 6, headY - 2, 12, 2, '#374151');
    if (isSideProfile) {
      const cupX = facingRight ? cx - 4 : cx + 1;
      px(ctx, cupX, headY + 4, 3, 5, OUTLINE);
      px(ctx, cupX + 1, headY + 5, 2, 3, app.accessoryColor);
      // Mic boom extending toward face
      px(ctx, facingRight ? cupX + 2 : cupX - 3, headY + 9, 4, 1, '#374151');
    } else {
      px(ctx, cx - 9, headY + 4, 3, 5, OUTLINE);
      px(ctx, cx + 6, headY + 4, 3, 5, OUTLINE);
      px(ctx, cx - 8, headY + 5, 2, 3, app.accessoryColor);
      px(ctx, cx + 6, headY + 5, 2, 3, app.accessoryColor);
    }
  }

  if (isOrchestrator) {
    // Crisp golden Hermes executive crown/crest
    px(ctx, cx - 5, headY - 5, 10, 4, OUTLINE);
    px(ctx, cx - 4, headY - 4, 8, 2, '#F59E0B');
    px(ctx, cx - 4, headY - 6, 2, 2, '#FDE047');
    px(ctx, cx - 1, headY - 7, 2, 3, '#FDE047');
    px(ctx, cx + 2, headY - 6, 2, 2, '#FDE047');
  }
}

function drawDelegationBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  animTime: number
) {
  const floatY = Math.round(Math.sin(animTime * 6) * 1.5);
  const y = cy + floatY;
  px(ctx, cx - 7, y - 7, 14, 13, OUTLINE);
  px(ctx, cx - 6, y - 8, 12, 15, OUTLINE);
  px(ctx, cx - 6, y - 7, 12, 13, '#FFFBEB');
  px(ctx, cx - 1, y + 6, 3, 2, OUTLINE);
  // Golden task-dispatch arrow/bolt
  px(ctx, cx - 4, y - 5, 8, 9, '#D97706');
  px(ctx, cx - 2, y - 3, 4, 2, '#FEF3C7');
  px(ctx, cx - 1, y - 1, 4, 2, '#FEF3C7');
  px(ctx, cx, y + 1, 2, 2, '#FEF3C7');
}

function drawTalkingBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  animTime: number
) {
  const floatY = Math.round(Math.sin(animTime * 5) * 1.5);
  const y = cy + floatY;
  px(ctx, cx - 8, y - 6, 16, 10, OUTLINE);
  px(ctx, cx - 7, y - 7, 14, 12, OUTLINE);
  px(ctx, cx - 7, y - 6, 14, 10, '#FFFDF9');
  px(ctx, cx - 1, y + 4, 3, 2, OUTLINE);
  px(ctx, cx, y + 4, 1, 1, '#FFFDF9');

  // Animated 3-dot chatter wave
  const activeDot = Math.floor(animTime * 4) % 3;
  for (let i = 0; i < 3; i++) {
    const dx = cx - 4 + i * 4;
    const dy = i === activeDot ? y - 3 : y - 2;
    px(ctx, dx, dy, 2, 2, i === activeDot ? '#D97706' : '#5C4B3E');
  }
}

/**
 * Renders a dynamic 24x24 pixel-art portrait bust of any procedurally generated
 * character appearance for the Employee Legend and Inspector panels.
 */
export function drawChibiFacePortrait(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  app: ChibiAppearance,
  taskStatus: TaskStatus,
  isOrchestrator = false
) {
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = false;

  const cx = Math.floor(width / 2);
  const headY = isOrchestrator ? 8 : 6;

  // Shoulders / collar peek at bottom of 24x24 portrait
  const shirt = isOrchestrator ? '#382B26' : app.shirt;
  px(ctx, cx - 6, headY + 13, 12, 6, OUTLINE);
  px(ctx, cx - 5, headY + 14, 10, 5, shirt);
  px(ctx, cx - 2, headY + 14, 4, 2, '#FAF3E8');
  if (isOrchestrator) {
    px(ctx, cx - 1, headY + 15, 2, 4, '#F59E0B');
  } else if (app.accessory === 'scarf') {
    px(ctx, cx - 5, headY + 13, 10, 3, app.accessoryColor);
  }

  drawChibiHead(ctx, cx, headY, app, {
    facingRight: false,
    isSideProfile: false,
    centeredPortrait: true,
    closedEyes: taskStatus === 'error',
    isOrchestrator,
  });
}

function drawStatusIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  fsmState: CharacterFSMState,
  taskStatus: TaskStatus,
  animTime: number
) {
  let mode: 'none' | 'clock' | 'error' | 'star' | 'pause' | 'hourglass' = 'none';

  if (fsmState === 'ERROR' || taskStatus === 'error') {
    mode = 'error';
  } else if (fsmState === 'CELEBRATING' || taskStatus === 'completed') {
    mode = 'star';
  } else if (taskStatus === 'paused') {
    mode = 'pause';
  } else if (taskStatus === 'waiting') {
    mode = 'hourglass';
  } else if (
    fsmState === 'WORKING' ||
    fsmState === 'RECOVERING' ||
    taskStatus === 'working' ||
    taskStatus === 'recovering'
  ) {
    mode = 'clock';
  }

  if (mode === 'none') return;

  const floatY = Math.round(Math.sin(animTime * 4) * 1.6);
  const y = cy + floatY;

  // Rounded pixel speech bubble with tail
  px(ctx, cx - 7, y - 7, 14, 13, OUTLINE);
  px(ctx, cx - 6, y - 8, 12, 15, OUTLINE);
  px(ctx, cx - 6, y - 7, 12, 13, '#FFFDF9');
  // Pointer tail
  px(ctx, cx - 1, y + 6, 3, 2, OUTLINE);
  px(ctx, cx, y + 6, 1, 1, '#FFFDF9');

  if (mode === 'clock') {
    const rim = taskStatus === 'recovering' ? '#4F46E5' : '#D97706';
    px(ctx, cx - 5, y - 6, 10, 10, rim);
    px(ctx, cx - 4, y - 5, 8, 8, '#FFFDF9');
    const step = Math.floor(animTime * 4) % 4;
    px(ctx, cx, y - 4, 1, 3, OUTLINE);
    if (step === 0) px(ctx, cx, y - 1, 3, 1, OUTLINE);
    else if (step === 1) px(ctx, cx, y - 1, 1, 3, OUTLINE);
    else if (step === 2) px(ctx, cx - 3, y - 1, 3, 1, OUTLINE);
    else px(ctx, cx, y - 2, 2, 1, OUTLINE);
  } else if (mode === 'error') {
    const flash = Math.floor(animTime * 5) % 2 === 0;
    px(ctx, cx - 5, y - 6, 10, 10, flash ? '#DC2626' : '#991B1B');
    px(ctx, cx - 1, y - 4, 2, 4, '#FFFFFF');
    px(ctx, cx - 1, y + 1, 2, 2, '#FFFFFF');
  } else if (mode === 'star') {
    const glint = Math.floor(animTime * 6) % 2 === 0;
    px(ctx, cx - 5, y - 6, 10, 10, '#15803D');
    const starColor = glint ? '#FDE047' : '#FACC15';
    px(ctx, cx, y - 5, 1, 8, starColor);
    px(ctx, cx - 4, y - 1, 9, 1, starColor);
    px(ctx, cx - 2, y - 3, 5, 5, starColor);
    px(ctx, cx - 1, y - 2, 3, 3, '#FEF9C3');
  } else if (mode === 'pause') {
    px(ctx, cx - 5, y - 6, 10, 10, '#475569');
    px(ctx, cx - 3, y - 4, 2, 6, '#FFFFFF');
    px(ctx, cx + 1, y - 4, 2, 6, '#FFFFFF');
  } else if (mode === 'hourglass') {
    px(ctx, cx - 5, y - 6, 10, 10, '#B45309');
    px(ctx, cx - 3, y - 5, 6, 1, '#FEF3C7');
    px(ctx, cx - 2, y - 4, 4, 2, '#FEF3C7');
    px(ctx, cx - 1, y - 2, 2, 2, '#FDE68A');
    px(ctx, cx - 2, y, 4, 2, '#FEF3C7');
    px(ctx, cx - 3, y + 2, 6, 1, '#FEF3C7');
  }
}
