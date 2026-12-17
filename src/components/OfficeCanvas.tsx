import React, { useEffect, useRef, useState } from 'react';
import type { SubagentProfile } from '../types/hermes';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from '../engine/officeLayout';
import { renderOfficeScene } from '../engine/pixelRenderer';
import { OfficeSimulationEngine, type SimCharacter } from '../engine/simulation';

interface OfficeCanvasProps {
  agents: SubagentProfile[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string | null) => void;
}

interface HoveredTip {
  id: string;
  name: string;
  activity: string;
  status: string;
  clientX: number;
  clientY: number;
}

export const OfficeCanvas: React.FC<OfficeCanvasProps> = ({
  agents,
  selectedAgentId,
  onSelectAgent,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<OfficeSimulationEngine | null>(null);
  const selectedRef = useRef<string | null>(selectedAgentId);
  const hoveredIdRef = useRef<string | null>(null);
  const [hoveredTip, setHoveredTip] = useState<HoveredTip | null>(null);

  if (!simRef.current) {
    simRef.current = new OfficeSimulationEngine();
  }

  useEffect(() => {
    selectedRef.current = selectedAgentId;
  }, [selectedAgentId]);

  useEffect(() => {
    simRef.current?.syncAgents(agents);
  }, [agents]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const sim = simRef.current;
    if (!canvas || !sim) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      sim.update(dt);
      renderOfficeScene(
        ctx,
        sim.getCharacters(),
        sim.getEnvironmentState(),
        sim.getClockTime(),
        selectedRef.current,
        hoveredIdRef.current
      );

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const toLogicalCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const ly = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    return { lx, ly, rect };
  };

  const [hoveredZone, setHoveredZone] = useState<'dining' | 'play' | null>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = toLogicalCoords(e);
    const sim = simRef.current;
    if (!coords || !sim) return;

    const hit: SimCharacter | null = sim.hitTest(coords.lx, coords.ly);
    if (hit) {
      hoveredIdRef.current = hit.id;
      setHoveredZone(null);
      setHoveredTip({
        id: hit.id,
        name: hit.profile.profileName,
        activity: hit.profile.isOrchestrator
          ? hit.profile.role || 'Boss · Task Orchestrator'
          : hit.profile.status === 'working' || hit.profile.status === 'recovering'
            ? hit.profile.currentTask || hit.currentActivityLabel
            : hit.currentActivityLabel,
        status: hit.profile.status,
        clientX: e.clientX - coords.rect.left,
        clientY: e.clientY - coords.rect.top,
      });
    } else {
      hoveredIdRef.current = null;
      if (hoveredTip) setHoveredTip(null);
      setHoveredZone(sim.hitTestZone(coords.lx, coords.ly));
    }
  };

  const handleMouseLeave = () => {
    hoveredIdRef.current = null;
    setHoveredTip(null);
    setHoveredZone(null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const coords = toLogicalCoords(e);
    const sim = simRef.current;
    if (!coords || !sim) return;

    const hit = sim.hitTest(coords.lx, coords.ly);
    if (hit) {
      onSelectAgent(hit.id);
      return;
    }

    const zone = sim.hitTestZone(coords.lx, coords.ly);
    if (zone) {
      const sentId = sim.sendAgentToZone(selectedRef.current, zone);
      if (sentId) {
        onSelectAgent(sentId);
      }
      return;
    }

    onSelectAgent(null);
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#1F1916] p-2 sm:p-4">
      <div className="relative flex aspect-video max-h-full w-full max-w-[1180px] items-center justify-center overflow-hidden rounded-xl border border-[#423429] bg-[#1F1916] shadow-2xl">
        <canvas
          ref={canvasRef}
          width={LOGICAL_WIDTH}
          height={LOGICAL_HEIGHT}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
          onClick={handleClick}
          className={`pixelated h-full w-full object-contain ${
            hoveredTip || hoveredZone ? 'cursor-pointer' : 'cursor-default'
          }`}
        />

        {hoveredTip && (
          <div
            className="pointer-events-none absolute z-20 rounded-md border border-[#524034] bg-[#261D18]/95 px-2.5 py-1.5 text-xs text-[#FAF6F0] shadow-lg"
            style={{
              left: Math.min(Math.max(8, hoveredTip.clientX + 12), 820),
              top: Math.max(8, hoveredTip.clientY - 46),
            }}
          >
            <div className="flex items-center gap-1.5 font-medium">
              <span>{hoveredTip.name}</span>
              <span aria-hidden="true" className="text-[#A89687]">
                ·
              </span>
              <span className="capitalize text-amber-300">{hoveredTip.status}</span>
            </div>
            <div className="max-w-[220px] truncate text-[11px] text-[#D2C5B8]">
              {hoveredTip.activity}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
