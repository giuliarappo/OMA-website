import { Graphics, isMobile } from "pixi.js";
import { overlaps, type Rect } from "./utils_graphics";

export const PLAYER_WIDTH = 24;
export const PLAYER_HEIGHT = 48;
export const PLAYER_SPAWN_X = 100;

const GRAVITY = 1500;
const WALK_SPEED = 250;
const JUMP_SPEED = 700;

const FALL = isMobile ? 700 : 650;

// --- Animazione (da regolare a gusto) ---
const STRIDE_PER_PX = 0.08; // fase del passo per pixel percorso: più basso = passi più lunghi e lenti
const STEP = 4;             // apertura delle gambe (px)
const LIFT = 3;             // altezza del piede sollevato (px)
const ARM_SWING = 3;        // oscillazione delle braccia (px)
const OUTLINE: number | null = 0x050505; // contorno di testa/busto; null = nessun contorno

export type InputState = { left: boolean; right: boolean; jump: boolean };
type Facing = 1 | -1;

type Pose = {
  facing: Facing;
  arm: number;   // oscillazione braccia
  bob: number;   // 0 o -1: il busto si alza quando le gambe si incrociano
  stepA: number; // apertura gamba A (la gamba B è l'opposto)
  liftA: number; // sollevamento piede A
  liftB: number; // sollevamento piede B
};

// Si disegna sempre "guardando a destra"; box() specchia le x se guarda a sinistra
function drawPlayer(g: Graphics, pose: Pose) {
  const { facing, arm, bob, stepA, liftA, liftB } = pose;

  const box = (x: number, y: number, w: number, h: number, color: number, outline = false) => {
    const px = facing === 1 ? x : PLAYER_WIDTH - x - w;
    if (outline && OUTLINE !== null) {
      g.rect(px - 1, y - 1, w + 2, h + 2).fill({ color: OUTLINE });
    }
    g.rect(px, y, w, h).fill({ color });
  };

  const leg = (hipX: number, step: number, lift: number) => {
    box(hipX + Math.trunc(step / 2), 31 + bob, 5, 8 - bob, 0xffffff); // coscia
    box(hipX + step, 38 - lift, 5, 7, 0xd8d8d8);                      // stinco
    box(hipX + step, 45 - lift, 7, 3, 0xffffff);                      // scarpa (punta in avanti)
  };

  g.clear();

  // Testa
  box(5, 6 + bob, 14, 12, 0xffffff, true);
  box(5, 2 + bob, 14, 5, 0xd0d0d0);   // cappello
  box(16, 6 + bob, 8, 3, 0xffffff);   // visiera
  box(8, 10 + bob, 3, 3, 0x080808);   // occhi
  box(14, 10 + bob, 3, 3, 0x080808);

  // Busto
  box(5, 18 + bob, 14, 14, 0xf2f2f2, true);

  // Braccia (quella sinistra va col contrario della destra)
  box(0, 20 + bob, 5, 8, 0xd0d0d0);
  box(0 - arm, 27 + bob, 5, 6, 0xc0c0c0);
  box(19, 20 + bob, 5, 8, 0xd0d0d0);
  box(19 + arm, 27 + bob, 5, 6, 0xc0c0c0);

  // Gambe
  leg(6, stepA, liftA);
  leg(13, -stepA, liftB);

  g.zIndex = 1;
}

export class Player {
  readonly view = new Graphics({ label: "player", roundPixels: true });

  x: number;
  y: number;
  vx = 0;
  vy = 0;
  grounded = true;
  onFall?: () => void;
  onJump?: () => void;
  onLand?: () => void;

  private spawn: { x: number; y: number };
  private world: { width: number; height: number };
  private facing: Facing = 1;
  private stride = 0;          // fase del passo, legata ai pixel percorsi
  private jumpLocked = false;  // un salto per ogni pressione del tasto
  private drawnKey = "";       // evita di ridisegnare se la posa non cambia
  private isFalling = false;

  constructor(
    spawn: { x: number; y: number },
    world: { width: number; height: number },
  ) {
    this.spawn = spawn;
    this.world = world;
    this.x = spawn.x;
    this.y = spawn.y;
    this.render();
  }

  /** Rettangolo del personaggio (per porte e collisioni). */
  get rect(): Rect {
    return { x: this.x, y: this.y, w: PLAYER_WIDTH, h: PLAYER_HEIGHT };
  }

  respawn() {
    this.x = this.spawn.x;
    this.y = this.spawn.y;
    this.vx = 0;
    this.vy = 0;
    this.jumpLocked = false;
    this.isFalling = false;
  }

  update(dt: number, input: InputState, platforms: Rect[]) {
    const wasGrounded = this.grounded;
    // Movimento orizzontale con un po' di inerzia
    const direction = Number(input.right) - Number(input.left);
    this.vx += (direction * WALK_SPEED - this.vx) * Math.min(1, dt * 12);
    if (direction !== 0) this.facing = direction > 0 ? 1 : -1;

    // Salto
    if (input.jump && this.grounded && !this.jumpLocked) {
      this.vy = -JUMP_SPEED;
      this.grounded = false;
      this.jumpLocked = true;
      this.onJump?.();
    }
    if (!input.jump) this.jumpLocked = false;

    this.vy += GRAVITY * dt;

    const previousBottom = this.y + PLAYER_HEIGHT;
    this.x += this.vx * dt;
    this.x = Math.max(0, Math.min(this.world.width - PLAYER_WIDTH, this.x));
    this.y += this.vy * dt;
    this.grounded = false;

    // Si atterra sulle piattaforme solo dall'alto
    if (this.vy >= 0) {
      for (const platform of platforms) {
        if (previousBottom <= platform.y && overlaps(this.rect, platform)) {
          this.y = platform.y - PLAYER_HEIGHT;
          this.vy = 0;
          this.grounded = true;
          if (!wasGrounded) this.onLand?.();
          break;
        }
      }
    }
    if (!this.isFalling && this.y > FALL) {
      this.onFall?.();
      this.isFalling = true;
    }

    // Caduto fuori dal mondo: riparte dallo spawn
    if (this.y > this.world.height + 120) this.respawn();

    // Il passo avanza in base alla distanza percorsa, non al tempo
    const speed = Math.abs(this.vx);
    if (this.grounded && speed > 12) this.stride += speed * dt * STRIDE_PER_PX;
    else if (this.grounded) this.stride = 0;

    this.render();
  }

  // Aggiorna posizione e posa sullo schermo
  private render() {
    const still = this.grounded && Math.abs(this.vx) <= 12;
    const p = this.grounded ? this.stride : Math.PI / 4; // in aria: posa di salto
    const s = still ? 0 : Math.sin(p);
    const c = still ? 0 : Math.cos(p);

    const pose: Pose = {
      facing: this.facing,
      arm: Math.round(s * ARM_SWING),
      bob: still ? 0 : -Math.round(1 - Math.abs(s)),
      stepA: Math.round(s * STEP),
      liftA: Math.round(Math.max(0, c) * LIFT),   // piede alzato mentre la gamba va avanti
      liftB: Math.round(Math.max(0, -c) * LIFT),
    };

    const key = `${pose.facing}|${pose.arm}|${pose.bob}|${pose.stepA}|${pose.liftA}|${pose.liftB}`;
    if (key !== this.drawnKey) {
      this.drawnKey = key;
      drawPlayer(this.view, pose);
    }

    this.view.position.set(Math.round(this.x), Math.round(this.y));
  }

  moveTo(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.render();
  }
}