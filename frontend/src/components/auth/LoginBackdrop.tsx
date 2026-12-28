import { useEffect, useRef } from "react";

const tau = Math.PI * 2;
const colors = ["#22d3ee", "#7dd3fc", "#a78bfa", "#67e8f9"];

export default function LoginBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0, height = 0, frame = 0, last = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0;

    function pointer(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      targetX = (event.clientX / width - 0.5) * 38;
      targetY = (event.clientY / height - 0.5) * 38;
    }

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const scale = Math.min(devicePixelRatio, 1.5);
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    };

    const circle = (cx: number, cy: number, r: number, fill: boolean) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, tau);
      if (fill) ctx.fill();
      else ctx.stroke();
    };

    // Reuse small light textures instead of blurring the full canvas each frame.
    const lights = colors.map(color => {
      const sprite = document.createElement("canvas");
      sprite.width = sprite.height = 96;
      const brush = sprite.getContext("2d")!;
      const gradient = brush.createRadialGradient(48, 48, 0, 48, 48, 48);
      gradient.addColorStop(0, "#ffffff");
      gradient.addColorStop(0.09, color);
      gradient.addColorStop(0.33, color + "50");
      gradient.addColorStop(1, color + "00");
      brush.fillStyle = gradient;
      brush.fillRect(0, 0, 96, 96);
      return sprite;
    });

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < 1000 / 32) return;
      last = now;
      const t = now / 1000;
      const radius = Math.max(245, Math.min(width, height) * 0.43);
      x += (targetX - x) * 0.075;
      y += (targetY - y) * 0.075;
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 145; i++) {
        const depth = (i % 7) / 7;
        ctx.fillStyle = i % 3 ? "#67e8f96b" : "#b1a2ff80";
        circle(Math.sin(i * 83) * width / 2 + x * depth,
          Math.cos(i * 37) * height / 2 + y * depth + Math.sin(t * .4 + i) * 9,
          .45 + depth, true);
      }
      ctx.translate(x, y);
      for (let i = 0; i < 5; i++) {
        ctx.strokeStyle = i % 2 ? "#a78bfa38" : "#22d3ee35";
        ctx.setLineDash(i % 2 ? [1, 8] : [35, 10, 3, 10]);
        ctx.lineDashOffset = t * (i % 2 ? 6 : -9);
        circle(0, 0, radius * (.79 + i * .29), false);
      }
      ctx.setLineDash([]);
      // Each spoke splits at a hub. A pulse reaches both branches together.
      const spokes = width < 600 ? 8 : 12;
      for (let i = 0; i < spokes; i++) {
        ctx.save();
        ctx.rotate(tau * (i + .35) / spokes + .045 * Math.sin(t * .29 + i));
        const hue = i % colors.length;
        const color = colors[hue];
        const hub = radius * (.82 + .11 * (i % 4) + .04 * Math.sin(t * .7 + i));
        const phase = (t * (.18 + .025 * (i % 3)) + i * .618) % 1;
        const distance = phase * (Math.max(width, height) * .63 + 80);
        const flare = Math.exp(-Math.abs(distance - hub) / 45);
        ctx.strokeStyle = color + "58";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(hub, 0);
        ctx.stroke();
        for (const sign of [-1, 1]) {
          const bend = radius * (.19 + .025 * (i % 3));
          const end = hub + bend;
          const offset = sign * bend * .88;
          ctx.beginPath();
          ctx.moveTo(hub, 0);
          ctx.lineTo(end, offset);
          ctx.lineTo(Math.max(width, height), offset);
          ctx.stroke();
          ctx.fillStyle = color;
          circle(end, offset, 2.6, true);
          if (sign === -1 && distance < hub) continue;
          for (let k = 0; k < 14; k++) {
            const px = distance - k * 4;
            if (sign === -1 && px < hub) break;
            const py = sign * .88 * Math.min(bend, Math.max(0, px - hub));
            const size = k === 0 ? 34 : 12;
            ctx.globalAlpha = (1 - k / 14) ** 2;
            ctx.drawImage(lights[hue], px - size / 2, py - size / 2, size, size);
          }
          ctx.globalAlpha = 1;
        }
        const size = 58 + flare * 52;
        ctx.drawImage(lights[hue], hub - size / 2, -size / 2, size, size);
        ctx.strokeStyle = color + "85";
        circle(hub, 0, 9 + flare * 6, false);
        ctx.restore();
      }
      ctx.restore();
    };

    const sync = () => {
      cancelAnimationFrame(frame);
      if (reduced.matches || document.hidden) return;
      resize();
      frame = requestAnimationFrame(draw);
    };
    sync();
    reduced.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("resize", sync);
    window.addEventListener("pointermove", pointer);
    return () => {
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("pointermove", pointer);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
