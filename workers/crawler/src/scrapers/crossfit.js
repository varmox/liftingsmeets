/**
 * CrossFit Event Scraper
 *
 * Sources:
 *   - CrossFit Games / Semifinals calendar
 *   - Competition Corner (community competition aggregator)
 *   - WODconnect / other community boards
 */

import { safeFetch, stripHtml, parseDate, detectRegion, detectLevel, slugify } from '../utils.js';

export async function scrapeCrossfit() {
  const allEvents = [];

  const sources = [
    { name: 'CrossFit Games', fn: scrapeCrossFitGames },
    { name: 'Competition Corner', fn: scrapeCompetitionCorner },
  ];

  for (const source of sources) {
    try {
      const events = await source.fn();
      allEvents.push(...events);
      console.log(`[CF] ${source.name}: ${events.length} events`);
    } catch (err) {
      console.error(`[CF] ${source.name} failed:`, err.message);
    }
  }

  return allEvents;
}

// ── CrossFit Games / Official Events ──────────────────────────
async function scrapeCrossFitGames() {
  const events = [];

  try {
    // CrossFit Games has an API or structured schedule page
    const resp = await safeFetch('https://games.crossfit.com/competitions', { timeout: 15000 });
    const html = await resp.text();

    // Try JSON-LD
    const jsonLdPattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let jsonMatch;
    while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
      try {
        const data = JSON.parse(jsonMatch[1]);
        const items = Array.isArray(data) ? data : data['@graph'] || [data];
        for (const item of items) {
          if (item['@type'] === 'Event' || item['@type'] === 'SportsEvent') {
            const date = parseDate(item.startDate);
            if (!date) continue;
            const location = formatJsonLdLocation(item.location);
            events.push({
              id: slugify(`cf-games-${item.name}-${date}`),
              title: item.name || 'CrossFit Event',
              sport: 'crossfit',
              event_date: date,
              end_date: parseDate(item.endDate),
              location: location.text,
              venue: location.venue,
              organizer: 'CrossFit LLC',
              level: detectLevel(item.name || ''),
              region: detectRegion(location.text),
              registration_url: item.url || null,
              summary: item.description ? stripHtml(item.description).substring(0, 160) : null,
              source_url: item.url || 'https://games.crossfit.com/',
              source_name: 'CrossFit Games',
            });
          }
        }
      } catch (e) { /* skip invalid JSON */ }
    }

    // Fallback: parse HTML event listings
    if (events.length === 0) {
      const eventPattern = /<article[^>]*>([\s\S]*?)<\/article>/gi;
      let match;
      while ((match = eventPattern.exec(html)) !== null) {
        const article = match[1];
        const titleMatch = article.match(/<h[23][^>]*>[\s\S]*?<a[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/i);
        const dateMatch = article.match(/(\w+\s+\d{1,2}[-–]\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\w+\s+\d{1,2},?\s+\d{4})/);
        const locationMatch = article.match(/(?:location|venue|city)[^>]*>([^<]+)/i);

        if (titleMatch) {
          const date = dateMatch ? parseDate(dateMatch[1]) : null;
          if (date) {
            events.push({
              id: slugify(`cf-${titleMatch[2]}-${date}`),
              title: stripHtml(titleMatch[2]).trim(),
              sport: 'crossfit',
              event_date: date,
              location: locationMatch ? stripHtml(locationMatch[1]).trim() : 'TBA',
              organizer: 'CrossFit',
              level: detectLevel(titleMatch[2]),
              region: detectRegion(locationMatch?.[1] || ''),
              registration_url: titleMatch[1],
              source_url: 'https://games.crossfit.com/competitions',
              source_name: 'CrossFit Games',
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('[CF/Games] Scrape error:', err.message);
  }

  return events;
}

// ── Competition Corner ────────────────────────────────────────
// Competition Corner is a popular community site for CrossFit competitions
async function scrapeCompetitionCorner() {
  const events = [];

  try {
    // Competition Corner has an API endpoint for upcoming competitions
    const resp = await safeFetch('https://competitioncorner.net/api/v1/competitions?upcoming=true&per_page=50', {
      timeout: 15000,
      headers: { 'Accept': 'application/json' },
    });
    const data = await resp.json();

    const competitions = data.competitions || data.data || data;
    if (Array.isArray(competitions)) {
      for (const comp of competitions) {
        const date = parseDate(comp.start_date || comp.date);
        if (!date) continue;

        const title = comp.name || comp.title || 'CrossFit Competition';
        const location = [comp.city, comp.state, comp.country].filter(Boolean).join(', ');

        events.push({
          id: slugify(`cc-${title}-${date}`),
          title: title,
          sport: 'crossfit',
          event_date: date,
          end_date: parseDate(comp.end_date),
          location: location || 'TBA',
          venue: comp.venue || null,
          organizer: comp.organizer || null,
          level: detectLevel(title, comp.description || ''),
          region: detectRegion(location),
          registration_url: comp.url || (comp.slug ? `https://competitioncorner.net/events/${comp.slug}` : null),
          price: comp.price || comp.entry_fee || null,
          summary: comp.description ? stripHtml(comp.description).substring(0, 160) : null,
          source_url: `https://competitioncorner.net/events/${comp.slug || comp.id}`,
          source_name: 'Competition Corner',
        });
      }
    }
  } catch (err) {
    console.warn('[CF/CompCorner] API error, trying HTML fallback:', err.message);

    // Fallback: scrape the HTML listings
    try {
      const resp = await safeFetch('https://competitioncorner.net/events', { timeout: 15000 });
      const html = await resp.text();

      const cardPattern = /<div[^>]*class="[^"]*competition[_-]?card[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
      let match;
      while ((match = cardPattern.exec(html)) !== null) {
        const card = match[1];
        const titleMatch = card.match(/<a[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/i);
        const dateMatch = card.match(/(\w+\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/);
        const locMatch = card.match(/(?:location|city|venue)[^>]*>([^<]+)/i);

        if (titleMatch && dateMatch) {
          const date = parseDate(dateMatch[1]);
          if (date) {
            events.push({
              id: slugify(`cc-${titleMatch[2]}-${date}`),
              title: stripHtml(titleMatch[2]).trim(),
              sport: 'crossfit',
              event_date: date,
              location: locMatch ? stripHtml(locMatch[1]).trim() : 'TBA',
              level: detectLevel(titleMatch[2]),
              region: detectRegion(locMatch?.[1] || ''),
              registration_url: titleMatch[1],
              source_url: 'https://competitioncorner.net/events',
              source_name: 'Competition Corner',
            });
          }
        }
      }
    } catch (fallbackErr) {
      console.error('[CF/CompCorner] Fallback also failed:', fallbackErr.message);
    }
  }

  return events;
}

// ── Helpers ───────────────────────────────────────────────────
function formatJsonLdLocation(location) {
  if (!location) return { text: 'TBA', venue: null };
  if (typeof location === 'string') return { text: location, venue: null };

  const venue = location.name || null;
  const addr = location.address;
  let text = '';

  if (typeof addr === 'string') {
    text = addr;
  } else if (addr) {
    text = [addr.addressLocality, addr.addressRegion, addr.addressCountry].filter(Boolean).join(', ');
  }

  return { text: text || venue || 'TBA', venue };
}
