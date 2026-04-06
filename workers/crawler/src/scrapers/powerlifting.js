/**
 * Powerlifting Event Scrapers
 *
 * Sources:
 *   - USA Powerlifting (USAPL) Calendar
 *   - OpenPowerlifting (data API)
 *   - International Powerlifting Federation (IPF)
 *   - USPA Calendar
 *
 * Each source returns normalized event objects.
 */

import { safeFetch, stripHtml, parseDate, detectRegion, detectLevel, slugify } from '../utils.js';

export async function scrapePowerlifting() {
  const allEvents = [];

  // Run each source, don't let one failure kill them all
  const sources = [
    { name: 'USAPL', fn: scrapeUSAPL },
    { name: 'OpenPowerlifting', fn: scrapeOpenPowerlifting },
    { name: 'IPF', fn: scrapeIPF },
  ];

  for (const source of sources) {
    try {
      const events = await source.fn();
      allEvents.push(...events);
      console.log(`[PL] ${source.name}: ${events.length} events`);
    } catch (err) {
      console.error(`[PL] ${source.name} failed:`, err.message);
    }
  }

  return allEvents;
}

// ── USAPL Calendar ────────────────────────────────────────────
// USAPL publishes events as a JSON API behind their calendar page
async function scrapeUSAPL() {
  const events = [];

  try {
    // USAPL uses a WordPress events calendar plugin with REST API
    const url = 'https://www.usapowerlifting.com/wp-json/tribe/events/v1/events/?per_page=50&start_date=now';
    const resp = await safeFetch(url, { timeout: 15000 });
    const data = await resp.json();

    if (data.events && Array.isArray(data.events)) {
      for (const ev of data.events) {
        const eventDate = parseDate(ev.start_date);
        if (!eventDate) continue;

        events.push({
          id: slugify(`usapl-${ev.title}-${eventDate}`),
          title: stripHtml(ev.title),
          sport: 'powerlifting',
          event_date: eventDate,
          end_date: parseDate(ev.end_date),
          location: formatLocation(ev.venue),
          venue: ev.venue?.venue || null,
          organizer: ev.organizer?.[0]?.organizer || 'USAPL',
          level: detectLevel(ev.title, stripHtml(ev.description || '')),
          region: 'north-america',
          registration_url: ev.url || ev.website,
          summary: truncate(stripHtml(ev.description || ''), 160),
          description: stripHtml(ev.description || ''),
          source_url: ev.url || 'https://www.usapowerlifting.com/calendar/',
          source_name: 'USAPL Calendar',
        });
      }
    }
  } catch (err) {
    console.warn('[PL/USAPL] Fetch failed, trying fallback...', err.message);
    // Fallback: scrape the HTML calendar page
    await scrapeUSAPLFallback(events);
  }

  return events;
}

async function scrapeUSAPLFallback(events) {
  try {
    const resp = await safeFetch('https://www.usapowerlifting.com/calendar/', { timeout: 15000 });
    const html = await resp.text();

    // Extract events from the calendar HTML using regex patterns
    // USAPL uses tribe-events-calendar format
    const eventPattern = /tribe-events-calendar-month__calendar-event[^>]*>[\s\S]*?<a[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g;
    let match;
    while ((match = eventPattern.exec(html)) !== null) {
      const [, url, title] = match;
      if (title && url) {
        events.push({
          id: slugify(`usapl-${title}`),
          title: stripHtml(title.trim()),
          sport: 'powerlifting',
          event_date: extractDateFromURL(url) || new Date().toISOString().split('T')[0],
          location: 'USA',
          level: detectLevel(title),
          region: 'north-america',
          registration_url: url,
          source_url: 'https://www.usapowerlifting.com/calendar/',
          source_name: 'USAPL Calendar',
        });
      }
    }
  } catch (err) {
    console.error('[PL/USAPL] Fallback also failed:', err.message);
  }
}

// ── OpenPowerlifting ──────────────────────────────────────────
// OpenPowerlifting has a public API for meet data
async function scrapeOpenPowerlifting() {
  const events = [];

  try {
    // OpenPowerlifting provides a CSV/API of upcoming meets
    const resp = await safeFetch('https://www.openpowerlifting.org/api/meetcsv', { timeout: 15000 });
    const text = await resp.text();

    // Parse CSV — columns: MeetPath, Federation, Date, MeetCountry, MeetState, MeetTown, MeetName
    const lines = text.split('\n');
    const headers = lines[0]?.split(',');

    if (!headers) return events;

    const dateIdx = headers.indexOf('Date');
    const nameIdx = headers.indexOf('MeetName');
    const fedIdx = headers.indexOf('Federation');
    const countryIdx = headers.indexOf('MeetCountry');
    const townIdx = headers.indexOf('MeetTown');
    const stateIdx = headers.indexOf('MeetState');
    const pathIdx = headers.indexOf('MeetPath');

    // Only take future events
    const today = new Date().toISOString().split('T')[0];

    for (let i = 1; i < Math.min(lines.length, 200); i++) {
      const cols = lines[i]?.split(',');
      if (!cols || cols.length < headers.length) continue;

      const date = cols[dateIdx];
      if (!date || date < today) continue;

      const title = cols[nameIdx]?.replace(/"/g, '') || '';
      const country = cols[countryIdx]?.replace(/"/g, '') || '';
      const town = cols[townIdx]?.replace(/"/g, '') || '';
      const state = cols[stateIdx]?.replace(/"/g, '') || '';
      const federation = cols[fedIdx]?.replace(/"/g, '') || '';
      const meetPath = cols[pathIdx]?.replace(/"/g, '') || '';

      const location = [town, state, country].filter(Boolean).join(', ');

      events.push({
        id: slugify(`opl-${title}-${date}`),
        title: title || `${federation} Meet`,
        sport: 'powerlifting',
        event_date: date,
        location: location || country || 'Unknown',
        organizer: federation,
        level: detectLevel(title),
        region: detectRegion(location),
        registration_url: meetPath ? `https://www.openpowerlifting.org/${meetPath}` : null,
        source_url: `https://www.openpowerlifting.org/${meetPath}`,
        source_name: 'OpenPowerlifting',
      });
    }
  } catch (err) {
    console.warn('[PL/OpenPowerlifting] API not available:', err.message);
  }

  return events;
}

// ── IPF Calendar ──────────────────────────────────────────────
async function scrapeIPF() {
  const events = [];

  try {
    const resp = await safeFetch('https://www.powerlifting.sport/calendars/events.html', { timeout: 15000 });
    const html = await resp.text();

    // IPF events are typically in table rows
    const rowPattern = /<tr[^>]*class="[^"]*event[^"]*"[^>]*>([\s\S]*?)<\/tr>/gi;
    let match;

    while ((match = rowPattern.exec(html)) !== null) {
      const row = match[1];
      const cells = [];
      const cellPattern = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let cellMatch;
      while ((cellMatch = cellPattern.exec(row)) !== null) {
        cells.push(stripHtml(cellMatch[1]).trim());
      }

      // Extract link
      const linkMatch = row.match(/href="([^"]*?)"/);
      const link = linkMatch ? linkMatch[1] : null;

      if (cells.length >= 3) {
        const date = parseDate(cells[0]);
        const title = cells[1] || cells[2];
        const location = cells[2] || cells[3] || '';

        if (date && title) {
          events.push({
            id: slugify(`ipf-${title}-${date}`),
            title: title,
            sport: 'powerlifting',
            event_date: date,
            location: location,
            organizer: 'IPF',
            level: detectLevel(title),
            region: detectRegion(location),
            registration_url: link ? `https://www.powerlifting.sport${link}` : null,
            source_url: 'https://www.powerlifting.sport/calendars/events.html',
            source_name: 'IPF Calendar',
          });
        }
      }
    }
  } catch (err) {
    console.warn('[PL/IPF] Scrape failed:', err.message);
  }

  return events;
}

// ── Helpers ───────────────────────────────────────────────────
function formatLocation(venue) {
  if (!venue) return 'USA';
  const parts = [venue.city, venue.state || venue.province, venue.country].filter(Boolean);
  return parts.join(', ') || 'USA';
}

function extractDateFromURL(url) {
  const match = url?.match(/(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function truncate(str, len) {
  if (!str || str.length <= len) return str;
  return str.substring(0, len).replace(/\s+\S*$/, '') + '...';
}
