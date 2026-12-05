import { useEffect } from 'react';

export function usePhotoTilt(root) {
  useEffect(() => {
    const surface = root.current;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let active;
    let frame;

    function reset() {
      cancelAnimationFrame(frame);
      if (!active) return;
      active.style.removeProperty('--photo-x');
      active.style.removeProperty('--photo-y');
      active = null;
    }

    function move(event) {
      if (event.pointerType !== 'mouse' || reduced.matches) return;
      const card = event.target.closest('[data-photo-tilt]');
      if (card !== active) reset();
      if (!card || !surface.contains(card)) return;
      active = card;
      const { clientX, clientY } = event;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { left, top, width, height } = card.getBoundingClientRect();
        const x = Math.max(-0.5, Math.min(0.5, (clientX - left) / width - 0.5));
        const y = Math.max(-0.5, Math.min(0.5, (clientY - top) / height - 0.5));
        card.style.setProperty('--photo-x', `${-y * 14}deg`);
        card.style.setProperty('--photo-y', `${x * 16}deg`);
      });
    }

    surface.addEventListener('pointermove', move, { passive: true });
    surface.addEventListener('pointerleave', reset);
    reduced.addEventListener('change', reset);
    window.addEventListener('blur', reset);
    return () => {
      reset();
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', reset);
      reduced.removeEventListener('change', reset);
      window.removeEventListener('blur', reset);
    };
  }, [root]);
}
