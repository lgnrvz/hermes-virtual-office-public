import type { CharacterFSMState, SubagentProfile, TaskStatus } from '../types/hermes';
import {
  ACTIVITY_SPOTS,
  BOSS_STATION,
  DESK_STATIONS,
  ENTRY_FLOOR_TILE,
  ENTRY_SPAWN_TILE,
  buildWalkableGrid,
  gridToScreen,
  screenToGrid,
  type ActivitySpot,
  type FacingDir,
  type GridPoint,
} from './officeLayout';
import { findPath } from './pathfinding';
import { generateAppearance, type ChibiAppearance } from './sprites';

export interface SimCharacter {
  id: string;
  profile: SubagentProfile;
  appearance: ChibiAppearance;
  gx: number;
  gy: number;
  facing: FacingDir;
  fsmState: CharacterFSMState;
  path: GridPoint[];
  targetSpot: ActivitySpot | null;
  pendingSequence: ActivityStep[];
  stateTimer: number;
  animTime: number;
  currentActivityLabel: string;
  isTalkingInPlaySpot: boolean;
  opacity: number;
  leaving: boolean;
}

interface ActivityStep {
  spot: ActivitySpot;
  fsmAfterArrive: CharacterFSMState;
  durationSec: number;
  label: string;
}

export interface EnvironmentAnimState {
  fridgeOpen: boolean;
  microwaveOpen: boolean;
  microwaveHeating: boolean;
  coffeeBrewing: boolean;
  bathroomDoorOpen: boolean;
  bathroomOccupiedBy: string | null;
}

export class OfficeSimulationEngine {
  private grid: boolean[][];
  private characters = new Map<string, SimCharacter>();
  private spotLocks = new Map<string, string>(); // spotId -> agentId
  private env: EnvironmentAnimState = {
    fridgeOpen: false,
    microwaveOpen: false,
    microwaveHeating: false,
    coffeeBrewing: false,
    bathroomDoorOpen: false,
    bathroomOccupiedBy: null,
  };
  private clockTime = 0;

  constructor() {
    this.grid = buildWalkableGrid();
  }

  getEnvironmentState(): EnvironmentAnimState {
    return this.env;
  }

  getClockTime(): number {
    return this.clockTime;
  }

  getCharacters(): SimCharacter[] {
    return Array.from(this.characters.values());
  }

  getCharacter(id: string): SimCharacter | undefined {
    return this.characters.get(id);
  }

  syncAgents(agents: SubagentProfile[]) {
    const incomingIds = new Set(agents.map((a) => a.id));

    // Fade out removed subagents cleanly (no exit door needed)
    for (const char of this.characters.values()) {
      if (!incomingIds.has(char.id) && !char.leaving) {
        this.releaseLocksFor(char.id);
        char.leaving = true;
        char.pendingSequence = [];
        char.targetSpot = null;
        char.fsmState = 'LEAVING';
        char.path = [];
        char.currentActivityLabel = 'terminated';
      }
    }

    // Add or update active subagents & orchestrator
    for (const profile of agents) {
      const existing = this.characters.get(profile.id);
      if (!existing) {
        const isBoss = Boolean(profile.isOrchestrator);
        const spawnChar: SimCharacter = {
          id: profile.id,
          profile,
          appearance: generateAppearance(profile.appearanceSeed),
          gx: isBoss ? BOSS_STATION.chairTile.x : ENTRY_FLOOR_TILE.x,
          gy: isBoss ? BOSS_STATION.chairTile.y : ENTRY_FLOOR_TILE.y,
          facing: isBoss ? BOSS_STATION.facing : 'sw',
          fsmState: isBoss ? 'WORKING' : 'IDLE',
          path: [],
          targetSpot: null,
          pendingSequence: [],
          stateTimer: isBoss ? 999 : 0.8 + Math.random() * 1.2,
          animTime: Math.random() * 10,
          currentActivityLabel: isBoss ? 'orchestrating workforce' : 'joining studio',
          isTalkingInPlaySpot: false,
          opacity: 0.2,
          leaving: false,
        };
        this.characters.set(profile.id, spawnChar);

        if (!isBoss && this.isTaskDrivenStatus(profile.status)) {
          this.interruptForTask(spawnChar, profile);
        }
      } else {
        const prevStatus = existing.profile.status;
        existing.profile = profile;
        existing.leaving = false;
        existing.opacity = 1;

        if (profile.isOrchestrator) {
          // Boss position/FSM is driven by update(): seated & working while
          // busy (chatting with user or subagent tasks running), otherwise it
          // roams the office with the same idle behavior as other employees.
          continue;
        }

        if (this.isTaskDrivenStatus(profile.status)) {
          if (
            prevStatus !== profile.status ||
            !this.isWorkFsmState(existing.fsmState)
          ) {
            this.interruptForTask(existing, profile);
          }
        } else if (profile.status === 'completed' && prevStatus !== 'completed') {
          this.releaseLocksFor(existing.id);
          existing.pendingSequence = [];
          existing.fsmState = 'CELEBRATING';
          existing.stateTimer = 2.6;
          existing.currentActivityLabel = 'celebrating completion';
        } else if (
          profile.status === 'idle' &&
          (existing.fsmState === 'WORKING' ||
            existing.fsmState === 'ERROR' ||
            existing.fsmState === 'RECOVERING')
        ) {
          // Task settled back to idle: leave workstation for a break
          existing.fsmState = 'IDLE';
          existing.stateTimer = 0.6;
          existing.currentActivityLabel = 'finishing up at desk';
        }
      }
    }
  }

  private isTaskDrivenStatus(status: TaskStatus): boolean {
    return (
      status === 'working' ||
      status === 'error' ||
      status === 'recovering' ||
      status === 'paused' ||
      status === 'waiting'
    );
  }

  private isWorkFsmState(state: CharacterFSMState): boolean {
    return (
      state === 'WALKING' ||
      state === 'WORKING' ||
      state === 'ERROR' ||
      state === 'RECOVERING'
    );
  }

  private getDeskTarget(profile: SubagentProfile): { tile: GridPoint; facing: FacingDir } {
    if (profile.isOrchestrator || profile.assignedDeskId === 0) {
      return { tile: BOSS_STATION.chairTile, facing: BOSS_STATION.facing };
    }
    if (profile.assignedDeskId !== null) {
      const desk = DESK_STATIONS.find((d) => d.id === profile.assignedDeskId);
      if (desk) return { tile: desk.chairTile, facing: desk.facing };
    }
    const idx = profile.appearanceSeed % 3;
    return { tile: { x: 15 + idx, y: 12 }, facing: 'se' };
  }

  private interruptForTask(char: SimCharacter, profile: SubagentProfile) {
    this.releaseLocksFor(char.id);
    char.pendingSequence = [];
    char.targetSpot = null;

    const target = this.getDeskTarget(profile);
    const dist = Math.hypot(char.gx - target.tile.x, char.gy - target.tile.y);

    if (dist < 0.2) {
      char.gx = target.tile.x;
      char.gy = target.tile.y;
      char.facing = target.facing;
      char.path = [];
      char.fsmState = this.statusToWorkFsm(profile.status);
      char.currentActivityLabel = profile.currentTask || 'working on task';
    } else {
      char.fsmState = 'WALKING';
      char.path = findPath(
        this.grid,
        { x: Math.round(char.gx), y: Math.round(char.gy) },
        target.tile
      );
      char.currentActivityLabel = `walking to Desk ${profile.assignedDeskId ?? 'overflow'}`;
    }
  }

  private statusToWorkFsm(status: TaskStatus): CharacterFSMState {
    if (status === 'error') return 'ERROR';
    if (status === 'recovering') return 'RECOVERING';
    if (status === 'paused' || status === 'waiting') return 'IDLE';
    return 'WORKING';
  }

  /** Boss is busy (must sit at desk) while its status is task-driven. */
  private isBossBusy(char: SimCharacter): boolean {
    return Boolean(char.profile.isOrchestrator) && this.isTaskDrivenStatus(char.profile.status);
  }

  private isAtBossDesk(char: SimCharacter): boolean {
    return (
      Math.hypot(char.gx - BOSS_STATION.chairTile.x, char.gy - BOSS_STATION.chairTile.y) < 0.25
    );
  }

  private isHeadingToBossDesk(char: SimCharacter): boolean {
    if (char.fsmState !== 'WALKING' || char.path.length === 0) return false;
    const dest = char.path[char.path.length - 1];
    return dest.x === BOSS_STATION.chairTile.x && dest.y === BOSS_STATION.chairTile.y;
  }

  /**
   * Override whatever the boss was doing (idle stroll, lounge activity, walk
   * to a spot) and head straight back to the corner desk chair.
   */
  private returnBossToDesk(char: SimCharacter, profile: SubagentProfile) {
    this.releaseLocksFor(char.id);
    char.pendingSequence = [];
    char.targetSpot = null;
    (char as SimCharacter & { _nextFsm?: CharacterFSMState })._nextFsm = undefined;

    if (this.isAtBossDesk(char)) {
      char.gx = BOSS_STATION.chairTile.x;
      char.gy = BOSS_STATION.chairTile.y;
      char.facing = BOSS_STATION.facing;
      char.path = [];
      char.fsmState = this.statusToWorkFsm(profile.status);
      char.currentActivityLabel = profile.currentTask || 'working at desk';
      return;
    }

    const path = findPath(
      this.grid,
      { x: Math.round(char.gx), y: Math.round(char.gy) },
      BOSS_STATION.chairTile
    );
    if (path.length === 0) {
      // Unreachable (or already rounded onto the chair): seat the boss directly.
      char.gx = BOSS_STATION.chairTile.x;
      char.gy = BOSS_STATION.chairTile.y;
      char.facing = BOSS_STATION.facing;
      char.path = [];
      char.fsmState = this.statusToWorkFsm(profile.status);
      char.currentActivityLabel = profile.currentTask || 'working at desk';
      return;
    }
    char.path = path;
    char.fsmState = 'WALKING';
    char.currentActivityLabel = 'returning to corner desk';
  }

  private releaseLocksFor(agentId: string) {
    for (const [spotId, owner] of this.spotLocks.entries()) {
      if (owner === agentId) {
        this.spotLocks.delete(spotId);
      }
    }
    if (this.env.bathroomOccupiedBy === agentId) {
      this.env.bathroomOccupiedBy = null;
      this.env.bathroomDoorOpen = false;
    }
  }

  private tryLockSpot(spotId: string, agentId: string): boolean {
    const holder = this.spotLocks.get(spotId);
    if (!holder || holder === agentId) {
      this.spotLocks.set(spotId, agentId);
      return true;
    }
    return false;
  }

  private scheduleRandomOfficeActivity(char: SimCharacter) {
    this.releaseLocksFor(char.id);

    const roll = Math.random();
    const steps: ActivityStep[] = [];

    if (roll < 0.14) {
      // Kitchen snack: Fridge -> (optional Microwave) -> Dining chair
      const fridge = ACTIVITY_SPOTS.find((s) => s.id === 'fridge_spot')!;
      const micro = ACTIVITY_SPOTS.find((s) => s.id === 'microwave_spot')!;
      const diningSpots = ACTIVITY_SPOTS.filter(
        (s) => s.type === 'dining' && !this.spotLocks.has(s.id)
      );
      if (this.tryLockSpot(fridge.id, char.id) && diningSpots.length > 0) {
        const chair = diningSpots[Math.floor(Math.random() * diningSpots.length)];
        this.tryLockSpot(chair.id, char.id);
        steps.push({
          spot: fridge,
          fsmAfterArrive: 'INTERACTING',
          durationSec: 2.2,
          label: 'opening refrigerator',
        });
        if (Math.random() < 0.65 && this.tryLockSpot(micro.id, char.id)) {
          steps.push({
            spot: micro,
            fsmAfterArrive: 'INTERACTING',
            durationSec: 2.8,
            label: 'heating lunch in microwave',
          });
        }
        steps.push({
          spot: chair,
          fsmAfterArrive: 'EATING',
          durationSec: 5 + Math.random() * 4,
          label: 'eating snack at dining table',
        });
      }
    } else if (roll < 0.28) {
      // Direct sit-down meal at one of the 6 dining chairs
      const diningSpots = ACTIVITY_SPOTS.filter(
        (s) => s.type === 'dining' && !this.spotLocks.has(s.id)
      );
      if (diningSpots.length > 0) {
        const chair = diningSpots[Math.floor(Math.random() * diningSpots.length)];
        this.tryLockSpot(chair.id, char.id);
        steps.push({
          spot: chair,
          fsmAfterArrive: 'EATING',
          durationSec: 5.5 + Math.random() * 4,
          label: 'eating at dining table',
        });
      }
    } else if (roll < 0.44) {
      // Coffee or Water break
      const useCoffee = Math.random() < 0.62;
      const machine = ACTIVITY_SPOTS.find(
        (s) => s.id === (useCoffee ? 'coffee_spot' : 'water_spot')
      )!;
      const lounges = ACTIVITY_SPOTS.filter(
        (s) => (s.type === 'sofa' || s.type === 'dining') && !this.spotLocks.has(s.id)
      );
      if (this.tryLockSpot(machine.id, char.id)) {
        steps.push({
          spot: machine,
          fsmAfterArrive: 'INTERACTING',
          durationSec: 2.3,
          label: useCoffee ? 'brewing fresh coffee' : 'pouring water',
        });
        if (lounges.length > 0) {
          const seat = lounges[Math.floor(Math.random() * lounges.length)];
          this.tryLockSpot(seat.id, char.id);
          steps.push({
            spot: seat,
            fsmAfterArrive: 'DRINKING',
            durationSec: 4.5 + Math.random() * 3.5,
            label: useCoffee ? 'enjoying coffee' : 'drinking water',
          });
        }
      }
    } else if (roll < 0.54) {
      // Bathroom trip (waits outside if occupied)
      const bathInside = ACTIVITY_SPOTS.find((s) => s.id === 'bathroom_inside')!;
      const bathWait = ACTIVITY_SPOTS.find((s) => s.id === 'bathroom_wait')!;
      if (!this.env.bathroomOccupiedBy && !this.spotLocks.has(bathInside.id)) {
        this.tryLockSpot(bathInside.id, char.id);
        steps.push({
          spot: bathInside,
          fsmAfterArrive: 'USING_BATHROOM',
          durationSec: 3.5 + Math.random() * 2.5,
          label: 'using bathroom',
        });
      } else if (!this.spotLocks.has(bathWait.id)) {
        this.tryLockSpot(bathWait.id, char.id);
        steps.push({
          spot: bathWait,
          fsmAfterArrive: 'IDLE',
          durationSec: 2.5,
          label: 'waiting outside bathroom',
        });
      }
    } else if (roll < 0.78) {
      // Play / TV Lounge near speaker (6 seats — chatting when 2+ sit together)
      const sofas = ACTIVITY_SPOTS.filter(
        (s) => s.type === 'sofa' && !this.spotLocks.has(s.id)
      );
      if (sofas.length > 0) {
        const seat = sofas[Math.floor(Math.random() * sofas.length)];
        this.tryLockSpot(seat.id, char.id);
        steps.push({
          spot: seat,
          fsmAfterArrive: 'SITTING',
          durationSec: 7 + Math.random() * 5,
          label: 'watching TV in play lounge',
        });
      }
    } else if (roll < 0.9) {
      // Window gazing, checking bookshelf, or vibing by the speaker
      const spots = ACTIVITY_SPOTS.filter(
        (s) =>
          (s.type === 'window' || s.type === 'bookshelf' || s.type === 'speaker') &&
          !this.spotLocks.has(s.id)
      );
      if (spots.length > 0) {
        const spot = spots[Math.floor(Math.random() * spots.length)];
        this.tryLockSpot(spot.id, char.id);
        steps.push({
          spot,
          fsmAfterArrive: 'INTERACTING',
          durationSec: 4 + Math.random() * 3.5,
          label: spot.label,
        });
      }
    }

    // Fallback: stroll around studio walkways or glance at a teammate's desk
    if (steps.length === 0) {
      const roamSpots = ACTIVITY_SPOTS.filter(
        (s) => s.type === 'roam' && !this.spotLocks.has(s.id)
      );
      const chosen =
        roamSpots.length > 0
          ? roamSpots[Math.floor(Math.random() * roamSpots.length)]
          : ACTIVITY_SPOTS.find((s) => s.type === 'roam')!;
      steps.push({
        spot: chosen,
        fsmAfterArrive: 'IDLE',
        durationSec: 2.5 + Math.random() * 3,
        label: chosen.label,
      });
    }

    char.pendingSequence = steps;
    this.advanceSequence(char);
  }

  private advanceSequence(char: SimCharacter) {
    const next = char.pendingSequence.shift();
    if (!next) {
      char.targetSpot = null;
      char.fsmState = 'IDLE';
      char.stateTimer = 1.5 + Math.random() * 2.5;
      char.currentActivityLabel = 'taking a breather';
      this.releaseLocksFor(char.id);
      return;
    }

    char.targetSpot = next.spot;
    char.stateTimer = next.durationSec;
    char.currentActivityLabel = next.label;
    // Temporarily encode the post-arrival state in pending? Store on target meta:
    (char as SimCharacter & { _nextFsm?: CharacterFSMState })._nextFsm =
      next.fsmAfterArrive;

    const path = findPath(
      this.grid,
      { x: Math.round(char.gx), y: Math.round(char.gy) },
      next.spot.tile
    );
    if (path.length === 0) {
      char.gx = next.spot.tile.x;
      char.gy = next.spot.tile.y;
      char.facing = next.spot.facing;
      char.fsmState = next.fsmAfterArrive;
    } else {
      char.path = path;
      char.fsmState = 'WALKING';
    }
  }

  update(dt: number) {
    this.clockTime += dt;

    // Reset transient appliance flags and derive them cleanly from active character states
    let fridgeOpen = false;
    let microwaveOpen = false;
    let microwaveHeating = false;
    let coffeeBrewing = false;
    let bathroomDoorOpen = false;
    let bathroomOccupiedBy: string | null = null;

    const toDelete: string[] = [];

    for (const char of this.characters.values()) {
      char.animTime += dt;
      if (!char.leaving && char.opacity < 1) {
        char.opacity = Math.min(1, char.opacity + dt * 2.8);
      }

      // Boss (Hermes) override: the moment it is busy (chatting with user or any
      // subagent task running) drop whatever it was doing and head to desk 0.
      if (
        this.isBossBusy(char) &&
        !char.leaving &&
        !this.isAtBossDesk(char) &&
        !this.isHeadingToBossDesk(char)
      ) {
        this.returnBossToDesk(char, char.profile);
      }

      // Movement along A* path
      if ((char.fsmState === 'WALKING' || char.fsmState === 'LEAVING') && char.path.length > 0) {
        const nextTile = char.path[0];
        const dx = nextTile.x - char.gx;
        const dy = nextTile.y - char.gy;
        const dist = Math.hypot(dx, dy);
        const speed = this.isTaskDrivenStatus(char.profile.status) ? 4.2 : 2.7;
        const step = speed * dt;

        // Facing direction in isometric coordinates
        if (Math.abs(dx) >= Math.abs(dy)) {
          char.facing = dx >= 0 ? 'se' : 'nw';
        } else {
          char.facing = dy >= 0 ? 'sw' : 'ne';
        }

        // Open front bathroom door briefly when stepping through threshold (19, 3) or (19, 2)
        if (
          Math.round(nextTile.x) === 19 &&
          (Math.round(nextTile.y) === 3 || Math.round(nextTile.y) === 2)
        ) {
          bathroomDoorOpen = true;
        }

        if (dist <= step) {
          char.gx = nextTile.x;
          char.gy = nextTile.y;
          char.path.shift();
        } else {
          char.gx += (dx / dist) * step;
          char.gy += (dy / dist) * step;
        }

        if (char.path.length === 0) {
          if (char.leaving) {
            toDelete.push(char.id);
            continue;
          }

          if (this.isTaskDrivenStatus(char.profile.status)) {
            const target = this.getDeskTarget(char.profile);
            char.facing = target.facing;
            char.fsmState = this.statusToWorkFsm(char.profile.status);
            char.currentActivityLabel = char.profile.currentTask || 'working on task';
          } else {
            const targetSpot = char.targetSpot;
            if (targetSpot) {
              char.facing = targetSpot.facing;
              const nextFsm =
                (char as SimCharacter & { _nextFsm?: CharacterFSMState })._nextFsm ??
                'INTERACTING';
              char.fsmState = nextFsm;
            } else {
              char.fsmState = 'IDLE';
            }
          }
        }
      } else if (char.leaving && char.path.length === 0) {
        char.opacity -= dt * 2.5;
        if (char.opacity <= 0) {
          toDelete.push(char.id);
        }
        continue;
      } else if (char.fsmState === 'CELEBRATING') {
        char.stateTimer -= dt;
        if (char.stateTimer <= 0) {
          if (this.isTaskDrivenStatus(char.profile.status)) {
            this.interruptForTask(char, char.profile);
          } else {
            this.scheduleRandomOfficeActivity(char);
          }
        }
      } else if (this.isBossBusy(char)) {
        // Boss busy: seated at the corner desk, looking like it is working
        // (chatting with user or orchestrating subagent tasks).
        const target = BOSS_STATION;
        if (Math.hypot(char.gx - target.chairTile.x, char.gy - target.chairTile.y) > 0.25) {
          this.returnBossToDesk(char, char.profile);
        } else {
          char.gx = target.chairTile.x;
          char.gy = target.chairTile.y;
          char.facing = target.facing;
          char.path = [];
          char.fsmState = this.statusToWorkFsm(char.profile.status);
          char.currentActivityLabel = char.profile.currentTask || 'orchestrating workforce';
        }
      } else if (!this.isTaskDrivenStatus(char.profile.status)) {
        // Boss just became idle at its desk: relax briefly, then wander off
        // using the same random office activities as every other employee.
        if (
          char.profile.isOrchestrator &&
          (char.fsmState === 'WORKING' || char.fsmState === 'ERROR' || char.fsmState === 'RECOVERING')
        ) {
          char.fsmState = 'IDLE';
          char.stateTimer = 0.8 + Math.random() * 1.6;
          char.currentActivityLabel = 'finishing up at desk';
          char.path = [];
          char.targetSpot = null;
          char.pendingSequence = [];
        }

        // Non-task idle / break activity timer
        char.stateTimer -= dt;

        // Appliance animations while interacting
        if (char.fsmState === 'INTERACTING' && char.targetSpot) {
          if (char.targetSpot.id === 'fridge_spot') {
            fridgeOpen = true;
          } else if (char.targetSpot.id === 'microwave_spot') {
            if (char.stateTimer > 2.2 || char.stateTimer < 0.5) {
              microwaveOpen = true;
            } else {
              microwaveHeating = true;
            }
          } else if (char.targetSpot.id === 'coffee_spot') {
            coffeeBrewing = true;
          }
        } else if (char.fsmState === 'USING_BATHROOM') {
          bathroomOccupiedBy = char.id;
        }

        if (char.stateTimer <= 0) {
          if (char.targetSpot) {
            this.spotLocks.delete(char.targetSpot.id);
          }
          if (char.pendingSequence.length > 0) {
            this.advanceSequence(char);
          } else {
            this.scheduleRandomOfficeActivity(char);
          }
        }
      } else {
        // Task-driven character: ensure seated at desk if not walking
        const target = this.getDeskTarget(char.profile);
        if (Math.hypot(char.gx - target.tile.x, char.gy - target.tile.y) > 0.25) {
          this.interruptForTask(char, char.profile);
        } else {
          char.fsmState = this.statusToWorkFsm(char.profile.status);
        }
      }
    }

    for (const id of toDelete) {
      this.releaseLocksFor(id);
      this.characters.delete(id);
    }

    // Detect 2+ employees sitting together in the Play / TV lounge so they animate talking
    const playLoungeSitters: SimCharacter[] = [];
    for (const char of this.characters.values()) {
      char.isTalkingInPlaySpot = false;
      if (
        !char.leaving &&
        char.targetSpot?.type === 'sofa' &&
        (char.fsmState === 'SITTING' || char.fsmState === 'DRINKING')
      ) {
        playLoungeSitters.push(char);
      }
    }
    if (playLoungeSitters.length >= 2) {
      for (const sitter of playLoungeSitters) {
        sitter.isTalkingInPlaySpot = true;
        sitter.currentActivityLabel = 'chatting & watching TV';
      }
    } else if (playLoungeSitters.length === 1 && playLoungeSitters[0].fsmState === 'SITTING') {
      playLoungeSitters[0].currentActivityLabel = 'watching TV in play lounge';
    }

    this.env = {
      fridgeOpen,
      microwaveOpen,
      microwaveHeating,
      coffeeBrewing,
      bathroomDoorOpen,
      bathroomOccupiedBy,
    };
  }

  hitTest(sx: number, sy: number): SimCharacter | null {
    // Test in reverse render order (front-most character wins)
    const sorted = [...this.characters.values()].sort(
      (a, b) => b.gx + b.gy - (a.gx + a.gy)
    );
    for (const char of sorted) {
      const pos = gridToScreen(char.gx, char.gy);
      if (
        sx >= pos.sx - 15 &&
        sx <= pos.sx + 15 &&
        sy >= pos.sy - 38 &&
        sy <= pos.sy + 14
      ) {
        return char;
      }
    }
    return null;
  }

  hitTestZone(sx: number, sy: number): 'dining' | 'play' | null {
    const { gx, gy } = screenToGrid(sx, sy);
    const rx = Math.floor(gx);
    const ry = Math.floor(gy);
    if (rx >= 14 && rx <= 16 && ry >= 5 && ry <= 7) {
      return 'dining';
    }
    if (rx >= 14 && rx <= 19 && ry >= 10 && ry <= 14) {
      return 'play';
    }
    return null;
  }

  sendAgentToZone(preferredAgentId: string | null, zone: 'dining' | 'play'): string | null {
    const candidates = Array.from(this.characters.values()).filter(
      (c) => !c.leaving && !c.profile.isOrchestrator && !this.isTaskDrivenStatus(c.profile.status)
    );
    if (candidates.length === 0) return null;

    const chosen =
      (preferredAgentId ? candidates.find((c) => c.id === preferredAgentId) : undefined) ??
      candidates.find((c) => c.targetSpot?.type !== (zone === 'dining' ? 'dining' : 'sofa')) ??
      candidates[0];

    const spotType = zone === 'dining' ? 'dining' : 'sofa';
    const openSpots = ACTIVITY_SPOTS.filter(
      (s) => s.type === spotType && (!this.spotLocks.has(s.id) || this.spotLocks.get(s.id) === chosen.id)
    );
    if (openSpots.length === 0) return chosen.id;

    const spot = openSpots[Math.floor(Math.random() * openSpots.length)];
    this.releaseLocksFor(chosen.id);
    this.tryLockSpot(spot.id, chosen.id);
    chosen.pendingSequence = [
      {
        spot,
        fsmAfterArrive: zone === 'dining' ? 'EATING' : 'SITTING',
        durationSec: zone === 'dining' ? 7 : 9,
        label: zone === 'dining' ? 'eating at dining table' : 'watching TV in play lounge',
      },
    ];
    this.advanceSequence(chosen);
    return chosen.id;
  }
}
