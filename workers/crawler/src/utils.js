/**
 * Utility functions for the crawler
 */

/**
 * Generate a URL-friendly slug from a string
 */
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 80);
}

/**
 * Detect region from country/location string
 */
export function detectRegion(location) {
  const loc = (location || '').toLowerCase();

  const regionMap = {
    'north-america': [
      'usa', 'united states', 'canada', 'mexico', 'us,', ', us',
      'california', 'texas', 'new york', 'florida', 'ohio', 'illinois',
    ],
    'europe': [
      'uk', 'united kingdom', 'england', 'germany', 'france', 'spain',
      'italy', 'netherlands', 'sweden', 'norway', 'denmark', 'finland',
      'poland', 'austria', 'switzerland', 'belgium', 'ireland', 'portugal',
      'czech', 'hungary', 'romania', 'greece', 'scotland', 'wales',
    ],
    'asia': [
      'japan', 'china', 'korea', 'india', 'singapore', 'thailand',
      'indonesia', 'vietnam', 'philippines', 'malaysia', 'taiwan',
      'uae', 'dubai', 'qatar', 'saudi', 'israel',
    ],
    'oceania': [
      'australia', 'new zealand', 'fiji',
    ],
    'south-america': [
      'brazil', 'argentina', 'chile', 'colombia', 'peru', 'venezuela',
      'ecuador', 'uruguay',
    ],
    'africa': [
      'south africa', 'nigeria', 'kenya', 'egypt', 'morocco', 'ghana',
    ],
  };

  for (const [region, keywords] of Object.entries(regionMap)) {
    if (keywords.some(kw => loc.includes(kw))) {
      return region;
    }
  }

  return 'europe'; // default fallback
}

/**
 * Detect competition level from event title and description
 */
export function detectLevel(title, description = '') {
  const text = `${title} ${description}`.toLowerCase();

  if (/\b(world|worlds|international|global|pro series)\b/.test(text)) return 'international';
  if (/\b(pro|elite|invitational|grand prix|championship series)\b/.test(text)) return 'pro';
  if (/\b(national|nationals|state|regionals?)\b/.test(text)) return 'national';
  if (/\b(beginner|novice|first[ -]?time|intro|newcomer)\b/.test(text)) return 'beginner';
  return 'intermediate';
}

/**
 * Generate Hugo-compatible markdown frontmatter + body for an event
 */
export function generateMarkdown(event) {
  const frontmatter = [
    '---',
    `title: "${escapeYaml(event.title)}"`,
    `date: ${new Date().toISOString().split('T')[0]}`,
    `event_date: "${event.event_date}"`,
    event.end_date ? `end_date: "${event.end_date}"` : null,
    `sport: "${event.sport}"`,
    `location: "${escapeYaml(event.location)}"`,
    event.venue ? `venue: "${escapeYaml(event.venue)}"` : null,
    event.organizer ? `organizer: "${escapeYaml(event.organizer)}"` : null,
    `level: "${event.level || 'open'}"`,
    `region: "${event.region || 'europe'}"`,
    event.registration_url ? `registration_url: "${event.registration_url}"` : null,
    event.price ? `price: "${escapeYaml(event.price)}"` : null,
    event.summary ? `summary: "${escapeYaml(event.summary)}"` : null,
    `source_url: "${event.source_url || ''}"`,
    `source_name: "${event.source_name || ''}"`,
    `auto_scraped: true`,
    '---',
  ].filter(Boolean).join('\n');

  const body = event.description
    ? `\n${event.description}\n`
    : `\n## About This Event\n\nThis event was automatically imported from ${event.source_name || 'an external source'}. Visit the [official event page](${event.registration_url || event.source_url || '#'}) for full details, registration, and the latest updates.\n`;

  return frontmatter + '\n' + body;
}

function escapeYaml(str) {
  if (!str) return '';
  return str.replace(/"/g, '\\"').replace(/\n/g, ' ');
}

/**
 * Parse a date string into YYYY-MM-DD format
 * Handles various formats: "May 10, 2026", "10/05/2026", "2026-05-10", etc.
 */
export function parseDate(dateStr) {
  if (!dateStr) return null;

  // Already in YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;

  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toISOString().split('T')[0];
  } catch {
    return null;
  }
}

/**
 * Simple HTML tag stripper
 */
export function stripHtml(html) {
  return (html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fetch with timeout and error handling
 */
export async function safeFetch(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 10000);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'LiftingMeets-Bot/1.0 (https://liftingsmeets.com)',
        'Accept': 'text/html,application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }

    return response;
  } finally {
    clearTimeout(timeout);
  }
}
