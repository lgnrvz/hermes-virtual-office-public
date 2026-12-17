import React, { useEffect, useMemo, useRef } from 'react';
import type { TaskStatus } from '../types/hermes';
import { drawChibiFacePortrait, generateAppearance } from '../engine/sprites';

interface ChibiAvatarProps {
  appearanceSeed: number;
  status: TaskStatus;
  isOrchestrator?: boolean;
  size?: number;
  className?: string;
}

export const ChibiAvatar: React.FC<ChibiAvatarProps> = ({
  appearanceSeed,
  status,
  isOrchestrator = false,
  size = 36,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const appearance = useMemo(() => generateAppearance(appearanceSeed), [appearanceSeed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    drawChibiFacePortrait(ctx, 24, 24, appearance, status, isOrchestrator);
  }, [appearance, status, isOrchestrator]);

  return (
    <canvas
      ref={canvasRef}
      width={24}
      height={24}
      style={{ width: size, height: size }}
      className={`pixelated shrink-0 rounded-md border ${
        isOrchestrator
          ? 'border-amber-500/70 bg-[#F7E9D4]'
          : 'border-[#DFCFC0] bg-[#EFE5D5]'
      } ${className}`}
    />
  );
};
