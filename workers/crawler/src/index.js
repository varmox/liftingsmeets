/**
 * LiftingMeets Crawler — Cloudflare Worker
 *
 * Runs daily via Cron Trigger:
 *   1. Scrapes event sources for each sport
 *   2. Stores/updates events in D1
 *   3. Generates Hugo markdown for new events
 *   4. Pushes to GitHub → triggers Cloudflare Pages rebuild
 */

import { scrapePowerlifting } from './scrapers/powerlifting.js';
import { scrapeHyrox } from './scrapers/hyrox.js';
import { scrapeCrossfit } from './scrapers/crossfit.js';
import { scrapeStrongman } from './scrapers/strongman.js';
import { pushToGitHub } from './github.js';
import { generateMarkdown, slugify } from './utils.js';

export default {
  // ── Cron Trigger handler ──────────────────────────────────
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCrawler(env));
  },

  // ── HTTP handler (for manual triggers / health checks) ────
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/run' && request.method === 'POST') {
      ctx.waitUntil(runCrawler(env));
      return new Response(JSON.stringify({ status: 'Crawler started' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.pathname === '/health') {
      const result = await env.DB.prepare('SELECT COUNT(*) as count FROM events').first();
      return new Response(JSON.stringify({
        status: 'ok',
        totalEvents: result?.count || 0,
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/events') {
      const sport = url.searchParams.get('sport');
      let query = 'SELECT * FROM events WHERE status = ? ORDER BY event_date ASC';
      let params = ['active'];
      if (sport) {
        query = 'SELECT * FROM events WHERE status = ? AND sport = ? ORDER BY event_date ASC';
        params = ['active', sport];
      }
      const { results } = await env.DB.prepare(query).bind(...params).all();
      return new Response(JSON.stringify(results), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      name: 'LiftingMeets Crawler',
      endpoints: {
        'POST /run': 'Trigger a crawl manually',
        'GET /health': 'Health check + event count',
        'GET /events': 'List all events (optional ?sport= filter)',
      }
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
};

// ── Main crawler logic ────────────────────────────────────────
async function runCrawler(env) {
  console.log('[Crawler] Starting daily crawl...');
  const startTime = Date.now();

  // Initialize DB tables if needed
  await initDB(env.DB);

  // Run all scrapers (each returns an array of event objects)
  const scrapers = [
    { name: 'Powerlifting', fn: scrapePowerlifting },
    { name: 'Hyrox', fn: scrapeHyrox },
    { name: 'CrossFit', fn: scrapeCrossfit },
    { name: 'Strongman', fn: scrapeStrongman },
  ];

  let totalNew = 0;
  let totalUpdated = 0;

  for (const scraper of scrapers) {
    const logId = await startScrapeLog(env.DB, scraper.name);
    try {
      console.log(`[Crawler] Running ${scraper.name} scraper...`);
      const events = await scraper.fn();
      console.log(`[Crawler] ${scraper.name}: found ${events.length} events`);

      const { newCount, updatedCount } = await upsertEvents(env.DB, events);
      totalNew += newCount;
      totalUpdated += updatedCount;

      await finishScrapeLog(env.DB, logId, events.length, newCount, updatedCount, 'success');
    } catch (err) {
      console.error(`[Crawler] ${scraper.name} error:`, err.message);
      await finishScrapeLog(env.DB, logId, 0, 0, 0, 'error', err.message);
    }
  }

  // Push new/updated events to GitHub as Hugo markdown
  if (totalNew > 0 || totalUpdated > 0) {
    try {
      const unpushed = await getUnpushedEvents(env.DB);
      if (unpushed.length > 0) {
        console.log(`[Crawler] Pushing ${unpushed.length} events to GitHub...`);
        await pushToGitHub(env, unpushed);
        await markAsPushed(env.DB, unpushed.map(e => e.id));
        console.log(`[Crawler] GitHub push complete.`);
      }
    } catch (err) {
      console.error(`[Crawler] GitHub push error:`, err.message);
    }
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[Crawler] Done in ${duration}s. New: ${totalNew}, Updated: ${totalUpdated}`);
}

// ── Database helpers ──────────────────────────────────────────
async function initDB(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      sport TEXT NOT NULL,
      event_date TEXT NOT NULL,
      end_date TEXT,
      location TEXT NOT NULL,
      venue TEXT,
      organizer TEXT,
      level TEXT DEFAULT 'open',
      region TEXT,
      registration_url TEXT,
      price TEXT,
      summary TEXT,
      description TEXT,
      source_url TEXT,
      source_name TEXT,
      scraped_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      pushed_to_github INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active'
    );
    CREATE TABLE IF NOT EXISTS scrape_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_name TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      events_found INTEGER DEFAULT 0,
      events_new INTEGER DEFAULT 0,
      events_updated INTEGER DEFAULT 0,
      status TEXT DEFAULT 'running',
      error_message TEXT
    );
  `);
}

async function upsertEvents(db, events) {
  let newCount = 0;
  let updatedCount = 0;
  const now = new Date().toISOString();

  for (const event of events) {
    const id = event.id || slugify(event.title + '-' + event.event_date);
    const existing = await db.prepare('SELECT id, updated_at FROM events WHERE id = ?').bind(id).first();

    if (!existing) {
      await db.prepare(`
        INSERT INTO events (id, title, sport, event_date, end_date, location, venue, organizer, level, region, registration_url, price, summary, description, source_url, source_name, scraped_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, event.title, event.sport, event.event_date, event.end_date || null,
        event.location, event.venue || null, event.organizer || null,
        event.level || 'open', event.region || null,
        event.registration_url || null, event.price || null,
        event.summary || null, event.description || null,
        event.source_url || null, event.source_name || null,
        now, now
      ).run();
      newCount++;
    } else {
      await db.prepare(`
        UPDATE events SET
          title = ?, event_date = ?, end_date = ?, location = ?, venue = ?,
          organizer = ?, level = ?, region = ?, registration_url = ?,
          price = ?, summary = ?, description = ?, source_url = ?,
          updated_at = ?, pushed_to_github = 0
        WHERE id = ?
      `).bind(
        event.title, event.event_date, event.end_date || null,
        event.location, event.venue || null, event.organizer || null,
        event.level || 'open', event.region || null,
        event.registration_url || null, event.price || null,
        event.summary || null, event.description || null,
        event.source_url || null, now, id
      ).run();
      updatedCount++;
    }
  }

  return { newCount, updatedCount };
}

async function getUnpushedEvents(db) {
  const { results } = await db.prepare(
    'SELECT * FROM events WHERE pushed_to_github = 0 AND status = ?'
  ).bind('active').all();
  return results || [];
}

async function markAsPushed(db, ids) {
  for (const id of ids) {
    await db.prepare('UPDATE events SET pushed_to_github = 1 WHERE id = ?').bind(id).run();
  }
}

async function startScrapeLog(db, sourceName) {
  const result = await db.prepare(
    'INSERT INTO scrape_log (source_name, started_at) VALUES (?, ?)'
  ).bind(sourceName, new Date().toISOString()).run();
  return result.meta.last_row_id;
}

async function finishScrapeLog(db, logId, found, newCount, updated, status, error = null) {
  await db.prepare(`
    UPDATE scrape_log SET finished_at = ?, events_found = ?, events_new = ?, events_updated = ?, status = ?, error_message = ?
    WHERE id = ?
  `).bind(new Date().toISOString(), found, newCount, updated, status, error, logId).run();
}
