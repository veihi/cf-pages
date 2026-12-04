let dispose = () => {};

function initPromotion() {
  dispose();
  const region = document.querySelector('[data-promo]');
  if (!region) return;

  const cards = [...region.querySelectorAll('[data-promo-card]')];
  const controls = region.querySelector('[data-promo-controls]');
  const dots = [...controls.querySelectorAll('[data-promo-go]')];
  const toggle = controls.querySelector('[data-promo-pause]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0;
  let paused = false;
  let timer;

  function show(next) {
    index = next;
    cards.forEach((card, i) => { card.hidden = i !== index; });
    dots.forEach((dot, i) => {
      if (i === index) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
  }

  function schedule() {
    clearTimeout(timer);
    if (paused || motion.matches || document.hidden ||
        region.matches(':hover, :focus-within')) return;
    timer = setTimeout(() => {
      show((index + 1) % cards.length);
      schedule();
    }, 8000);
  }

  function syncMotion() {
    toggle.hidden = motion.matches;
    schedule();
  }

  controls.addEventListener('click', event => {
    const dot = event.target.closest('[data-promo-go]');
    if (dot) show(Number(dot.dataset.promoGo));
    if (event.target === toggle) {
      paused = !paused;
      toggle.textContent = paused ? '播放' : '暂停';
    }
    schedule();
  });
  for (const event of ['pointerenter', 'pointerleave', 'focusin']) {
    region.addEventListener(event, schedule);
  }
  region.addEventListener('focusout', () => queueMicrotask(schedule));
  motion.addEventListener('change', syncMotion);
  document.addEventListener('visibilitychange', schedule);
  show(0);
  controls.hidden = false;
  syncMotion();
  dispose = () => {
    clearTimeout(timer);
    motion.removeEventListener('change', syncMotion);
    document.removeEventListener('visibilitychange', schedule);
  };
}

initPromotion();
document.addEventListener('music:navigation', initPromotion);
