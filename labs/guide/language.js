// Resolve before the panel builds its controls. Explicit links also set the next visit's language.
document.documentElement.lang = (() => {
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked === 'en' || asked === 'ru') {
    try { localStorage.setItem('lab-lang', asked); } catch { /* storage disabled */ }
    return asked;
  }
  try {
    const saved = localStorage.getItem('lab-lang');
    if (saved === 'en' || saved === 'ru') return saved;
  } catch { /* storage disabled */ }
  return navigator.language?.toLowerCase().startsWith('ru') ? 'ru' : 'en';
})();
