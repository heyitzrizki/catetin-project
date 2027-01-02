import { useEffect, useRef } from 'react';

interface HeroSilkCanvasProps {
  isPlaying?: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
}

interface SilkParticle {
  u: number;
  v: number;
  speedU: number;
  size: number;
  phase: number;
  color: readonly [number, number, number];
}

const SILK_COLS = 44;
const SILK_ROWS = 22;

const SILK_PARTICLES: SilkParticle[] = Array.from({ length: 36 }, (_, p) => {
  const s1 = Math.sin(p * 12.9898) * 43758.5453;
  const s2 = Math.sin(p * 78.233 + 1.7) * 28461.1234;
  const s3 = Math.sin(p * 37.719 + 4.3) * 19532.9182;
  const r1 = s1 - Math.floor(s1);
  const r2 = s2 - Math.floor(s2);
  const r3 = s3 - Math.floor(s3);
  const color: readonly [number, number, number] =
    p % 5 === 0
      ? [20, 184, 166]
      : p % 3 === 0
        ? [251, 146, 60]
        : [245, 158, 11];
  return {
    u: 0.08 + r1 * 0.84,
    v: 0.1 + r2 * 0.8,
    speedU: (0.008 + r3 * 0.014) * (p % 2 === 0 ? 1 : -1),
    size: 1.4 + r3 * 2.5,
    phase: r1 * Math.PI * 2,
    color,
  };
});

/**
 * Hero-only 3D acoustic silk wave mesh with warm amber bokeh micro-particles,
 * tuned to approved "Sedang" intensity on crisp white background.
 */
export function HeroSilkCanvas({ isPlaying = false, containerRef }: HeroSilkCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isPlayingRef = useRef(isPlaying);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let rafId: number | null = null;
    let resizeTimer: number | null = null;
    let silkTime = 0.6;
    let lastTs: number | null = null;
    let width = 0;
    let height = 0;
    let ampBoost = 1;
    let pointerX = 0;
    let pointerY = 0;
    let targetX = 0;
    let targetY = 0;

    const projectPoint = (
      u: number,
      v: number,
      t: number,
      scrollShift: number,
      ampMult: number,
      px: number,
      py: number
    ) => {
      const nu = u * 2 - 1;
      const nv = v * 2 - 1;
      const isNarrow = width < 640;

      const twist = nu * 0.92 + scrollShift * 0.25 + py * 0.08;
      const wave1 = Math.sin(u * Math.PI * 2.35 + t * 0.65 + scrollShift * 0.55) * 0.24;
      const wave2 = Math.cos(v * Math.PI * 2.1 - t * 0.45 + nu * 1.4) * 0.17;
      const fold = Math.sin(v * Math.PI) * Math.sin(u * Math.PI * 1.65 - 0.5 + t * 0.3) * 0.22;

      const x = nu * (isNarrow ? 1.15 : 1.02) + nv * 0.18 * Math.sin(twist) + px * 0.05;
      const y = nv * 0.52 + (wave1 + wave2) * ampMult - nu * 0.18 + Math.cos(twist) * 0.12 * nv;
      const z = 0.65 + nv * 0.56 * Math.cos(twist * 0.85) + fold * ampMult;

      const fov = 2.45 / Math.max(0.85, 2.45 + z);
      const cx = width * (isNarrow ? 0.58 : 0.65);
      const cy = height * (isNarrow ? 0.27 : 0.34);
      const scale = Math.min(width * (isNarrow ? 0.72 : 0.56), isNarrow ? 390 : 620);

      return { x: cx + x * scale * fov, y: cy + y * scale * fov, z, fov };
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(320, Math.round(rect.width));
      height = Math.max(360, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (t: number) => {
      if (!width || !height) return;
      ctx!.clearRect(0, 0, width, height);

      const scrollY = Math.max(0, window.scrollY || 0);
      const scrollRatio = Math.min(1, scrollY / Math.max(1, height));
      // Approved "Sedang" intensity (intensityScale = 1.0)
      const globalFade = Math.max(0, 1 - scrollRatio * 0.85);
      if (globalFade <= 0.01) return;

      const grid: Array<Array<{ x: number; y: number; z: number; fov: number }>> = [];
      for (let r = 0; r <= SILK_ROWS; r++) {
        const v = r / SILK_ROWS;
        const rowPts = [];
        for (let c = 0; c <= SILK_COLS; c++) {
          const u = c / SILK_COLS;
          rowPts.push(projectPoint(u, v, t, scrollRatio, ampBoost, pointerX, pointerY));
        }
        grid.push(rowPts);
      }

      // Transverse cross-threads (delicate woven fabric feel)
      ctx!.lineWidth = 0.7;
      for (let c = 0; c <= SILK_COLS; c++) {
        const u = c / SILK_COLS;
        const uEdge = Math.pow(Math.sin(Math.PI * u), 0.72);
        const leftSoft = u < 0.28 ? 0.45 + (u / 0.28) * 0.55 : 1;
        for (let r = 0; r < SILK_ROWS; r++) {
          const v = (r + 0.5) / SILK_ROWS;
          const vEdge = Math.pow(Math.sin(Math.PI * v), 0.85);
          const p0 = grid[r][c];
          const p1 = grid[r + 1][c];
          const alpha = Math.min(0.32, 0.14 * uEdge * vEdge * leftSoft * p0.fov * globalFade);
          if (alpha < 0.008) continue;
          const greenMix = Math.max(0, Math.min(1, (u - 0.15) * 1.1));
          const red = Math.round(13 + greenMix * 7);
          const grn = Math.round(148 + greenMix * 36);
          const blu = Math.round(136 + (1 - greenMix) * 30);
          ctx!.strokeStyle = `rgba(${red},${grn},${blu},${alpha.toFixed(3)})`;
          ctx!.beginPath();
          ctx!.moveTo(p0.x, p0.y);
          ctx!.lineTo(p1.x, p1.y);
          ctx!.stroke();
        }
      }

      // Longitudinal silk threads (primary flowing acoustic contours)
      ctx!.lineWidth = 0.95;
      for (let r = 0; r <= SILK_ROWS; r++) {
        const v = r / SILK_ROWS;
        const vEdge = Math.pow(Math.sin(Math.PI * v), 0.82);
        const red = Math.round(13 + v * 7);
        const grn = Math.round(148 + v * 28);
        const blu = Math.round(136 + (1 - v) * 30);
        for (let c = 0; c < SILK_COLS; c++) {
          const u = (c + 0.5) / SILK_COLS;
          const uEdge = Math.pow(Math.sin(Math.PI * u), 0.68);
          const leftSoft = u < 0.32 ? 0.4 + (u / 0.32) * 0.6 : 1;
          const p0 = grid[r][c];
          const p1 = grid[r][c + 1];
          const depthBoost = 0.72 + (1 - Math.min(1, Math.max(0, p0.z))) * 0.45;
          const alpha = Math.min(0.46, 0.25 * uEdge * vEdge * leftSoft * depthBoost * globalFade);
          if (alpha < 0.008) continue;
          ctx!.strokeStyle = `rgba(${red},${grn},${blu},${alpha.toFixed(3)})`;
          ctx!.beginPath();
          ctx!.moveTo(p0.x, p0.y);
          ctx!.lineTo(p1.x, p1.y);
          ctx!.stroke();
        }
      }

      // Warm amber-coral & teal bokeh micro-particles
      for (const pt of SILK_PARTICLES) {
        const pu = (pt.u + t * pt.speedU + 10) % 1;
        const pv = pt.v + Math.sin(t * 0.5 + pt.phase) * 0.03;
        const edge = Math.sin(Math.PI * pu) * Math.sin(Math.PI * Math.max(0.02, Math.min(0.98, pv)));
        const twinkle = 0.55 + 0.45 * Math.sin(t * 1.4 + pt.phase);
        const pAlpha = Math.min(0.68, 0.56 * edge * twinkle * globalFade);
        if (pAlpha < 0.02) continue;

        const proj = projectPoint(pu, pv, t, scrollRatio, ampBoost, pointerX, pointerY);
        const rad = pt.size * (0.8 + proj.fov * 0.55) * 1.15;
        const rgb = `${pt.color[0]},${pt.color[1]},${pt.color[2]}`;

        const glow = ctx!.createRadialGradient(proj.x, proj.y, 0, proj.x, proj.y, rad * 2.8);
        glow.addColorStop(0, `rgba(${rgb},${pAlpha.toFixed(3)})`);
        glow.addColorStop(0.45, `rgba(${rgb},${(pAlpha * 0.34).toFixed(3)})`);
        glow.addColorStop(1, `rgba(${rgb},0)`);
        ctx!.fillStyle = glow;
        ctx!.beginPath();
        ctx!.arc(proj.x, proj.y, rad * 2.8, 0, Math.PI * 2);
        ctx!.fill();

        ctx!.fillStyle = `rgba(${rgb},${Math.min(0.88, pAlpha * 1.3).toFixed(3)})`;
        ctx!.beginPath();
        ctx!.arc(proj.x, proj.y, Math.max(0.9, rad * 0.45), 0, Math.PI * 2);
        ctx!.fill();
      }
    };

    const tick = (ts: number) => {
      if (document.hidden || (window.scrollY || 0) > container.offsetHeight + 120) {
        rafId = null;
        return;
      }
      if (lastTs !== null) {
        const dt = Math.min(0.05, (ts - lastTs) / 1000);
        silkTime += dt * 0.72;
      }
      lastTs = ts;
      const targetAmp = isPlayingRef.current ? 1.25 : 1.0;
      ampBoost += (targetAmp - ampBoost) * 0.06;
      pointerX += (targetX - pointerX) * 0.05;
      pointerY += (targetY - pointerY) * 0.05;
      draw(silkTime);
      rafId = requestAnimationFrame(tick);
    };

    const syncLoop = () => {
      const inRange = !document.hidden && (window.scrollY || 0) <= container.offsetHeight + 120;
      if (reduceMotion) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (inRange) draw(0.6);
        return;
      }
      if (inRange && rafId === null) {
        lastTs = null;
        rafId = requestAnimationFrame(tick);
      } else if (!inRange && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (reduceMotion || window.innerWidth < 768) return;
      const rect = container.getBoundingClientRect();
      targetX = ((e.clientX - rect.left) / rect.width - 0.5) * 1.6;
      targetY = ((e.clientY - rect.top) / rect.height - 0.5) * 1.2;
    };

    const handlePointerLeave = () => {
      targetX = 0;
      targetY = 0;
    };

    const handleResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resize();
        draw(silkTime);
      }, 120);
    };

    resize();
    draw(silkTime);
    syncLoop();

    window.addEventListener('scroll', syncLoop, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', syncLoop, { passive: true });
    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener('scroll', syncLoop);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', syncLoop);
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [containerRef]);

  return (
    <canvas
      ref={canvasRef}
      id="hero-silk-canvas"
      aria-hidden="true"
      className="absolute inset-0 h-full w-full pointer-events-none z-0"
    />
  );
}
