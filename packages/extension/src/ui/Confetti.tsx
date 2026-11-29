import React, { useEffect, useRef } from "react";

/**
 * A short confetti burst (canvas, no dependency) in the brand palette. Plays once when mounted, then calls onDone.
 * Skipped entirely for people who prefer reduced motion. Never blocks clicks.
 */
const COLORS = ["#E0712A", "#F2A65A", "#FAD9BF", "#C9561B", "#1A8F4C", "#2E6BE6", "#FFFFFF"];

export function Confetti({ onDone, pieces = 140, durationMs = 2600 }: { onDone?: () => void; pieces?: number; durationMs?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { onDone?.(); return; }
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.scale(dpr, dpr);
    // Two bursts from the lower corners, angled towards the middle.
    const parts = Array.from({ length: pieces }, (_, i) => {
      const left = i % 2 === 0;
      const angle = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.9;
      const speed = 9 + Math.random() * 8;
      return {
        x: left ? W * 0.08 : W * 0.92, y: H * 0.95,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        w: 5 + Math.random() * 5, h: 8 + Math.random() * 6,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
        color: COLORS[i % COLORS.length], shape: Math.random() < 0.25 ? "circle" : "rect",
      };
    });
    const t0 = performance.now();
    let raf = 0;
    const frame = (t: number) => {
      const p = (t - t0) / durationMs;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = p > 0.75 ? Math.max(0, 1 - (p - 0.75) / 0.25) : 1;
      for (const c of parts) {
        c.vy += 0.32; c.vx *= 0.985; c.vy *= 0.985;
        c.x += c.vx; c.y += c.vy; c.rot += c.vr;
        ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot); ctx.fillStyle = c.color;
        if (c.shape === "circle") { ctx.beginPath(); ctx.arc(0, 0, c.w / 2, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h * Math.abs(Math.cos(c.rot * 2)) + 2);
        ctx.restore();
      }
      if (p < 1) raf = requestAnimationFrame(frame); else onDone?.();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
}
