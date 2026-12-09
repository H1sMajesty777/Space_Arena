import { useEffect, useRef } from 'react';

export function ScrollProgress() {
  const barRef = useRef(null);

  useEffect(() => {
    const bar = barRef.current;
    const page = document.scrollingElement;

    function update() {
      const maxScroll = Math.max(1, page.scrollHeight - page.clientHeight);
      const progress = Math.min(1, Math.max(0, page.scrollTop / maxScroll));
      bar.style.transform = `scaleX(${progress})`;
    }

    const observer = new ResizeObserver(update);
    observer.observe(bar.parentElement);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { passive: true });
    update();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
    };
  }, []);

  return <div ref={barRef} className="scroll-progress" aria-hidden="true" />;
}
