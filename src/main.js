const figures = [...document.querySelectorAll('figure')];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const exit = document.querySelector('.exit');

// When we arrived from the cabinet, going back restores it (and its scroll/animation
// state) from the history stack instead of pushing a new entry.
function leave(e) {
  const cabinet = new URL(exit.href);
  cabinet.hash = '';
  if (document.referrer === cabinet.href && history.length > 1) {
    e?.preventDefault();
    history.back();
  } else if (!e) {
    location.href = exit.href;
  }
}
exit?.addEventListener('click', leave);

function current() {
  const mid = innerHeight / 2;
  const i = figures.findIndex((f) => f.getBoundingClientRect().bottom > mid);
  return i === -1 ? figures.length - 1 : i;
}

function go(i) {
  const target = figures[Math.max(0, Math.min(figures.length - 1, i))];
  target?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
}

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { leave(); return; }
  const next = ['ArrowDown', 'ArrowRight', 'PageDown', 'j'];
  const prev = ['ArrowUp', 'ArrowLeft', 'PageUp', 'k'];
  if (next.includes(e.key) || (e.key === ' ' && !e.shiftKey)) go(current() + 1);
  else if (prev.includes(e.key) || (e.key === ' ' && e.shiftKey)) go(current() - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(figures.length - 1);
  else return;
  e.preventDefault();
});
