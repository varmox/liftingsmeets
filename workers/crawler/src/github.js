/**
 * GitHub API Integration
 *
 * Pushes new/updated event markdown files to the Hugo content repo.
 * This triggers Cloudflare Pages to rebuild the site automatically.
 *
 * Required secrets:
 *   GITHUB_TOKEN — Personal Access Token with 'repo' scope
 *   GITHUB_REPO  — "owner/repo" format, e.g. "nick/liftingsmeets"
 */

import { generateMarkdown, slugify } from './utils.js';

const GITHUB_API = 'https://api.github.com';
const BRANCH = 'main';
const CONTENT_PATH = 'content/events';

/**
 * Push an array of event objects to GitHub as Hugo markdown files.
 * Uses the GitHub Contents API (single file at a time, good for free tier).
 * For bulk updates, uses the Git Trees API to batch commits.
 */
export async function pushToGitHub(env, events) {
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPO;

  if (!token || !repo) {
    console.warn('[GitHub] Missing GITHUB_TOKEN or GITHUB_REPO — skipping push');
    return;
  }

  // Batch events into a single commit using the Git Trees API
  // This is more efficient and creates a cleaner git history
  if (events.length > 5) {
    await batchCommit(token, repo, events);
  } else {
    // For small batches, use the simpler Contents API
    for (const event of events) {
      await pushSingleFile(token, repo, event);
    }
  }
}

// ── Single file push (Contents API) ──────────────────────────
async function pushSingleFile(token, repo, event) {
  const slug = event.id || slugify(event.title + '-' + event.event_date);
  const path = `${CONTENT_PATH}/${slug}.md`;
  const content = generateMarkdown(event);
  const contentBase64 = btoa(unescape(encodeURIComponent(content)));

  // Check if file already exists (to get its SHA for updates)
  let sha = null;
  try {
    const existing = await githubFetch(token, `${GITHUB_API}/repos/${repo}/contents/${path}?ref=${BRANCH}`);
    if (existing.sha) sha = existing.sha;
  } catch (e) {
    // File doesn't exist yet — that's fine
  }

  const body = {
    message: `[bot] ${sha ? 'Update' : 'Add'} event: ${event.title}`,
    content: contentBase64,
    branch: BRANCH,
  };
  if (sha) body.sha = sha;

  await githubFetch(token, `${GITHUB_API}/repos/${repo}/contents/${path}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

  console.log(`[GitHub] ${sha ? 'Updated' : 'Created'}: ${path}`);
}

// ── Batch commit (Git Trees API) ─────────────────────────────
async function batchCommit(token, repo, events) {
  // 1. Get the latest commit SHA on the branch
  const ref = await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/refs/heads/${BRANCH}`);
  const latestCommitSha = ref.object.sha;

  // 2. Get the tree of that commit
  const commit = await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/commits/${latestCommitSha}`);
  const baseTreeSha = commit.tree.sha;

  // 3. Create blobs for each event file
  const treeItems = [];
  for (const event of events) {
    const slug = event.id || slugify(event.title + '-' + event.event_date);
    const content = generateMarkdown(event);

    const blob = await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({
        content: content,
        encoding: 'utf-8',
      }),
    });

    treeItems.push({
      path: `${CONTENT_PATH}/${slug}.md`,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  // 4. Create a new tree
  const tree = await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });

  // 5. Create the commit
  const newCommit = await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: `[bot] Auto-update: ${events.length} events scraped on ${new Date().toISOString().split('T')[0]}`,
      tree: tree.sha,
      parents: [latestCommitSha],
    }),
  });

  // 6. Update the branch reference
  await githubFetch(token, `${GITHUB_API}/repos/${repo}/git/refs/heads/${BRANCH}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha }),
  });

  console.log(`[GitHub] Batch commit: ${events.length} files, SHA: ${newCommit.sha.substring(0, 7)}`);
}

// ── GitHub API helper ─────────────────────────────────────────
async function githubFetch(token, url, options = {}) {
  const resp = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'LiftingMeets-Crawler/1.0',
      ...options.headers,
    },
  });

  if (!resp.ok) {
    const errorBody = await resp.text();
    throw new Error(`GitHub API ${resp.status}: ${errorBody.substring(0, 200)}`);
  }

  return resp.json();
}
