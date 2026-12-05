import { useEffect, useRef } from 'react';
import { snowflakes } from './winter/snowflakes';
import { isWinterTheme } from '../theme';

// Different tile sizes keep the three fields from visibly repeating together.
// Rasterize the dots once and let the compositor move each field as a whole.
function starField(width, height, count, radius, speed, depth) {
  let dots = '';
  for (let i = 0; i < count; i++) {
    const x = Math.round(2 + Math.random() * (width - 4));
    const y = Math.round(2 + Math.random() * (height - 4));
    const opacity = (0.35 + Math.random() * 0.55).toFixed(2);
    dots += `<circle cx="${x}" cy="${y}" r="${radius}" opacity="${opacity}"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="#efeaff">${dots}</svg>`;
  return {
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
    '--start': `${(-depth * 0.87 * height) / speed}s`,
    '--period': `${height / speed}s`,
    '--depth': depth,
  };
}

const fields = [
  starField(1021, 419, 126, 0.7, 18, 0.3),
  starField(877, 503, 66, 0.92, 40, 0.62),
  starField(947, 593, 35, 1.15, 73, 1),
];

export function Sky({ className = 'space-sky club-sky', cursorGlow = false }) {
  const reference = useRef(null);
  const glowRef = useRef(null);

  useEffect(() => {
    const sky = reference.current;
    const meteor = sky.querySelector('.meteor');
    const glow = glowRef.current;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let flight;

    function launch(delay) {
      const slope = 0.32 + Math.random() * 0.25;
      const distance = Math.min(innerWidth * 0.88, (innerHeight * 0.55) / slope, 860);
      const x = distance + Math.random() * (innerWidth - distance);
      const y = innerHeight * (0.12 + Math.random() * 0.21);
      const position = (d) =>
        `translate3d(${x - d}px, ${y + d * slope}px, 0) rotate(${Math.PI - Math.atan(slope)}rad)`;
      flight = meteor.animate(
        [
          { transform: position(0), opacity: 0 },
          { offset: 0.16, opacity: 0.9 },
          { offset: 0.8, opacity: 0.9 },
          { transform: position(distance), opacity: 0 },
        ],
        { delay, duration: 670 + distance * 0.48 },
      );
      flight.onfinish = () => launch(2400 + Math.random() * 3000);
    }

    function pointer(event) {
      if (reduced.matches || event.pointerType !== 'mouse') return;
      const { clientX, clientY } = event;
      sky.style.setProperty('--sky-x', `${(clientX / innerWidth - 0.5) * 64}px`);
      sky.style.setProperty('--sky-y', `${(clientY / innerHeight - 0.5) * 48}px`);
      if (glow) {
        glow.style.transform = `translate3d(${clientX}px, ${clientY}px, 0)`;
        glow.hidden = false;
      }
    }

    function resetPointer() {
      sky.style.removeProperty('--sky-x');
      sky.style.removeProperty('--sky-y');
      if (glow) glow.hidden = true;
    }

    function scroll() {
      // Advancing the same amount of time moves the faster foreground stars further.
      if (!reduced.matches) sky.style.setProperty('--sky-delay', `${-Math.max(0, scrollY) / 220}s`);
    }

    function stopFlight() {
      if (!flight) return;
      flight.onfinish = null;
      flight.cancel();
    }

    function sync() {
      stopFlight();
      sky.classList.toggle('paused', document.hidden);
      if (document.hidden || reduced.matches) resetPointer();
      else {
        scroll();
        launch(1800);
      }
    }

    window.addEventListener('pointermove', pointer, { passive: true });
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('blur', resetPointer);
    document.documentElement.addEventListener('pointerleave', resetPointer);
    document.addEventListener('visibilitychange', sync);
    reduced.addEventListener('change', sync);
    sync();
    return () => {
      stopFlight();
      window.removeEventListener('pointermove', pointer);
      window.removeEventListener('scroll', scroll);
      window.removeEventListener('blur', resetPointer);
      document.documentElement.removeEventListener('pointerleave', resetPointer);
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync);
    };
  }, [cursorGlow]);

  return (
    <>
      <div className={className} ref={reference} aria-hidden="true">
        <div className="au a" />
        <div className="au b" />
        {fields.map((style) => (
          <div className="star-field" key={style['--depth']} style={style} />
        ))}
        <div className="meteor" />
        {isWinterTheme && (
          <div className="winter-snow">
            {snowflakes.map((style) => (
              <i key={style.left} style={style} />
            ))}
          </div>
        )}
      </div>
      {cursorGlow && <div id="cg" ref={glowRef} aria-hidden="true" hidden />}
    </>
  );
}
