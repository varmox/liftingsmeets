/**
 * Strongman Event Scraper
 *
 * Sources:
 *   - Iron Podium (major aggregator for strongman events)
 *   - Official Strongman / World's Strongest Man calendar
 *   - United States Strongman (USS)
 */

import { safeFetch, stripHtml, parseDate, detectRegion, detectLevel, slugify } from '../utils.js';

export async function scrapeStrongman() {
  const allEvents = [];

  const sources = [
    { name: 'Iron Podium', fn: scrapeIronPodium },
    { name: 'Official Strongman', fn: scrapeOfficialStrongman },
    { name: 'USS', fn: scrapeUSS },
  ];

  for (const source of sources) {
    try {
      const events = await source.fn();
      allEvents.push(...events);
      console.log(`[SM] ${source.name}: ${events.length} events`);
    } catch (err) {
      console.error(`[SM] ${source.name} failed:`, err.message);
    }
  }

  // Deduplicate
  const seen = new Set();
  return allEvents.filter(e => {
    const key = slugify(`${e.title}-${e.event_date}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Iron Podium ───────────────────────────────────────────────
// Iron Podium is the biggest strongman event platform
async function scrapeIronPodium() {
  const events = [];

  try {
    // Iron Podium has a browse/events API
    const resp = await safeFetch('https://ironpodium.com/browse/events?type=upcoming', { timeout: 15000 });
    const html = await resp.text();

    // Try to find a JSON data payload (many modern sites embed this)
    const jsonDataMatch = html.match(/__NEXT_DATA__[^>]*>([\s\S]*?)<\/script>/i) ||
                          html.match(/window\.__data__\s*=\s*(\{[\s\S]*?\});/i);

    if (jsonDataMatch) {
      try {
        const data = JSON.parse(jsonDataMatch[1]);
        const eventList = findEventsInObject(data);
        for (const ev of eventList) {
          const date = parseDate(ev.date || ev.start_date || ev.startDate);
          if (!date) continue;
          events.push({
            id: slugify(`ip-${ev.name || ev.title}-${date}`),
            title: ev.name || ev.title || 'Strongman Event',
            sport: 'strongman',
            event_date: date,
            end_date: parseDate(ev.end_date || ev.endDate),
            location: ev.location || [ev.city, ev.state, ev.country].filter(Boolean).join(', ') || 'TBA',
            venue: ev.venue || null,
            organizer: ev.organizer || ev.promoter || null,
            level: detectLevel(ev.name || ev.title || '', ev.description || ''),
            region: detectRegion(ev.location || ev.country || ''),
            registration_url: ev.url || ev.registration_url || null,
            price: ev.price || ev.entry_fee || null,
            summary: ev.description ? stripHtml(ev.description).substring(0, 160) : null,
            source_url: `https://ironpodium.com/browse/events`,
            source_name: 'Iron Podium',
          });
        }
      } catch (e) {
        console.warn('[SM/IronPodium] JSON parse failed, using HTML');
      }
    }

    // HTML fallback: parse event cards
    if (events.length === 0) {
      const cardPattern = /<a[^>]*href="(\/events\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match;
      while ((match = cardPattern.exec(html)) !== null) {
        const link = match[1];
        const content = match[2];

        const titleMatch = content.match(/<h[23456][^>]*>([^<]+)<\/h/i) ||
                          content.match(/<span[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)</i);
        const dateMatch = content.match(/(\w+\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/);
        const locMatch = content.match(/(?:📍|location|city|venue)[^>]*>?\s*([^<\n]+)/i);

        if (titleMatch && dateMatch) {
          const date = parseDate(dateMatch[1]);
          if (date) {
            events.push({
              id: slugify(`ip-${titleMatch[1]}-${date}`),
              title: stripHtml(titleMatch[1]).trim(),
              sport: 'strongman',
              event_date: date,
              location: locMatch ? stripHtml(locMatch[1]).trim() : 'TBA',
              level: detectLevel(titleMatch[1]),
              region: detectRegion(locMatch?.[1] || ''),
              registration_url: `https://ironpodium.com${link}`,
              source_url: 'https://ironpodium.com/browse/events',
              source_name: 'Iron Podium',
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('[SM/IronPodium] Scrape error:', err.message);
  }

  return events;
}

// ── Official Strongman (WSM) ──────────────────────────────────
async function scrapeOfficialStrongman() {
  const events = [];

  try {
    const resp = await safeFetch('https://officialstrongman.com/events/', { timeout: 15000 });
    const html = await resp.text();

    // Look for event listings
    const eventPattern = /<div[^>]*class="[^"]*event[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<\/div>){0,2}/gi;
    let match;

    while ((match = eventPattern.exec(html)) !== null) {
      const block = match[1];
      const titleMatch = block.match(/<h[23][^>]*>(?:<a[^>]*>)?([^<]+)/i);
      const dateMatch = block.match(/(\d{1,2}\s+\w+\s+\d{4}|\w+\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/);
      const locMatch = block.match(/(?:📍|location|venue)[^>]*>?\s*([^<]+)/i);
      const linkMatch = block.match(/<a[^>]*href="([^"]*)"[^>]*>/i);

      if (titleMatch && dateMatch) {
        const date = parseDate(dateMatch[1]);
        if (date) {
          events.push({
            id: slugify(`osm-${titleMatch[1]}-${date}`),
            title: stripHtml(titleMatch[1]).trim(),
            sport: 'strongman',
            event_date: date,
            location: locMatch ? stripHtml(locMatch[1]).trim() : 'TBA',
            organizer: 'Official Strongman',
            level: detectLevel(titleMatch[1]),
            region: detectRegion(locMatch?.[1] || ''),
            registration_url: linkMatch?.[1] || null,
            source_url: 'https://officialstrongman.com/events/',
            source_name: 'Official Strongman',
          });
        }
      }
    }
  } catch (err) {
    console.error('[SM/OfficialStrongman] Scrape error:', err.message);
  }

  return events;
}

// ── United States Strongman (USS) ─────────────────────────────
async function scrapeUSS() {
  const events = [];

  try {
    const resp = await safeFetch('https://www.unitedstatesstrongman.com/events', { timeout: 15000 });
    const html = await resp.text();

    // USS typically uses an events listing with structured data
    const jsonLdPattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let jsonMatch;
    while ((jsonMatch = jsonLdPattern.exec(html)) !== null) {
      try {
        const data = JSON.parse(jsonMatch[1]);
        const items = Array.isArray(data) ? data : data['@graph'] || [data];
        for (const item of items) {
          if (item['@type'] === 'Event') {
            const date = parseDate(item.startDate);
            if (!date) continue;

            const loc = item.location;
            let locationStr = 'USA';
            let venue = null;
            if (loc) {
              venue = loc.name;
              const addr = loc.address;
              if (typeof addr === 'string') locationStr = addr;
              else if (addr) locationStr = [addr.addressLocality, addr.addressRegion].filter(Boolean).join(', ') + ', USA';
            }

            events.push({
              id: slugify(`uss-${item.name}-${date}`),
              title: item.name || 'USS Strongman Event',
              sport: 'strongman',
              event_date: date,
              end_date: parseDate(item.endDate),
              location: locationStr,
              venue: venue,
              organizer: 'United States Strongman',
              level: detectLevel(item.name || ''),
              region: 'north-america',
              registration_url: item.url || null,
              summary: item.description ? stripHtml(item.description).substring(0, 160) : null,
              source_url: item.url || 'https://www.unitedstatesstrongman.com/events',
              source_name: 'USS',
            });
          }
        }
      } catch (e) { /* skip */ }
    }

    // Fallback: parse event cards
    if (events.length === 0) {
      const cardPattern = /<div[^>]*class="[^"]*event[-_]?item[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
      let match;
      while ((match = cardPattern.exec(html)) !== null) {
        const card = match[1];
        const titleMatch = card.match(/<h[23][^>]*>(?:<a[^>]*href="([^"]*)"[^>]*>)?([^<]+)/i);
        const dateMatch = card.match(/(\w+\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})/);
        const locMatch = card.match(/(?:location|city|venue)[^>]*>([^<]+)/i);

        if (titleMatch && dateMatch) {
          const date = parseDate(dateMatch[1]);
          if (date) {
            events.push({
              id: slugify(`uss-${titleMatch[2]}-${date}`),
              title: stripHtml(titleMatch[2]).trim(),
              sport: 'strongman',
              event_date: date,
              location: locMatch ? stripHtml(locMatch[1]).trim() + ', USA' : 'USA',
              organizer: 'USS',
              level: detectLevel(titleMatch[2]),
              region: 'north-america',
              registration_url: titleMatch[1] || null,
              source_url: 'https://www.unitedstatesstrongman.com/events',
              source_name: 'USS',
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('[SM/USS] Scrape error:', err.message);
  }

  return events;
}

// ── Helpers ───────────────────────────────────────────────────
function findEventsInObject(obj, depth = 0) {
  if (depth > 5) return [];
  const events = [];

  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (item && typeof item === 'object' && (item.name || item.title) && (item.date || item.start_date)) {
        events.push(item);
      }
      events.push(...findEventsInObject(item, depth + 1));
    }
  } else if (obj && typeof obj === 'object') {
    for (const value of Object.values(obj)) {
      events.push(...findEventsInObject(value, depth + 1));
    }
  }

  return events;
}
