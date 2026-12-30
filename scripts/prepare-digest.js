#!/usr/bin/env node

// ============================================================================
// Follow Builders — Prepare Digest
// ============================================================================
// Gathers everything the LLM needs to produce a digest:
// - Fetches the feeds from the feed repo (tweets + podcasts + blogs + papers/community)
// - Fetches the latest prompts from the same repo
// - Reads the user's config (language, delivery method)
// - Outputs a single JSON blob to stdout
//
// The LLM's ONLY job is to read this JSON, remix the content, and output
// the digest text. Everything else is handled here deterministically.
//
// Usage: node prepare-digest.js
// Output: JSON to stdout
// ============================================================================

import { readFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// -- Constants ---------------------------------------------------------------

const USER_DIR = join(homedir(), '.follow-builders');
const CONFIG_PATH = join(USER_DIR, 'config.json');

// Feeds and prompts are read from this fork, whose GitHub Actions regenerate
// them daily. Point FEED_REPO back at 'zarazhangrui/follow-builders' to consume
// the upstream feeds instead (the papers/community feed only exists here).
const FEED_REPO = 'Gabbie01/follow-builders';
const FEED_X_URL = `https://raw.githubusercontent.com/${FEED_REPO}/main/feed-x.json`;
const FEED_PODCASTS_URL = `https://raw.githubusercontent.com/${FEED_REPO}/main/feed-podcasts.json`;
const FEED_BLOGS_URL = `https://raw.githubusercontent.com/${FEED_REPO}/main/feed-blogs.json`;
const FEED_EXTRA_URL = `https://raw.githubusercontent.com/${FEED_REPO}/main/feed-extra.json`;

const PROMPTS_BASE = `https://raw.githubusercontent.com/${FEED_REPO}/main/prompts`;
const PROMPT_FILES = [
  'summarize-podcast.md',
  'summarize-tweets.md',
  'summarize-blogs.md',
  'summarize-papers.md',
  'summarize-community.md',
  'digest-intro.md',
  'translate.md'
];

// -- Fetch helpers -----------------------------------------------------------

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

// Same as fetchJSON but keeps the HTTP status, so a feed that simply is not
// published yet (404) can be reported as a note instead of an error.
async function fetchJSONWithStatus(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return { data: null, status: res.status };
    return { data: await res.json(), status: res.status };
  } catch (err) {
    return { data: null, status: 0, networkError: err.message };
  }
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.text();
}

// -- Main --------------------------------------------------------------------

async function main() {
  const errors = [];

  // 1. Read user config
  let config = {
    language: 'en',
    frequency: 'daily',
    delivery: { method: 'stdout' }
  };
  if (existsSync(CONFIG_PATH)) {
    try {
      config = JSON.parse(await readFile(CONFIG_PATH, 'utf-8'));
    } catch (err) {
      errors.push(`Could not read config: ${err.message}`);
    }
  }

  // 2. Fetch all four feeds
  const [feedX, feedPodcasts, feedBlogs, extra] = await Promise.all([
    fetchJSON(FEED_X_URL),
    fetchJSON(FEED_PODCASTS_URL),
    fetchJSON(FEED_BLOGS_URL),
    fetchJSONWithStatus(FEED_EXTRA_URL)
  ]);
  const feedExtra = extra.data;
  const notes = [];

  if (!feedX) errors.push('Could not fetch tweet feed');
  if (!feedPodcasts) errors.push('Could not fetch podcast feed');
  if (!feedBlogs) errors.push('Could not fetch blog feed');
  if (!feedExtra) {
    if (extra.status === 404) {
      notes.push(
        'Papers/community feed (feed-extra.json) is not published on the feed repo yet — skip the PAPERS and COMMUNITY sections.'
      );
    } else {
      errors.push(
        `Could not fetch papers/community feed (HTTP ${extra.status || 'network error'})`
      );
    }
  }
  if (feedX?.errors?.length) {
    errors.push(
      ...feedX.errors.map((error) => `Tweet feed problem: ${error}`)
    );
  }
  if (feedPodcasts?.errors?.length) {
    errors.push(
      ...feedPodcasts.errors.map((error) => `Podcast feed problem: ${error}`)
    );
  }
  if (feedBlogs?.errors?.length) {
    errors.push(
      ...feedBlogs.errors.map((error) => `Blog feed problem: ${error}`)
    );
  }
  if (feedExtra?.errors?.length) {
    errors.push(
      ...feedExtra.errors.map((error) => `Papers/community feed problem: ${error}`)
    );
  }

  // 3. Load prompts with priority: user custom > remote (GitHub) > local default
  //
  // If the user has a custom prompt at ~/.follow-builders/prompts/<file>,
  // use that (they personalized it — don't overwrite with remote updates).
  // Otherwise, fetch the latest from GitHub so they get central improvements.
  // If GitHub is unreachable, fall back to the local copy shipped with the skill.
  const prompts = {};
  const scriptDir = decodeURIComponent(new URL('.', import.meta.url).pathname);
  const localPromptsDir = join(scriptDir, '..', 'prompts');
  const userPromptsDir = join(USER_DIR, 'prompts');

  for (const filename of PROMPT_FILES) {
    const key = filename.replace('.md', '').replace(/-/g, '_');
    const userPath = join(userPromptsDir, filename);
    const localPath = join(localPromptsDir, filename);

    // Priority 1: user's custom prompt (they personalized it)
    if (existsSync(userPath)) {
      prompts[key] = await readFile(userPath, 'utf-8');
      continue;
    }

    // Priority 2: latest from GitHub (central updates)
    const remote = await fetchText(`${PROMPTS_BASE}/${filename}`);
    if (remote) {
      prompts[key] = remote;
      continue;
    }

    // Priority 3: local copy shipped with the skill
    if (existsSync(localPath)) {
      prompts[key] = await readFile(localPath, 'utf-8');
    } else {
      errors.push(`Could not load prompt: ${filename}`);
    }
  }

  // 4. Build the output — everything the LLM needs in one blob
  const output = {
    status: 'ok',
    generatedAt: new Date().toISOString(),

    // User preferences
    config: {
      language: config.language || 'en',
      frequency: config.frequency || 'daily',
      delivery: config.delivery || { method: 'stdout' }
    },

    // Content to remix
    podcasts: feedPodcasts?.podcasts || [],
    x: feedX?.x || [],
    blogs: feedBlogs?.blogs || [],
    papers: feedExtra?.papers || [],
    community: feedExtra?.community || [],

    // Stats for the LLM to reference
    stats: {
      podcastEpisodes: feedPodcasts?.podcasts?.length || 0,
      xBuilders: feedX?.x?.length || 0,
      totalTweets: (feedX?.x || []).reduce((sum, a) => sum + a.tweets.length, 0),
      blogPosts: feedBlogs?.blogs?.length || 0,
      papers: feedExtra?.papers?.length || 0,
      communityItems: feedExtra?.community?.length || 0,
      feedGeneratedAt:
        feedX?.generatedAt ||
        feedPodcasts?.generatedAt ||
        feedBlogs?.generatedAt ||
        feedExtra?.generatedAt ||
        null
    },

    // Prompts — the LLM reads these and follows the instructions
    prompts,

    // Informational notes (not failures)
    notes: notes.length > 0 ? notes : undefined,

    // Non-fatal errors
    errors: errors.length > 0 ? errors : undefined
  };

  console.log(JSON.stringify(output, null, 2));
}

main().catch(err => {
  console.error(JSON.stringify({
    status: 'error',
    message: err.message
  }));
  process.exit(1);
});
