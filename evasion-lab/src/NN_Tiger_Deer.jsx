import React, { useRef, useEffect, useState, useCallback } from "react";

/**
 * EvasionNetworkLab
 * -----------------
 * A 2D predator–prey simulation that demonstrates how "neural-network depth"
 * (1–5 layers) maps to the evasion intelligence of prey. No real network is
 * trained — each depth tier is a hand-authored steering behavior chosen to
 * reproduce the *behaviour* a network of that capacity would exhibit.
 *
 *   L1     · Reflex only     — flee straight from the tiger, zero wall model.
 *   L2–L3  · Wall-aware      — flee + a 50px wall-repulsion field.
 *   L4–L5  · Strategic       — map open space, orbit, juke, run wide circles.
 *
 * All simulation state lives in refs (mutated every frame) so the rAF loop
 * never triggers React re-renders. Only the HUD numbers are mirrored into
 * React state, and only a few times per second.
 */

// ---- Arena + tuning constants -------------------------------------------
const W = 800;
const H = 600;
const WALL_MARGIN = 50; // danger zone thickness / repulsion range
const NUM_DEER = 10;

const TIGER_SPEED = 2.35;
const DEER_SPEED = 2.78; // prey slightly faster so intelligence, not speed, decides survival
const TIGER_R = 13;
const DEER_R = 9;
const CATCH_DIST = TIGER_R + DEER_R - 3;

const TRAIL_LEN = 34;

// ---- Palette (telemetry console) ----------------------------------------
const C = {
  bg: "#0b1220",
  arena: "#0d1526",
  grid: "rgba(120,150,200,0.06)",
  gridStrong: "rgba(120,150,200,0.11)",
  tiger: "#ff6a3d",
  tigerDark: "#c23c1c",
  deer: "#5fd48b",
  deerDark: "#2f8f5b",
  trail: "#38e6b0",
  target: "#38bdf8",
  danger: "#ef4444",
  amber: "#f5b642",
  text: "#e8eef7",
  muted: "#7d8ba5",
  panel: "#0f1829",
  border: "#1f2d47",
};

// ---- Small vector helpers -----------------------------------------------
const len = (x, y) => Math.hypot(x, y) || 1;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Map slider (1..5) to a tier: 1 -> reflex, 2/3 -> wall-aware, 4/5 -> strategic
function tierOf(layers) {
  if (layers <= 1) return 1;
  if (layers <= 3) return 2;
  return 3;
}
const TIER_META = {
  1: {
    tag: "L1 · REFLEX ONLY",
    color: C.tiger,
    blurb: "One input: the tiger. Flees in a straight line away from it. No wall model, so it corners itself and dies.",
  },
  2: {
    tag: "L2–3 · WALL-AWARE",
    color: C.amber,
    blurb: "Adds a wall-repulsion field within 50px of any edge. Slides along walls and escapes corners.",
  },
  3: {
    tag: "L4–5 · STRATEGIC EVASION",
    color: C.target,
    blurb: "Maps the arena, seeks the safest open quadrant, and orbits — baiting and juking the tiger in wide circles.",
  },
};

// ---- Entity factories ----------------------------------------------------
function makeSim() {
  const tiger = { x: W / 2, y: H / 2, vx: 0, vy: -1, heading: -Math.PI / 2 };
  const deer = [];
  for (let i = 0; i < NUM_DEER; i++) {
    // spawn around the ring, away from centre tiger
    const a = (i / NUM_DEER) * Math.PI * 2;
    const r = 210 + Math.random() * 40;
    deer.push({
      x: clamp(W / 2 + Math.cos(a) * r, DEER_R + 4, W - DEER_R - 4),
      y: clamp(H / 2 + Math.sin(a) * r, DEER_R + 4, H - DEER_R - 4),
      vx: Math.cos(a) * DEER_SPEED,
      vy: Math.sin(a) * DEER_SPEED,
      heading: a,
      alive: true,
      trail: [],
      target: null,
    });
  }
  return { tiger, deer, particles: [], startTime: performance.now(), frozenTime: null };
}

// ---- Steering: wall repulsion (shared by tiers 2 & 3) --------------------
function wallForce(x, y, strength) {
  let fx = 0, fy = 0;
  if (x < WALL_MARGIN) fx += ((WALL_MARGIN - x) / WALL_MARGIN) * strength;
  if (x > W - WALL_MARGIN) fx -= ((x - (W - WALL_MARGIN)) / WALL_MARGIN) * strength;
  if (y < WALL_MARGIN) fy += ((WALL_MARGIN - y) / WALL_MARGIN) * strength;
  if (y > H - WALL_MARGIN) fy -= ((y - (H - WALL_MARGIN)) / WALL_MARGIN) * strength;
  return [fx, fy];
}

// ---- Steering: strategic open-space target (tier 3) ----------------------
const GRID_COLS = 7;
const GRID_ROWS = 5;
function bestOpenTarget(tiger) {
  let best = null, bestScore = -Infinity;
  for (let gx = 0; gx < GRID_COLS; gx++) {
    for (let gy = 0; gy < GRID_ROWS; gy++) {
      const px = ((gx + 0.5) / GRID_COLS) * W;
      const py = ((gy + 0.5) / GRID_ROWS) * H;
      const dTiger = Math.hypot(px - tiger.x, py - tiger.y);
      const dWall = Math.min(px, W - px, py, H - py);
      // maximise distance from tiger AND from walls simultaneously
      const score = dTiger * 0.65 + dWall * 1.5;
      if (score > bestScore) {
        bestScore = score;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}

// ---- Per-deer desired velocity, by tier ---------------------------------
function steerDeer(d, tiger, tier) {
  let dx = d.x - tiger.x;
  let dy = d.y - tiger.y;
  const dist = len(dx, dy);
  const awayX = dx / dist;
  const awayY = dy / dist;

  let vx, vy;

  if (tier === 1) {
    // Reflex: pure flee, no wall awareness.
    vx = awayX;
    vy = awayY;
    d.target = null;
  } else if (tier === 2) {
    // Wall-aware: flee + repulsion field.
    const [wfx, wfy] = wallForce(d.x, d.y, 2.2);
    vx = awayX * 1.0 + wfx;
    vy = awayY * 1.0 + wfy;
    d.target = null;
  } else {
    // Strategic: seek safest open cell + predictive flee + tangential orbit.
    const target = bestOpenTarget(tiger);
    d.target = target;
    let sx = target.x - d.x, sy = target.y - d.y;
    const sl = len(sx, sy); sx /= sl; sy /= sl;

    // predictive flee: run from where the tiger is heading
    const ftx = d.x - (tiger.x + tiger.vx * 16);
    const fty = d.y - (tiger.y + tiger.vy * 16);
    const fl = len(ftx, fty);

    // tangential orbit: perpendicular to the deer→tiger line (consistent spin)
    const spin = (d.x * tiger.vy - d.y * tiger.vx) >= 0 ? 1 : -1;
    const ox = -awayY * spin;
    const oy = awayX * spin;

    const [wfx, wfy] = wallForce(d.x, d.y, 1.6);
    // stronger orbit when the tiger is close (that's when jukes read)
    const proximity = clamp(1 - dist / 320, 0, 1);

    vx = sx * 0.55 + (ftx / fl) * 0.35 + ox * (0.4 + proximity * 0.7) + wfx;
    vy = sy * 0.55 + (fty / fl) * 0.35 + oy * (0.4 + proximity * 0.7) + wfy;
  }

  const l = len(vx, vy);
  return [(vx / l) * DEER_SPEED, (vy / l) * DEER_SPEED];
}

// ---- Rendering: stylised top-down animals --------------------------------
function drawTiger(ctx, t) {
  ctx.save();
  ctx.translate(t.x, t.y);
  ctx.rotate(t.heading);

  // soft glow
  ctx.shadowColor = "rgba(255,106,61,0.55)";
  ctx.shadowBlur = 16;

  // tail
  ctx.strokeStyle = C.tigerDark;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-13, 0);
  ctx.quadraticCurveTo(-24, -6, -26, -12);
  ctx.stroke();

  ctx.shadowBlur = 0;

  // body
  ctx.fillStyle = C.tiger;
  ctx.beginPath();
  ctx.ellipse(0, 0, 16, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  // stripes
  ctx.strokeStyle = "rgba(40,15,5,0.55)";
  ctx.lineWidth = 2;
  for (const sx of [-6, 0, 6]) {
    ctx.beginPath();
    ctx.moveTo(sx, -8);
    ctx.lineTo(sx, 8);
    ctx.stroke();
  }

  // head
  ctx.fillStyle = C.tiger;
  ctx.beginPath();
  ctx.arc(16, 0, 8, 0, Math.PI * 2);
  ctx.fill();
  // ears
  ctx.fillStyle = C.tigerDark;
  ctx.beginPath(); ctx.arc(14, -6, 2.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(14, 6, 2.6, 0, Math.PI * 2); ctx.fill();
  // eyes
  ctx.fillStyle = "#1a0a04";
  ctx.beginPath(); ctx.arc(20, -3, 1.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(20, 3, 1.4, 0, Math.PI * 2); ctx.fill();

  ctx.restore();
}

function drawDeer(ctx, d) {
  ctx.save();
  ctx.translate(d.x, d.y);
  ctx.rotate(d.heading);

  // body
  ctx.fillStyle = C.deer;
  ctx.beginPath();
  ctx.ellipse(0, 0, 11, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // tail flash
  ctx.fillStyle = "#eafff2";
  ctx.beginPath(); ctx.arc(-11, 0, 2.2, 0, Math.PI * 2); ctx.fill();

  // neck + head
  ctx.strokeStyle = C.deerDark;
  ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(15, 0); ctx.stroke();
  ctx.fillStyle = C.deer;
  ctx.beginPath(); ctx.arc(16, 0, 4, 0, Math.PI * 2); ctx.fill();

  // antlers
  ctx.strokeStyle = "#d7f7e4";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(17, -2); ctx.lineTo(21, -5); ctx.moveTo(19, -4); ctx.lineTo(22, -3);
  ctx.moveTo(17, 2); ctx.lineTo(21, 5); ctx.moveTo(19, 4); ctx.lineTo(22, 3);
  ctx.stroke();

  ctx.restore();
}

// -------------------------------------------------------------------------
export default function EvasionNetworkLab() {
  const canvasRef = useRef(null);
  const simRef = useRef(makeSim());
  const layersRef = useRef(1);
  const runningRef = useRef(true);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const hudTsRef = useRef(0);

  const [layers, setLayers] = useState(1);
  const [running, setRunning] = useState(true);
  const [hud, setHud] = useState({ ms: 0, alive: NUM_DEER });

  const restart = useCallback(() => {
    simRef.current = makeSim();
    setHud({ ms: 0, alive: NUM_DEER });
    runningRef.current = true;
    setRunning(true);
  }, []);

  const onLayers = useCallback((v) => {
    layersRef.current = v;
    setLayers(v); // real-time behaviour change, no restart
  }, []);

  const toggleRun = useCallback(() => {
    runningRef.current = !runningRef.current;
    setRunning(runningRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const step = (dt, tier) => {
      const s = simRef.current;
      const { tiger, deer } = s;

      // ---- Deer ----
      let alive = 0;
      for (const d of deer) {
        if (!d.alive) continue;
        alive++;
        const [tvx, tvy] = steerDeer(d, tiger, tier);
        // smooth turning -> curved paths & wide circles
        d.vx += (tvx - d.vx) * 0.16;
        d.vy += (tvy - d.vy) * 0.16;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        // boundary: clamp + zero the component into the wall (slide)
        if (d.x < DEER_R) { d.x = DEER_R; if (d.vx < 0) d.vx = 0; }
        if (d.x > W - DEER_R) { d.x = W - DEER_R; if (d.vx > 0) d.vx = 0; }
        if (d.y < DEER_R) { d.y = DEER_R; if (d.vy < 0) d.vy = 0; }
        if (d.y > H - DEER_R) { d.y = H - DEER_R; if (d.vy > 0) d.vy = 0; }
        if (Math.hypot(d.vx, d.vy) > 0.05) d.heading = Math.atan2(d.vy, d.vx);
        // trail
        d.trail.push(d.x, d.y);
        if (d.trail.length > TRAIL_LEN * 2) d.trail.splice(0, 2);
      }

      // ---- Tiger: chase closest living deer ----
      let closest = null, cd = Infinity;
      for (const d of deer) {
        if (!d.alive) continue;
        const dd = (d.x - tiger.x) ** 2 + (d.y - tiger.y) ** 2;
        if (dd < cd) { cd = dd; closest = d; }
      }
      if (closest) {
        const ang = Math.atan2(closest.y - tiger.y, closest.x - tiger.x);
        const dvx = Math.cos(ang) * TIGER_SPEED;
        const dvy = Math.sin(ang) * TIGER_SPEED;
        tiger.vx += (dvx - tiger.vx) * 0.09; // slight lag so jukes work
        tiger.vy += (dvy - tiger.vy) * 0.09;
        tiger.x += tiger.vx * dt;
        tiger.y += tiger.vy * dt;
        if (tiger.x < TIGER_R) { tiger.x = TIGER_R; if (tiger.vx < 0) tiger.vx = 0; }
        if (tiger.x > W - TIGER_R) { tiger.x = W - TIGER_R; if (tiger.vx > 0) tiger.vx = 0; }
        if (tiger.y < TIGER_R) { tiger.y = TIGER_R; if (tiger.vy < 0) tiger.vy = 0; }
        if (tiger.y > H - TIGER_R) { tiger.y = H - TIGER_R; if (tiger.vy > 0) tiger.vy = 0; }
        if (Math.hypot(tiger.vx, tiger.vy) > 0.05) tiger.heading = Math.atan2(tiger.vy, tiger.vx);

        // ---- Collisions ----
        for (const d of deer) {
          if (!d.alive) continue;
          if (Math.hypot(d.x - tiger.x, d.y - tiger.y) < CATCH_DIST) {
            d.alive = false;
            for (let i = 0; i < 16; i++) {
              const a = Math.random() * Math.PI * 2;
              const sp = 1 + Math.random() * 3;
              s.particles.push({ x: d.x, y: d.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1 });
            }
          }
        }
      }

      // ---- Particles ----
      for (const p of s.particles) {
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.vx *= 0.94; p.vy *= 0.94;
        p.life -= 0.03 * dt;
      }
      s.particles = s.particles.filter((p) => p.life > 0);

      // ---- Survival clock ----
      if (alive > 0) s.frozenTime = null;
      else if (s.frozenTime == null) s.frozenTime = performance.now();

      return alive;
    };

    const draw = (tier, aliveCount) => {
      const s = simRef.current;
      // arena
      ctx.fillStyle = C.arena;
      ctx.fillRect(0, 0, W, H);

      // radar grid
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      for (let x = 40; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 40; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.strokeStyle = C.gridStrong;
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H);
      ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

      // wall danger zone (only meaningful from tier 2 up, but always drawn faintly)
      const dz = tier === 1 ? 0.04 : 0.09;
      ctx.fillStyle = `rgba(239,68,68,${dz})`;
      ctx.fillRect(0, 0, W, WALL_MARGIN);
      ctx.fillRect(0, H - WALL_MARGIN, W, WALL_MARGIN);
      ctx.fillRect(0, 0, WALL_MARGIN, H);
      ctx.fillRect(W - WALL_MARGIN, 0, WALL_MARGIN, H);
      ctx.strokeStyle = `rgba(239,68,68,${tier === 1 ? 0.15 : 0.3})`;
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1;
      ctx.strokeRect(WALL_MARGIN, WALL_MARGIN, W - 2 * WALL_MARGIN, H - 2 * WALL_MARGIN);
      ctx.setLineDash([]);

      // trails
      for (const d of s.deer) {
        const t = d.trail;
        if (t.length < 4) continue;
        for (let i = 2; i < t.length; i += 2) {
          const a = (i / t.length) * 0.5;
          ctx.strokeStyle = `rgba(56,230,176,${a})`;
          ctx.lineWidth = (i / t.length) * 2.4;
          ctx.beginPath();
          ctx.moveTo(t[i - 2], t[i - 1]);
          ctx.lineTo(t[i], t[i + 1]);
          ctx.stroke();
        }
      }

      // strategic target markers + tether
      if (tier === 3) {
        for (const d of s.deer) {
          if (!d.alive || !d.target) continue;
          ctx.strokeStyle = "rgba(56,189,248,0.22)";
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 5]);
          ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.target.x, d.target.y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = C.target;
          ctx.beginPath();
          ctx.moveTo(d.target.x - 5, d.target.y); ctx.lineTo(d.target.x + 5, d.target.y);
          ctx.moveTo(d.target.x, d.target.y - 5); ctx.lineTo(d.target.x, d.target.y + 5);
          ctx.stroke();
        }
      }

      // particles
      for (const p of s.particles) {
        ctx.fillStyle = `rgba(255,106,61,${clamp(p.life, 0, 1)})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.2 * p.life + 0.5, 0, Math.PI * 2); ctx.fill();
      }

      // deer + tiger
      for (const d of s.deer) if (d.alive) drawDeer(ctx, d);
      drawTiger(ctx, s.tiger);

      // on-canvas readout (top-right)
      const ms = s.frozenTime != null ? s.frozenTime - s.startTime : performance.now() - s.startTime;
      ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "right";
      ctx.fillStyle = aliveCount > 0 ? C.text : C.tiger;
      ctx.fillText(fmt(ms), W - 14, 24);
      ctx.fillStyle = C.muted;
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(`${aliveCount}/${NUM_DEER} DEER`, W - 14, 40);
      ctx.textAlign = "left";
    };

    const loop = (ts) => {
      rafRef.current = requestAnimationFrame(loop);
      if (!lastTsRef.current) lastTsRef.current = ts;
      let dt = (ts - lastTsRef.current) / 16.667; // normalise to 60fps units
      lastTsRef.current = ts;
      dt = clamp(dt, 0, 3);

      const tier = tierOf(layersRef.current);
      let alive = 0;
      const s = simRef.current;
      alive = s.deer.filter((d) => d.alive).length;
      if (runningRef.current) alive = step(dt, tier);
      draw(tier, alive);

      // mirror HUD into React ~8x/sec
      if (ts - hudTsRef.current > 120) {
        hudTsRef.current = ts;
        const ms = s.frozenTime != null ? s.frozenTime - s.startTime : performance.now() - s.startTime;
        setHud({ ms, alive });
      }
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  const tier = tierOf(layers);
  const meta = TIER_META[tier];

  return (
    <div className="enl-root">
      <style>{css}</style>

      <div className="enl-shell">
        {/* ---- Console ---- */}
        <aside className="enl-panel">
          <header className="enl-head">
            <div className="enl-dot" />
            <div>
              <h1 className="enl-title">Evasion Network Lab</h1>
              <p className="enl-sub">Network depth vs. prey survival</p>
            </div>
          </header>

          <section className="enl-block">
            <div className="enl-row">
              <label className="enl-label" htmlFor="layers">Network depth</label>
              <span className="enl-val">{layers} {layers === 1 ? "layer" : "layers"}</span>
            </div>
            <input
              id="layers"
              className="enl-slider"
              type="range"
              min={1}
              max={5}
              step={1}
              value={layers}
              onChange={(e) => onLayers(Number(e.target.value))}
            />
            <div className="enl-ticks">
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} className={n === layers ? "on" : ""}>{n}</span>
              ))}
            </div>

            <div className="enl-tier" style={{ borderColor: meta.color }}>
              <span className="enl-tier-tag" style={{ color: meta.color }}>{meta.tag}</span>
              <p className="enl-tier-blurb">{meta.blurb}</p>
            </div>
          </section>

          <section className="enl-stats">
            <div className="enl-stat">
              <span className="enl-stat-k">Survival time</span>
              <span
                className="enl-stat-v big"
                style={{ color: hud.alive > 0 ? C.text : C.tiger }}
              >
                {fmt(hud.ms)}
              </span>
            </div>
            <div className="enl-stat">
              <span className="enl-stat-k">Deer alive</span>
              <span className="enl-stat-v">{hud.alive} <em>/ {NUM_DEER}</em></span>
            </div>
          </section>

          <div className="enl-actions">
            <button className="enl-btn primary" onClick={restart}>Restart run</button>
            <button className="enl-btn" onClick={toggleRun}>{running ? "Pause" : "Resume"}</button>
          </div>

          <section className="enl-legend">
            <LegendItem color={C.tiger} label="Tiger (predator)" />
            <LegendItem color={C.deer} label="Deer (prey)" />
            <LegendItem color={C.trail} label="Deer trail" />
            <LegendItem color={C.target} label="Open-space target (L4–5)" />
            <LegendItem color={C.danger} label="Wall danger zone" />
          </section>
        </aside>

        {/* ---- Arena ---- */}
        <main className="enl-arena-wrap">
          <canvas
            ref={canvasRef}
            className="enl-canvas"
            style={{ width: "100%", aspectRatio: `${W} / ${H}` }}
          />
        </main>
      </div>
    </div>
  );
}

function LegendItem({ color, label }) {
  return (
    <div className="enl-leg">
      <span className="enl-swatch" style={{ background: color }} />
      <span>{label}</span>
    </div>
  );
}

// mm:ss.cs
function fmt(ms) {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

const css = `
.enl-root{
  --bg:${C.bg};--panel:${C.panel};--border:${C.border};--text:${C.text};--muted:${C.muted};--amber:${C.amber};
  min-height:100%;background:
    radial-gradient(1200px 600px at 80% -10%, rgba(56,189,248,0.06), transparent 60%),
    radial-gradient(900px 500px at -10% 110%, rgba(255,106,61,0.06), transparent 60%),
    var(--bg);
  color:var(--text);
  font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
  padding:22px;box-sizing:border-box;
}
.enl-shell{display:flex;gap:20px;max-width:1180px;margin:0 auto;align-items:flex-start;}
.enl-panel{
  flex:0 0 300px;background:linear-gradient(180deg,#101b30,#0c1424);
  border:1px solid var(--border);border-radius:16px;padding:18px;
  box-shadow:0 24px 60px -30px rgba(0,0,0,0.8);
}
.enl-head{display:flex;gap:11px;align-items:center;margin-bottom:20px;}
.enl-dot{width:10px;height:10px;border-radius:50%;background:${C.deer};box-shadow:0 0 12px ${C.deer};flex:0 0 auto;}
.enl-title{font-size:17px;font-weight:700;margin:0;letter-spacing:-0.01em;}
.enl-sub{font-size:12px;color:var(--muted);margin:2px 0 0;}
.enl-block{margin-bottom:20px;}
.enl-row{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;}
.enl-label{font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:var(--muted);}
.enl-val{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;color:var(--amber);}
.enl-slider{-webkit-appearance:none;appearance:none;width:100%;height:5px;border-radius:99px;
  background:linear-gradient(90deg,${C.tiger},${C.amber},${C.target});outline:none;margin:2px 0;}
.enl-slider::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;
  background:#fff;border:3px solid #0c1424;box-shadow:0 2px 8px rgba(0,0,0,.6);cursor:pointer;}
.enl-slider::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:3px solid #0c1424;cursor:pointer;}
.enl-ticks{display:flex;justify-content:space-between;font-family:ui-monospace,monospace;font-size:11px;color:#3f4d68;margin:4px 2px 14px;}
.enl-ticks .on{color:var(--text);font-weight:700;}
.enl-tier{border-left:3px solid;border-radius:8px;background:rgba(255,255,255,0.02);padding:10px 12px;}
.enl-tier-tag{font-family:ui-monospace,monospace;font-size:11px;font-weight:700;letter-spacing:0.06em;}
.enl-tier-blurb{font-size:12.5px;line-height:1.5;color:#b9c4d8;margin:6px 0 0;}
.enl-stats{display:flex;gap:10px;margin-bottom:16px;}
.enl-stat{flex:1;background:rgba(255,255,255,0.02);border:1px solid var(--border);border-radius:10px;padding:11px 12px;}
.enl-stat-k{display:block;font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted);margin-bottom:6px;}
.enl-stat-v{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:16px;font-weight:600;}
.enl-stat-v.big{font-size:22px;}
.enl-stat-v em{color:var(--muted);font-style:normal;font-size:13px;}
.enl-actions{display:flex;gap:10px;margin-bottom:18px;}
.enl-btn{flex:1;padding:10px;border-radius:9px;border:1px solid var(--border);background:#0e1930;
  color:var(--text);font-size:13px;font-weight:600;cursor:pointer;transition:.15s;}
.enl-btn:hover{background:#152441;border-color:#2c3e60;}
.enl-btn.primary{background:${C.amber};color:#241a06;border-color:${C.amber};}
.enl-btn.primary:hover{filter:brightness(1.08);}
.enl-legend{display:grid;gap:8px;border-top:1px solid var(--border);padding-top:14px;}
.enl-leg{display:flex;align-items:center;gap:9px;font-size:12px;color:#b9c4d8;}
.enl-swatch{width:11px;height:11px;border-radius:3px;flex:0 0 auto;}
.enl-arena-wrap{flex:1;min-width:0;border:1px solid var(--border);border-radius:16px;overflow:hidden;
  box-shadow:0 24px 60px -30px rgba(0,0,0,0.8);background:${C.arena};}
.enl-canvas{display:block;}
@media (max-width:820px){
  .enl-shell{flex-direction:column;}
  .enl-panel{flex:1 1 auto;width:100%;box-sizing:border-box;}
}
`;
