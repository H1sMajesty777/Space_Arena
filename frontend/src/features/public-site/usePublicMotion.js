import { useEffect } from 'react';

export const COMPACT_EFFECTS = '(max-width: 820px), (hover: none)';
export const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

export function usePublicMotion(root, view) {
  useEffect(() => {
    const page = root.current;
    const content = page.querySelector('main:not([hidden])');
    const compact = matchMedia(COMPACT_EFFECTS);
    const reduced = matchMedia(REDUCED_MOTION);
    const progress = page.querySelector('#pg');
    const targets = content.querySelectorAll('.rv, .scatter');
    const cards = content.querySelectorAll('[data-tilt]');
    const buttons = content.querySelectorAll('[data-m]');
    const parallax = content.querySelectorAll('[data-p]');
    const translations = new Map();
    const timers = new Set();
    let pointerFrame;
    let scrollFrame;
    let pointerEvent;

    function reveal(element) {
      element.classList.add('in');
      if (element.classList.contains('scatter')) {
        element.querySelectorAll('.pic').forEach((photo) => photo.classList.add('in'));
        return;
      }
      if (reduced.matches) {
        element.classList.add('done');
        return;
      }
      const delay = parseFloat(element.style.getPropertyValue('--d')) || 0;
      const timer = window.setTimeout(
        () => {
          element.classList.add('done');
          timers.delete(timer);
        },
        1100 + delay * 1000,
      );
      timers.add(timer);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          reveal(target);
        }
      },
      { threshold: 0.1 },
    );

    function syncMotion() {
      observer.disconnect();
      for (const element of targets) {
        if (element.classList.contains('in')) continue;
        if (reduced.matches) reveal(element);
        else observer.observe(element);
      }
      scheduleScroll();
    }

    function resetTilt(event) {
      event.currentTarget.style.setProperty('--rx', '0deg');
      event.currentTarget.style.setProperty('--ry', '0deg');
    }

    function onPointerMove(event) {
      if (reduced.matches || compact.matches || event.pointerType !== 'mouse') return;
      pointerEvent = event;
      pointerFrame ??= requestAnimationFrame(updatePointer);
    }

    function updatePointer() {
      pointerFrame = undefined;
      if (reduced.matches || compact.matches) return;
      const { clientX, clientY, target } = pointerEvent;
      const card = target instanceof Element ? target.closest('.gl') : null;
      const box = card && content.contains(card) ? card.getBoundingClientRect() : null;
      const transforms = Array.from(buttons, (button) => {
        const bounds = button.getBoundingClientRect();
        const dx = clientX - (bounds.left + bounds.width / 2);
        const dy = clientY - (bounds.top + bounds.height / 2);
        const pull = (offset) => Math.max(-10, Math.min(10, offset));
        return Math.hypot(dx, dy) < 90 ? `translate(${pull(dx * 0.25)}px, ${pull(dy * 0.35)}px)` : '';
      });

      if (box?.width && box.height) {
        const x = (clientX - box.left) / box.width;
        const y = (clientY - box.top) / box.height;
        card.style.setProperty('--mx', `${x * 100}%`);
        card.style.setProperty('--my', `${y * 100}%`);
        if (card.hasAttribute('data-tilt')) {
          card.style.setProperty('--rx', `${(0.5 - y) * 10}deg`);
          card.style.setProperty('--ry', `${(x - 0.5) * 12}deg`);
        }
      }

      buttons.forEach((button, index) => {
        if (button.style.transform !== transforms[index]) button.style.transform = transforms[index];
      });
    }

    function scheduleScroll() {
      scrollFrame ??= requestAnimationFrame(updateScroll);
    }

    function updateScroll() {
      scrollFrame = undefined;
      if (reduced.matches) {
        progress.style.removeProperty('transform');
        return;
      }
      const height = window.innerHeight;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - height);
      const ratio = window.scrollY / maxScroll;
      const positions = [];
      if (!compact.matches) {
        for (const element of parallax) {
          const box = element.getBoundingClientRect();
          if (box.bottom < -200 || box.top > height + 200) continue;
          const top = box.top - (translations.get(element) ?? 0);
          positions.push([element, (top + box.height / 2 - height / 2) * -element.dataset.p]);
        }
      }

      progress.style.transform = `scaleX(${ratio})`;
      for (const [element, offset] of positions) {
        element.style.translate = `0 ${offset}px`;
        translations.set(element, offset);
      }
    }

    const resize = new ResizeObserver(scheduleScroll);
    resize.observe(content);
    syncMotion();
    reduced.addEventListener('change', syncMotion);
    compact.addEventListener('change', scheduleScroll);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('scroll', scheduleScroll, { passive: true });
    cards.forEach((card) => card.addEventListener('pointerleave', resetTilt));
    return () => {
      observer.disconnect();
      resize.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
      targets.forEach((element) => {
        if (element.matches('.rv.in')) element.classList.add('done');
      });
      if (pointerFrame !== undefined) cancelAnimationFrame(pointerFrame);
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
      reduced.removeEventListener('change', syncMotion);
      compact.removeEventListener('change', scheduleScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('scroll', scheduleScroll);
      cards.forEach((card) => {
        card.removeEventListener('pointerleave', resetTilt);
        card.style.removeProperty('--rx');
        card.style.removeProperty('--ry');
      });
      buttons.forEach((button) => button.style.removeProperty('transform'));
      parallax.forEach((element) => element.style.removeProperty('translate'));
    };
  }, [root, view]);
}
