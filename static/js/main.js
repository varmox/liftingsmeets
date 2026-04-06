// LiftingMeets — Main JS

// Mobile menu toggle
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.nav-links');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      nav.classList.toggle('active');
      toggle.textContent = nav.classList.contains('active') ? '\u2715' : '\u2630';
    });
  }

  // Event filtering (client-side for static site)
  initFilters();
});

function initFilters() {
  const filterForm = document.querySelector('.filter-bar');
  if (!filterForm) return;

  const sportFilter = filterForm.querySelector('[name="sport"]');
  const regionFilter = filterForm.querySelector('[name="region"]');
  const levelFilter = filterForm.querySelector('[name="level"]');
  const searchInput = filterForm.querySelector('[name="search"]');
  const btnFilter = filterForm.querySelector('.btn-filter');

  function applyFilters() {
    const sport = sportFilter?.value || '';
    const region = regionFilter?.value || '';
    const level = levelFilter?.value || '';
    const search = searchInput?.value?.toLowerCase() || '';

    document.querySelectorAll('.event-card, .event-list-item').forEach(card => {
      const cardSport = card.dataset.sport || '';
      const cardRegion = card.dataset.region || '';
      const cardLevel = card.dataset.level || '';
      const cardText = card.textContent.toLowerCase();

      const matchSport = !sport || cardSport === sport;
      const matchRegion = !region || cardRegion === region;
      const matchLevel = !level || cardLevel === level;
      const matchSearch = !search || cardText.includes(search);

      card.style.display = (matchSport && matchRegion && matchLevel && matchSearch) ? '' : 'none';
    });

    // Update count
    const visible = document.querySelectorAll('.event-card:not([style*="display: none"]), .event-list-item:not([style*="display: none"])').length;
    const counter = document.querySelector('.results-count');
    if (counter) counter.textContent = `${visible} event${visible !== 1 ? 's' : ''} found`;
  }

  if (btnFilter) btnFilter.addEventListener('click', (e) => { e.preventDefault(); applyFilters(); });
  [sportFilter, regionFilter, levelFilter].forEach(el => {
    if (el) el.addEventListener('change', applyFilters);
  });
  if (searchInput) {
    let timeout;
    searchInput.addEventListener('input', () => {
      clearTimeout(timeout);
      timeout = setTimeout(applyFilters, 300);
    });
  }
}

// Hero search redirect
function heroSearch(e) {
  e.preventDefault();
  const form = e.target;
  const q = form.querySelector('input[name="q"]')?.value || '';
  const sport = form.querySelector('select[name="sport"]')?.value || '';
  let url = '/events/';
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (sport) params.set('sport', sport);
  const qs = params.toString();
  if (qs) url += '?' + qs;
  window.location.href = url;
}
