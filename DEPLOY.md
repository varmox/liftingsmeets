# LiftingMeets — Deployment Guide

## Architecture Overview

```
┌──────────────┐    Daily Cron     ┌─────────────────┐
│  Cloudflare  │◄──────────────────│   CF Worker      │
│  Pages       │   triggers        │   (Crawler)      │
│  (Hugo Site) │                   │                  │
└──────┬───────┘                   └────────┬─────────┘
       │                                    │
       │ auto-rebuild                       │ scrapes
       │ on push                            ▼
       │                           ┌─────────────────┐
       │                           │  Federation      │
       │      pushes markdown      │  Websites        │
       │◄──────────────────────────│  (USAPL, Hyrox,  │
       │      via GitHub API       │   CrossFit, etc) │
       │                           └─────────────────┘
       │
       ▼
┌──────────────┐
│   GitHub     │
│   Repo       │
│   (Source)   │
└──────────────┘
```

**All free tier.** No servers, no costs.

---

## Step 1: GitHub Repository

1. Create a GitHub repo (e.g. `liftingsmeets`)
2. Push this entire `liftingsmeets/` folder to the repo:

```bash
cd liftingsmeets
git init
git add .
git commit -m "Initial Hugo site + crawler"
git remote add origin https://github.com/YOUR_USERNAME/liftingsmeets.git
git push -u origin main
```

---

## Step 2: Cloudflare Pages (Hugo Site)

1. Go to [Cloudflare Dashboard](https://dash.cloudflare.com/) > Pages
2. Click **Create a project** > **Connect to Git**
3. Select your `liftingsmeets` repository
4. Configure build settings:
   - **Framework preset:** Hugo
   - **Build command:** `hugo`
   - **Build output directory:** `public`
   - **Root directory:** `/` (leave default)
5. Add environment variable:
   - `HUGO_VERSION` = `0.139.0`
6. Click **Save and Deploy**

Your site will be live at `liftingsmeets.pages.dev`.

### Custom Domain

1. In Pages project > **Custom domains**
2. Add `liftingsmeets.com`
3. If your domain is already on Cloudflare, the DNS records are added automatically
4. If not, add a CNAME record pointing to `liftingsmeets.pages.dev`

---

## Step 3: Crawler Worker

### 3a. Install Wrangler CLI

```bash
npm install -g wrangler
wrangler login
```

### 3b. Create the D1 Database

```bash
cd workers/crawler
wrangler d1 create liftingsmeets-events
```

Copy the `database_id` from the output and paste it into `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "liftingsmeets-events"
database_id = "YOUR_DATABASE_ID_HERE"
```

### 3c. Initialize the Database Schema

```bash
wrangler d1 execute liftingsmeets-events --file=sql/schema.sql
```

### 3d. Set Secrets

```bash
# GitHub Personal Access Token (needs 'repo' scope)
# Create at: https://github.com/settings/tokens/new
wrangler secret put GITHUB_TOKEN

# Your repo in "owner/repo" format
wrangler secret put GITHUB_REPO
# Enter: YOUR_USERNAME/liftingsmeets
```

### 3e. Deploy the Worker

```bash
wrangler deploy
```

The crawler will now:
- Run automatically **every day at 06:00 UTC** via Cron Trigger
- Scrape all configured sources for events
- Store them in D1
- Push new events to your GitHub repo as Hugo markdown
- Cloudflare Pages auto-rebuilds the site

### 3f. Test It

```bash
# Trigger a manual crawl
curl -X POST https://liftingsmeets-crawler.YOUR_SUBDOMAIN.workers.dev/run

# Check health
curl https://liftingsmeets-crawler.YOUR_SUBDOMAIN.workers.dev/health

# View events in D1
curl https://liftingsmeets-crawler.YOUR_SUBDOMAIN.workers.dev/events
```

---

## Step 4: Google Ads (Revenue)

1. Sign up for [Google AdSense](https://www.google.com/adsense/)
2. Get your publisher ID (`ca-pub-XXXXXXXXXX`)
3. Update `hugo.yaml`:
   ```yaml
   params:
     googleAdsClientId: "ca-pub-YOUR_ACTUAL_ID"
   ```
4. Edit `layouts/partials/ad-slot.html` — uncomment the AdSense code
5. Ad slots are already placed on:
   - Homepage (2 leaderboard slots)
   - Events listing page (2 slots)
   - Individual event pages (1 slot)
   - You can add sidebar ads too

---

## Step 5: Submit Form Backend

The event submission form currently points to Formspree. Set it up:

1. Create a free account at [formspree.io](https://formspree.io)
2. Create a new form, get the form ID
3. Update `layouts/submit/list.html`:
   ```html
   <form action="https://formspree.io/f/YOUR_FORM_ID" method="POST">
   ```
4. Submissions will be emailed to you for review

---

## Free Tier Limits

| Service | Free Limit | Your Usage |
|---------|-----------|------------|
| Cloudflare Pages | 500 builds/month, unlimited bandwidth | ~30 builds/month |
| Cloudflare Workers | 100k requests/day, 10ms CPU | ~10 requests/day |
| Cloudflare D1 | 5GB storage, 5M rows read/day | Minimal |
| GitHub API | 5,000 requests/hour | ~50/day |
| Formspree | 50 submissions/month | Depends on organizers |

---

## Adding New Event Sources

To add a new scraper source:

1. Create a new file in `workers/crawler/src/scrapers/` or add to existing sport files
2. Export an async function that returns an array of event objects:
   ```js
   {
     title: "Event Name",
     sport: "powerlifting", // or hyrox, crossfit, strongman
     event_date: "2026-05-10",
     location: "City, Country",
     // ... see utils.js for full schema
   }
   ```
3. Import and add it to the scrapers array in `src/index.js`
4. Redeploy: `wrangler deploy`

---

## Monitoring

- **Worker logs:** `wrangler tail` (real-time) or Cloudflare Dashboard > Workers > Logs
- **Scrape history:** Query `scrape_log` table via the `/events` API or D1 console
- **Build status:** Cloudflare Dashboard > Pages > Deployments
