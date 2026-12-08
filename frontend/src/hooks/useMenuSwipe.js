import { useCallback, useRef } from 'react';

// Keep vertical scrolling and form controls native. Horizontal drags move the sheet.
export function useMenuSwipe(onSwipe) {
  const pointer = useRef(null);
  const swallowClick = useRef(false);
  const surface = useCallback((element) => {
    // Native fling handling can consume the next tap after a horizontal swipe.
    function keepHorizontalGesture(event) {
      const start = pointer.current;
      if (!start || event.touches.length !== 1 || !event.cancelable) return;
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - start.x);
      if (dx > 12 && dx > 1.5 * Math.abs(touch.clientY - start.y)) event.preventDefault();
    }
    element.addEventListener('touchmove', keepHorizontalGesture, { passive: false });
    return () => element.removeEventListener('touchmove', keepHorizontalGesture);
  }, []);

  function reset(event) {
    pointer.current = null;
    event.currentTarget.style.removeProperty('--swipe-x');
  }
  return {
    ref: surface,
    onPointerDown(event) {
      swallowClick.current = false;
      if (!event.isPrimary) return reset(event);
      if (
        !onSwipe ||
        event.pointerType === 'mouse' ||
        event.target.closest(
          'button:not(.name-button):not(.order-hit-photo), input, select, textarea, a, label, form',
        )
      )
        return;
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onPointerMove(event) {
      const start = pointer.current;
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return reset(event);
      if (Math.abs(dx) > 12)
        event.currentTarget.style.setProperty(
          '--swipe-x',
          `${Math.max(-28, Math.min(28, dx * 0.22))}px`,
        );
    },
    onPointerUp(event) {
      const start = pointer.current;
      reset(event);
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.5) return;
      swallowClick.current = true;
      onSwipe?.(-Math.sign(dx));
    },
    onPointerCancel: reset,
    onClickCapture(event) {
      if (event.detail && swallowClick.current) {
        event.preventDefault();
        event.stopPropagation();
        swallowClick.current = false;
      }
    },
  };
}
