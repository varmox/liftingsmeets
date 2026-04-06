/**
 * Hyrox Event Scraper
 *
 * Sources:
 *   - Official Hyrox race calendar (hyrox.com/races)
 *   - Hyrox US (hyroxus.com)
 *
 * Hyrox has a well-structured race calendar with city-based events.
 */

import { safeFetch, stripHtml, parseDate, detectRegion, slugify } from '../utils.js';

export async function scrapeHyrox() {
  const allEvents = [];

  const sources = [
    { name: 'Hyrox Global', fn: scrapeHyroxGlobal },
    { name: 'Hyrox US', fn: scrapeHyroxUS },
  ];

  for (const source of sources) {
    try {
      const events = await source.fn();
      allEvents.push(...events);
      console.log(`[Hyrox] ${source.name}: ${events.length} events`);
    } catch (err) {
      console.error(`[Hyrox] ${source.name} failed:`, err.message);
    }
  }

  // Deduplicate by title + date
  const seen = new Set();
  return allEvents.filter(e => {
    const key = `${e.title}-${e.event_date}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Hyrox Global Calendar ─────────────────────────────────────
async function scrapeHyroxGlobal() {
  const events = [];

  try {
    // Hyrox typically has a JSON-LD or structured data on their races page
    const resp = await safeFetch('https://hyrox.com/races/', { timeout: 15000 });
    const html = await resp.text();

    // Try JSON-LD first
    const jsonLdEvents = extractJsonLd(html);
    if (jsonLdEvents.length > 0) {
      for (const ev of jsonLdEvents) {
        events.push(normalizeHyroxEvent(ev, 'Hyrox Global'));
      }
      return events;
    }

    // Fallback: parse the race cards from HTML
    // Hyrox race pages typically have cards with city, date, and registration links
    const racePattern = /<div[^>]*class="[^"]*race[-_]?card[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
    let match;

    while ((match = racePattern.exec(html)) !== null) {
      const card = match[1];
      const event = parseRaceCard(card, 'hyrox.com');
      if (event) events.push(event);
    }

    // Alternative pattern: look for city-date pairs
    if (events.length === 0) {
      const cityPattern = /<h[23][^>]*>([^<]+)<\/h[23]>[\s\S]*?(\d{1,2}[\s./\-]\w+[\s./\-]\d{2,4}|\w+\s+\d{1,2},?\s+\d{4})/gi;
      while ((match = cityPattern.exec(html)) !== null) {
        const city = stripHtml(match[1]).trim();
        const dateStr = match[2].trim();
        const date = parseDate(dateStr);

        if (date && city && city.length < 50) {
          events.push({
            id: slugify(`hyrox-${city}-${date}`),
            title: `HYROX ${city}`,
            sport: 'hyrox',
            event_date: date,
            location: city,
            organizer: 'HYROX',
            level: 'intermediate',
            region: detectRegion(city),
            registration_url: `https://hyrox.com/races/`,
            summary: `HYROX fitness race in ${city}`,
            source_url: 'https://hyrox.com/races/',
            source_name: 'Hyrox Global',
          });
        }
      }
    }
  } catch (err) {
    console.error('[Hyrox/Global] Scrape error:', err.message);
  }

  return events;
}

// ── Hyrox US Calendar ─────────────────────────────────────────
async function scrapeHyroxUS() {
  const events = [];

  try {
    const resp = await safeFetch('https://hyroxus.com/races/', { timeout: 15000 });
    const html = await resp.text();

    // Same parsing approach
    const jsonLdEvents = extractJsonLd(html);
    if (jsonLdEvents.length > 0) {
      for (const ev of jsonLdEvents) {
        events.push(normalizeHyroxEvent(ev, 'Hyrox US'));
      }
      return events;
    }

    // Fallback: look for structured event data
    const eventPattern = /(?:city|location|venue)['":\s]*['"]([^'"]+)['"][\s\S]*?(?:date|start)['":\s]*['"]([^'"]+)['"]/gi;
    let match;
    while ((match = eventPattern.exec(html)) !== null) {
      const city = match[1].trim();
      const date = parseDate(match[2]);
      if (date && city) {
        events.push({
          id: slugify(`hyrox-us-${city}-${date}`),
          title: `HYROX ${city}`,
          sport: 'hyrox',
          event_date: date,
          location: `${city}, USA`,
          organizer: 'HYROX',
          level: 'intermediate',
          region: 'north-america',
          registration_url: 'https://hyroxus.com/races/',
          source_url: 'https://hyroxus.com/races/',
          source_name: 'Hyrox US',
        });
      }
    }
  } catch (err) {
    console.error('[Hyrox/US] Scrape error:', err.message);
  }

  return events;
}

// ── Helpers ───────────────────────────────────────────────────
function extractJsonLd(html) {
  const events = [];
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;

  while ((match = pattern.exec(html)) !== null) {
    try {
      const data = JSON.parse(match[1]);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (item['@type'] === 'Event' || item['@type'] === 'SportsEvent') {
          events.push(item);
        }
        // Check for nested events
        if (item['@graph']) {
          for (const node of item['@graph']) {
            if (node['@type'] === 'Event' || node['@type'] === 'SportsEvent') {
              events.push(node);
            }
          }
        }
      }
    } catch (e) {
      // Invalid JSON-LD, skip
    }
  }
  return events;
}

function normalizeHyroxEvent(jsonLd, sourceName) {
  const name = jsonLd.name || 'HYROX Event';
  const startDate = parseDate(jsonLd.startDate);
  const endDate = parseDate(jsonLd.endDate);
  const location = jsonLd.location;

  let locationStr = '';
  let venue = '';
  if (typeof location === 'string') {
    locationStr = location;
  } else if (location) {
    venue = location.name || '';
    const addr = location.address;
    if (typeof addr === 'string') {
      locationStr = addr;
    } else if (addr) {
      locationStr = [addr.addressLocality, addr.addressCountry].filter(Boolean).join(', ');
    }
  }

  return {
    id: slugify(`hyrox-${name}-${startDate}`),
    title: name,
    sport: 'hyrox',
    event_date: startDate || new Date().toISOString().split('T')[0],
    end_date: endDate,
    location: locationStr || 'TBA',
    venue: venue || null,
    organizer: 'HYROX',
    level: 'intermediate',
    region: detectRegion(locationStr),
    registration_url: jsonLd.url || null,
    summary: jsonLd.description ? stripHtml(jsonLd.description).substring(0, 160) : null,
    description: jsonLd.description ? stripHtml(jsonLd.description) : null,
    source_url: jsonLd.url || `https://hyrox.com/races/`,
    source_name: sourceName,
  };
}

function parseRaceCard(html, domain) {
  const titleMatch = html.match(/<h[23][^>]*>([^<]+)<\/h/i);
  const dateMatch = html.match(/(\d{1,2}[\s./\-]\w+[\s./\-]\d{2,4}|\w+\s+\d{1,2},?\s+\d{4})/);
  const linkMatch = html.match(/href="([^"]*?)"/);

  if (!titleMatch || !dateMatch) return null;

  const title = stripHtml(titleMatch[1]).trim();
  const date = parseDate(dateMatch[1]);

  if (!date) return null;

  return {
    id: slugify(`hyrox-${title}-${date}`),
    title: `HYROX ${title}`,
    sport: 'hyrox',
    event_date: date,
    location: title,
    organizer: 'HYROX',
    level: 'intermediate',
    region: detectRegion(title),
    registration_url: linkMatch ? `https://${domain}${linkMatch[1]}` : null,
    source_url: `https://${domain}/races/`,
    source_name: 'Hyrox Global',
  };
}
