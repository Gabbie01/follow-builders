#!/usr/bin/env node

// ============================================================================
// Follow Builders — Central Feed Generator
// ============================================================================
// Runs on GitHub Actions (daily at 6am UTC) to fetch content and publish
// feed-x.json, feed-podcasts.json, feed-blogs.json, and feed-extra.json
// (feed-extra.json holds the papers + community sections).
//
// Podcasts: transcripts come from each RSS feed's own <podcast:transcript> tag
// (Podcasting 2.0) or, as a last resort, the episode's show notes. POD2TXT_API_KEY
// is OPTIONAL — when it is set, pod2txt is tried first for better transcripts.
//
// Deduplication: tracks previously seen tweet IDs, episode GUIDs, and article
// URLs in state-feed.json so content is never repeated across runs.
//
// Usage: node generate-feed.js [--tweets-only | --podcasts-only | --blogs-only
//                              | --papers-only | --community-only | --extra-only]
// Env vars needed: X_BEARER_TOKEN
// Env vars optional: POD2TXT_API_KEY (better podcast transcripts),
//                    GITHUB_TOKEN (raises the GitHub API rate limit for the
//                    release feed; unauthenticated requests also work)
// ============================================================================

import { readFile, writeFile } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";

// -- Constants ---------------------------------------------------------------

const POD2TXT_BASE = "https://pod2txt.vercel.app/api";
const X_API_BASE = "https://api.x.com/2";
// Some RSS hosts (notably Substack) block non-browser user agents from cloud IPs.
// Using a real Chrome UA avoids 403 errors in GitHub Actions.
const RSS_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TWEET_LOOKBACK_HOURS = 24;
const PODCAST_LOOKBACK_HOURS = 336; // 14 days — podcasts publish weekly/biweekly, not daily
// Show notes are the last-resort podcast fallback (no pod2txt key and no
// <podcast:transcript> in the feed); capped so a long HTML blurb cannot
// dominate the feed.
const MAX_SHOW_NOTES_CHARS = 8000;
// <podcast:transcript> payload types we can convert, best first.
const TRANSCRIPT_TYPE_PRIORITY = [
  "text/html",
  "text/vtt",
  "application/x-subrip",
  "application/srt",
  "text/plain",
  "application/json",
];
// Each show contributes at most MAX_EPISODES_PER_PODCAST episode per run, and
// only the newest MAX_TOTAL_EPISODES are kept overall. Episodes dropped by the
// cap have their "seen" mark cleared so they come back on a later run.
const MAX_EPISODES_PER_PODCAST = 1;
const MAX_TOTAL_EPISODES = 3;
const BLOG_LOOKBACK_HOURS = 72;
const MAX_TWEETS_PER_USER = 3;
const MAX_ARTICLES_PER_BLOG = 3;
// Safety net for the digest: with 6 blog sources x 3 posts the blog section
// alone could reach 18 entries. Keep the newest MAX_TOTAL_BLOG_POSTS and let
// the dropped ones come back on a later run (their "seen" mark is cleared).
const MAX_TOTAL_BLOG_POSTS = 15;
const X_USER_LOOKUP_BATCH_SIZE = 5;
const X_RETRY_STATUSES = new Set([500, 502, 503, 504]);
const X_RETRY_ATTEMPTS = 3;
// User: Read is billed per returned user, and a handle's numeric id never
// changes, so handle -> { id, name, description } is cached in state-feed.json
// and only re-looked-up once the entry is older than the TTL. This removes the
// billed user lookups on most runs while still refreshing bios monthly.
const X_USER_CACHE_TTL_HOURS = 24 * 30;

// -- Papers + community constants -------------------------------------------

// arXiv's legacy API. Terms of Use (https://info.arxiv.org/help/api/tou.html)
// allow retrieving and sharing descriptive metadata (title, abstract, authors,
// identifiers, categories) and building discovery/notification tools, but cap
// usage at one request every three seconds on a single connection and forbid
// storing or serving the e-prints themselves. We keep metadata + abstract only,
// never PDFs, and sleep between category queries.
const ARXIV_API_BASE = "http://export.arxiv.org/api/query";
const ARXIV_REQUEST_DELAY_MS = 3100;
const HF_DAILY_PAPERS_URL = "https://huggingface.co/api/daily_papers";
const HN_ALGOLIA_BASE = "https://hn.algolia.com/api/v1/search_by_date";
const GITHUB_API_BASE = "https://api.github.com";
// Identifies this aggregator to the JSON APIs (arXiv, HN, GitHub, HF).
const API_USER_AGENT =
  "FollowBuilders/1.0 (feed aggregator; +https://github.com/zarazhangrui/follow-builders)";
const PAPERS_LOOKBACK_HOURS = 96; // 4 days — arXiv does not announce on weekends
const COMMUNITY_LOOKBACK_HOURS = 48;
const MAX_PAPERS_PER_SOURCE = 5;
const MAX_TOTAL_PAPERS = 10;
const MAX_COMMUNITY_PER_SOURCE = 5;
const MAX_TOTAL_COMMUNITY = 10;
const MAX_CONTENT_CHARS = 6000; // release notes / long bodies are truncated
const API_TIMEOUT_MS = 30000;
// HN titles and general-purpose blog feeds are noisy, so a source can require
// at least one AI-related keyword (keywordFilter: "ai" in the config).
const DEFAULT_AI_KEYWORDS = [
  "\\bAI\\b",
  "\\bLLMs?\\b",
  "\\bGPT\\b",
  "Claude",
  "Anthropic",
  "OpenAI",
  "Gemini",
  "DeepMind",
  "\\bagents?\\b",
  "\\bmodels?\\b",
  "neural",
  "transformer",
  "diffusion",
  "inference",
  "machine learning",
  "deep learning",
  "\\bAGI\\b",
  "Llama",
  "Mistral",
  "DeepSeek",
  "Qwen",
  "Copilot",
];

// State file lives in the repo root so it gets committed by GitHub Actions
const SCRIPT_DIR = decodeURIComponent(new URL(".", import.meta.url).pathname);
const STATE_PATH = join(SCRIPT_DIR, "..", "state-feed.json");

// -- State Management --------------------------------------------------------

// Tracks which tweet IDs and video IDs we've already included in feeds
// so we never send the same content twice across runs.

async function loadState() {
  if (!existsSync(STATE_PATH)) {
    return { seenTweets: {}, seenVideos: {}, seenArticles: {}, xUsers: {} };
  }
  try {
    const state = JSON.parse(await readFile(STATE_PATH, "utf-8"));
    // Ensure the newer keys exist for older state files
    if (!state.seenArticles) state.seenArticles = {};
    if (!state.xUsers) state.xUsers = {};
    return state;
  } catch {
    return { seenTweets: {}, seenVideos: {}, seenArticles: {}, xUsers: {} };
  }
}

async function saveState(state) {
  // Prune entries older than 7 days to prevent the file from growing forever
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  for (const [id, ts] of Object.entries(state.seenTweets)) {
    if (ts < cutoff) delete state.seenTweets[id];
  }
  for (const [id, ts] of Object.entries(state.seenVideos)) {
    if (ts < cutoff) delete state.seenVideos[id];
  }
  for (const [id, ts] of Object.entries(state.seenArticles || {})) {
    if (ts < cutoff) delete state.seenArticles[id];
  }
  // Drop cached X user ids past their TTL; they are simply looked up again
  const userCutoff = Date.now() - X_USER_CACHE_TTL_HOURS * 60 * 60 * 1000;
  for (const [handle, entry] of Object.entries(state.xUsers || {})) {
    if (!entry || !entry.id || !entry.cachedAt || entry.cachedAt < userCutoff) {
      delete state.xUsers[handle];
    }
  }
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2));
}

// -- Load Sources ------------------------------------------------------------

async function loadSources() {
  const sourcesPath = join(SCRIPT_DIR, "..", "config", "default-sources.json");
  return JSON.parse(await readFile(sourcesPath, "utf-8"));
}

// -- Podcast Fetching (RSS + pod2txt) ----------------------------------------

// Parses an RSS feed XML string and returns episode objects with
// title, publishedAt, guid, and link. RSS feeds list newest first.
function parseRssFeed(xml) {
  const episodes = [];
  // Match each <item> block in the RSS feed
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let itemMatch;
  while ((itemMatch = itemRegex.exec(xml)) !== null) {
    const block = itemMatch[1];

    // Extract title (inside CDATA or plain text)
    const titleMatch =
      block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) ||
      block.match(/<title>([\s\S]*?)<\/title>/);
    const title = titleMatch ? decodeXmlText(titleMatch[1].trim()) : "Untitled";

    // Extract GUID (unique episode identifier), stripping CDATA wrapper if present
    const guidMatch =
      block.match(/<guid[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/guid>/) ||
      block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/);
    const guid = guidMatch ? decodeXmlText(guidMatch[1].trim()) : null;

    // Extract publish date
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const publishedAt = pubDateMatch
      ? new Date(pubDateMatch[1].trim()).toISOString()
      : null;

    // Extract episode link (for the feed output URL)
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
    const link = linkMatch ? decodeXmlText(linkMatch[1].trim()) : null;

    // Podcasting 2.0 transcripts: <podcast:transcript url="..." type="..." />.
    // A single item can carry several (different formats and languages).
    const transcripts = [];
    const transcriptRegex = /<podcast:transcript\b([^>]*)>/gi;
    let transcriptMatch;
    while ((transcriptMatch = transcriptRegex.exec(block)) !== null) {
      const attrs = transcriptMatch[1];
      const url = (attrs.match(/\burl="([^"]+)"/) || [])[1];
      if (!url) continue;
      transcripts.push({
        url: decodeXmlText(url),
        type: ((attrs.match(/\btype="([^"]+)"/) || [])[1] || "").toLowerCase(),
        language: (attrs.match(/\blanguage="([^"]+)"/) || [])[1] || "",
        rel: (attrs.match(/\brel="([^"]+)"/) || [])[1] || "",
      });
    }

    // Show notes: the keyless last-resort content source.
    const descMatch =
      block.match(
        /<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/i,
      ) ||
      block.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/i) ||
      block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i) ||
      block.match(/<description>([\s\S]*?)<\/description>/i);
    const description = descMatch ? descMatch[1].trim() : null;

    if (guid) {
      episodes.push({
        title,
        guid,
        publishedAt,
        link,
        transcripts,
        description,
      });
    }
  }
  return episodes;
}

// -- YouTube Episode URL Lookup ----------------------------------------------
// Podcast RSS feeds don't know about YouTube, so to get the exact YouTube
// video URL for an episode we look up the channel's recent videos and match
// by title. Free, no API key required. Tries Atom RSS first (stable but
// returns 500 for some channels), falls back to scraping the /videos page.

// Derives a YouTube Atom feed URL from a channel or playlist URL.
// Handles three URL shapes: /@handle, /channel/UCxxx, /playlist?list=PLxxx.
async function getYouTubeFeedUrl(channelUrl) {
  if (!channelUrl || !channelUrl.includes("youtube.com")) return null;

  const playlistMatch = channelUrl.match(/[?&]list=([A-Za-z0-9_-]+)/);
  if (playlistMatch) {
    return `https://www.youtube.com/feeds/videos.xml?playlist_id=${playlistMatch[1]}`;
  }

  const channelIdMatch = channelUrl.match(/\/channel\/(UC[A-Za-z0-9_-]+)/);
  if (channelIdMatch) {
    return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelIdMatch[1]}`;
  }

  // /@handle URLs need a round-trip: fetch the channel page and pull the
  // channelId out of its HTML. YouTube embeds it in several places; the
  // "channelId":"UC..." pattern in the JSON blob is the most reliable.
  if (channelUrl.match(/\/@[A-Za-z0-9_.-]+/)) {
    try {
      const res = await fetch(channelUrl, {
        headers: {
          "User-Agent": RSS_USER_AGENT,
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const html = await res.text();
      const idMatch =
        html.match(/"channelId":"(UC[A-Za-z0-9_-]{20,})"/) ||
        html.match(
          /<meta\s+itemprop="(?:identifier|channelId)"\s+content="(UC[A-Za-z0-9_-]{20,})"/,
        );
      if (idMatch) {
        return `https://www.youtube.com/feeds/videos.xml?channel_id=${idMatch[1]}`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

// Scrapes recent videos from a YouTube channel's /videos page by parsing
// the ytInitialData JSON embedded in the HTML. Used as a fallback when the
// Atom RSS endpoint is unavailable. YouTube's internal data shapes change
// occasionally, so we defensively navigate both the rich-grid (channel page)
// and playlist-video-list (playlist page) structures.
function parseYouTubePageData(html) {
  const videos = [];
  const m = html.match(/var\s+ytInitialData\s*=\s*({[\s\S]*?});\s*<\/script>/);
  if (!m) return videos;

  let data;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return videos;
  }

  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  for (const tab of tabs) {
    const gridItems =
      tab?.tabRenderer?.content?.richGridRenderer?.contents || [];
    for (const it of gridItems) {
      const v = it?.richItemRenderer?.content?.videoRenderer;
      if (v?.videoId) {
        const title = v.title?.runs?.[0]?.text || v.title?.simpleText || "";
        if (title) {
          videos.push({
            title,
            url: `https://www.youtube.com/watch?v=${v.videoId}`,
          });
        }
      }
    }
    if (videos.length > 0) break;

    const playlistItems =
      tab?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
        ?.itemSectionRenderer?.contents?.[0]?.playlistVideoListRenderer
        ?.contents || [];
    for (const it of playlistItems) {
      const v = it?.playlistVideoRenderer;
      if (v?.videoId) {
        const title = v.title?.runs?.[0]?.text || v.title?.simpleText || "";
        if (title) {
          videos.push({
            title,
            url: `https://www.youtube.com/watch?v=${v.videoId}`,
          });
        }
      }
    }
    if (videos.length > 0) break;
  }
  return videos;
}

// Fetches recent videos for a YouTube channel/playlist URL. Tries the Atom
// feed first, then scrapes the /videos page if the feed is unavailable.
async function fetchYouTubeVideos(channelUrl) {
  const feedUrl = await getYouTubeFeedUrl(channelUrl);
  if (feedUrl) {
    try {
      const res = await fetch(feedUrl, {
        headers: { "User-Agent": RSS_USER_AGENT },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const videos = parseYouTubeFeed(await res.text());
        if (videos.length > 0) return videos;
      }
    } catch {
      // fall through to scraping
    }
  }

  if (!channelUrl || !channelUrl.includes("youtube.com")) return [];
  // Playlist URLs should not be mutated; channel URLs need /videos appended
  // so we hit the uploads grid rather than the channel home/shorts page.
  const videosPageUrl = channelUrl.includes("/playlist?")
    ? channelUrl
    : channelUrl.replace(/\/$/, "") + "/videos";
  try {
    const res = await fetch(videosPageUrl, {
      headers: {
        "User-Agent": RSS_USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return [];
    return parseYouTubePageData(await res.text());
  } catch {
    return [];
  }
}

// Parses a YouTube Atom feed and returns { title, url } for each entry.
function parseYouTubeFeed(xml) {
  const videos = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let entryMatch;
  while ((entryMatch = entryRegex.exec(xml)) !== null) {
    const block = entryMatch[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const videoIdMatch = block.match(/<yt:videoId>([\s\S]*?)<\/yt:videoId>/);
    if (titleMatch && videoIdMatch) {
      videos.push({
        title: titleMatch[1].trim(),
        url: `https://www.youtube.com/watch?v=${videoIdMatch[1].trim()}`,
      });
    }
  }
  return videos;
}

// Lowercase, strip punctuation, collapse whitespace — so minor title
// differences between a podcast feed and its YouTube upload don't block a match.
function normalizeTitle(t) {
  return t
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Finds the YouTube video whose title best matches the podcast episode title.
// Uses substring match first, then token overlap (>=50% of episode's content
// words must appear in the video title). Returns null if no confident match.
async function findYouTubeEpisodeUrl(channelUrl, episodeTitle) {
  const videos = await fetchYouTubeVideos(channelUrl);
  if (videos.length === 0) return null;

  const needle = normalizeTitle(episodeTitle);
  const needleTokens = new Set(needle.split(" ").filter((w) => w.length > 2));
  if (needleTokens.size === 0) return null;

  let bestUrl = null;
  let bestScore = 0;
  for (const v of videos) {
    const hay = normalizeTitle(v.title);
    if (hay && (hay.includes(needle) || needle.includes(hay))) {
      return v.url;
    }
    const hayTokens = new Set(hay.split(" ").filter((w) => w.length > 2));
    let overlap = 0;
    for (const tok of needleTokens) if (hayTokens.has(tok)) overlap++;
    const score = overlap / needleTokens.size;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = v.url;
    }
  }
  return bestScore >= 0.5 ? bestUrl : null;
}

// Fetches a transcript from pod2txt. The API is async: first request may
// return "processing", so we poll until "ready" (up to 5 attempts, ~2.5 min).
async function fetchPod2txtTranscript(rssUrl, guid, apiKey) {
  const maxAttempts = 5;
  const pollInterval = 30000; // 30 seconds between polls

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(`${POD2TXT_BASE}/transcript`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedurl: rssUrl, guid, apikey: apiKey }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { error: `HTTP ${res.status}: ${text}` };
    }

    const data = await res.json();

    if (data.status === "ready" && data.url) {
      // Transcript is ready — fetch the text from the provided URL
      const txtRes = await fetch(data.url);
      if (!txtRes.ok)
        return {
          error: `Failed to fetch transcript text: HTTP ${txtRes.status}`,
        };
      const transcript = await txtRes.text();
      return { transcript };
    }

    if (data.status === "processing") {
      console.error(
        `      pod2txt: processing (attempt ${attempt}/${maxAttempts}), waiting ${pollInterval / 1000}s...`,
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, pollInterval));
      }
      continue;
    }

    // Unexpected status or error from the API
    return { error: data.message || `Unexpected status: ${data.status}` };
  }

  return { error: "Timed out waiting for transcript processing" };
}

// -- Keyless podcast transcripts (RSS <podcast:transcript>) -------------------
// Most podcast hosts now publish a transcript URL inside the feed itself
// (Podcasting 2.0). When pod2txt is unavailable we use that directly — no API
// key and no extra service — and fall back to the episode's show notes.

// Picks the best <podcast:transcript> entry: a format we can convert, English
// when several languages are offered, captions preferred over other rels.
function pickRssTranscript(transcripts) {
  if (!Array.isArray(transcripts) || transcripts.length === 0) return null;
  const usable = transcripts.filter(
    (t) => t.url && TRANSCRIPT_TYPE_PRIORITY.includes(t.type),
  );
  if (usable.length === 0) return null;
  const score = (t) => {
    let s = TRANSCRIPT_TYPE_PRIORITY.indexOf(t.type);
    if (t.language && !/^en/i.test(t.language)) s += 100;
    if (t.rel && t.rel !== "captions") s += 10;
    return s;
  };
  return usable.sort((a, b) => score(a) - score(b))[0];
}

// Converts a transcript payload (VTT / SRT / HTML / JSON / plain text) into
// plain text. Rolling captions often repeat a line, so consecutive duplicates
// are dropped.
function transcriptToText(raw, type) {
  if (!raw) return "";
  const t = (type || "").toLowerCase();

  if (t === "application/json") {
    try {
      const data = JSON.parse(raw);
      const segments = data.segments || data.results || [];
      return segments
        .map((s) => {
          const body = (s.body || s.text || "").trim();
          const speaker = (s.speaker || s.speakerName || "").trim();
          return speaker ? `${speaker}: ${body}` : body;
        })
        .filter(Boolean)
        .join("\n")
        .trim();
    } catch {
      return "";
    }
  }

  if (t === "text/html") return htmlToText(raw);

  if (t === "text/vtt" || t === "application/x-subrip" || t === "application/srt") {
    const lines = raw
      .replace(/^WEBVTT[^\n]*\n?/i, "")
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/<v\s+([^>]+)>/gi, "$1: ") // keep speaker names
          .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, " ") // inline timestamps
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter((line) => {
        if (!line) return false;
        if (/^\d+$/.test(line)) return false; // SRT cue numbers
        if (/-->/.test(line)) return false; // cue timing lines
        if (/^NOTE\b/.test(line)) return false; // VTT comments
        if (/^(Kind|Language):/i.test(line)) return false; // VTT metadata
        return true;
      });
    const deduped = [];
    for (const line of lines) {
      if (deduped[deduped.length - 1] !== line) deduped.push(line);
    }
    return deduped.join(" ").replace(/\s+/g, " ").trim();
  }

  return raw.trim();
}

// Fetches and converts an episode's own <podcast:transcript>. Keyless.
async function fetchRssTranscript(episode) {
  const picked = pickRssTranscript(episode.transcripts);
  if (!picked) return { error: "no usable <podcast:transcript> in RSS" };

  try {
    const res = await fetch(picked.url, {
      headers: {
        "User-Agent": RSS_USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      return { error: `transcript HTTP ${res.status} (${picked.type})` };
    }
    const raw = await res.text();
    const transcript = transcriptToText(raw, picked.type);
    if (transcript.length < 200) {
      return {
        error: `transcript too short (${transcript.length} chars, ${picked.type})`,
      };
    }
    return { transcript, transcriptType: picked.type };
  } catch (err) {
    return { error: `transcript fetch failed: ${err.message}` };
  }
}

// Main podcast fetching function. For each podcast:
// 1. Fetches the RSS feed to discover episodes
// 2. Filters by lookback window and dedup
// 3. Fetches transcript via pod2txt for the newest unseen episode
async function fetchPodcastContent(podcasts, apiKey, state, errors) {
  const cutoff = new Date(Date.now() - PODCAST_LOOKBACK_HOURS * 60 * 60 * 1000);
  const allCandidates = [];

  // Step 1: Discover episodes from each podcast's RSS feed
  for (const podcast of podcasts) {
    if (!podcast.rssUrl) {
      errors.push(`Podcast: No rssUrl configured for ${podcast.name}`);
      continue;
    }

    try {
      console.error(`  Fetching RSS for ${podcast.name}...`);
      const rssRes = await fetch(podcast.rssUrl, {
        headers: {
          "User-Agent": RSS_USER_AGENT,
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "Accept-Language": "en-US,en;q=0.9",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
        signal: AbortSignal.timeout(30000), // 30 second timeout for large feeds
      });

      if (!rssRes.ok) {
        console.error(
          `  ${podcast.name}: RSS fetch failed — HTTP ${rssRes.status}`,
        );
        errors.push(
          `Podcast: Failed to fetch RSS for ${podcast.name}: HTTP ${rssRes.status}`,
        );
        continue;
      }

      const rssXml = await rssRes.text();
      const episodes = parseRssFeed(rssXml);
      console.error(
        `  ${podcast.name}: found ${episodes.length} episodes in RSS feed`,
      );

      // Check the 3 most recent episodes, skip already-seen ones
      for (const episode of episodes.slice(0, 3)) {
        if (state.seenVideos[episode.guid]) {
          console.error(`    Skipping "${episode.title}" (already seen)`);
          continue;
        }

        console.error(
          `    Candidate: "${episode.title}" published=${episode.publishedAt || "unknown"}`,
        );
        allCandidates.push({ podcast, ...episode });
      }
    } catch (err) {
      errors.push(`Podcast: Error processing ${podcast.name}: ${err.message}`);
    }
  }

  console.error(
    `  Total candidates: ${allCandidates.length}, cutoff: ${cutoff.toISOString()}`,
  );

  // Step 2: Filter by lookback window, sort newest first
  const byNewestFirst = (a, b) => {
    // Newest first; dateless ones go to the end
    if (a.publishedAt && b.publishedAt)
      return new Date(b.publishedAt) - new Date(a.publishedAt);
    if (a.publishedAt) return -1;
    if (b.publishedAt) return 1;
    return 0;
  };

  const withinWindow = allCandidates
    .filter((v) => !v.publishedAt || new Date(v.publishedAt) >= cutoff)
    .sort(byNewestFirst);

  console.error(`  Within window: ${withinWindow.length} episode(s)`);
  for (const v of withinWindow) {
    console.error(`    - "${v.title}" published=${v.publishedAt || "unknown"}`);
  }

  // Step 3: Every show contributes at most MAX_EPISODES_PER_PODCAST episode:
  // walk that show's candidates newest-first and keep the first one with usable
  // content. Sources, in order: pod2txt (only when POD2TXT_API_KEY is set), the
  // episode's own <podcast:transcript> from the RSS feed (keyless), then the
  // show notes.
  const picked = [];

  for (const podcast of podcasts) {
    const candidates = withinWindow.filter((v) => v.podcast === podcast);
    if (candidates.length === 0) continue;

    let added = 0;
    for (const selected of candidates) {
      console.error(
        `    Fetching content for "${selected.title}" (${podcast.name})...`,
      );

      let result = null;
      let transcriptSource = null;

      if (apiKey) {
        result = await fetchPod2txtTranscript(
          selected.podcast.rssUrl,
          selected.guid,
          apiKey,
        );
        if (result.transcript) transcriptSource = "pod2txt";
      }

      if (!result || !result.transcript) {
        const rssResult = await fetchRssTranscript(selected);
        if (rssResult.transcript) {
          result = rssResult;
          transcriptSource = "rss-transcript";
        } else if (selected.description) {
          const notes = htmlToText(selected.description).slice(
            0,
            MAX_SHOW_NOTES_CHARS,
          );
          if (notes.length >= 200) {
            result = { transcript: notes };
            transcriptSource = "show-notes";
          } else {
            result = {
              error: `${rssResult.error}; show notes too short (${notes.length} chars)`,
            };
          }
        } else {
          result = {
            error: rssResult.error || "no transcript and no show notes",
          };
        }
      }

      // Mark as seen regardless so we don't retry failed episodes daily
      state.seenVideos[selected.guid] = Date.now();

      if (result.error) {
        console.error(
          `    Content error: ${result.error} — trying next candidate`,
        );
        errors.push(
          `Podcast: Content error for "${selected.title}": ${result.error}`,
        );
        continue;
      }

      if (!result.transcript) {
        console.error(
          `    Empty content for "${selected.title}" — trying next candidate`,
        );
        continue;
      }

      console.error(
        `    Selected: "${selected.title}" (${transcriptSource}, ${result.transcript.length} chars)`,
      );

      // Prefer the exact YouTube video URL; otherwise use the episode's own page
      // from the RSS feed. The channel URL is a last resort — the digest must
      // never link to a channel page.
      const youtubeUrl = await findYouTubeEpisodeUrl(
        selected.podcast.url,
        selected.title,
      );
      if (youtubeUrl) {
        console.error(`    Matched YouTube episode URL: ${youtubeUrl}`);
      } else if (selected.link) {
        console.error(
          `    No YouTube match — using episode link: ${selected.link}`,
        );
      } else {
        console.error(
          `    No YouTube match and no episode link — using channel URL`,
        );
      }

      picked.push({
        source: "podcast",
        name: selected.podcast.name,
        title: selected.title,
        guid: selected.guid,
        url: youtubeUrl || selected.link || selected.podcast.url,
        publishedAt: selected.publishedAt,
        transcript: result.transcript,
        transcriptSource,
      });

      added += 1;
      if (added >= MAX_EPISODES_PER_PODCAST) break;
    }
  }

  if (picked.length === 0) {
    console.error(`    No candidates had usable content`);
    return [];
  }

  // Keep only the newest MAX_TOTAL_EPISODES overall. Dropped episodes get their
  // "seen" mark cleared so they can still show up on a later run.
  let episodes = picked;
  if (picked.length > MAX_TOTAL_EPISODES) {
    const sorted = [...picked].sort(byNewestFirst);
    episodes = sorted.slice(0, MAX_TOTAL_EPISODES);
    const keptGuids = new Set(episodes.map((e) => e.guid));
    for (const episode of picked) {
      if (keptGuids.has(episode.guid)) continue;
      delete state.seenVideos[episode.guid];
      console.error(
        `  Dropped "${episode.title}" (over MAX_TOTAL_EPISODES=${MAX_TOTAL_EPISODES}) — will return on a later run`,
      );
    }
  }

  console.error(
    `  Selected ${episodes.length} episode(s) from ${new Set(episodes.map((e) => e.name)).size} show(s)`,
  );
  return episodes;
}

// -- X/Twitter Fetching (Official API v2) ------------------------------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchXWithRetry(url, options) {
  let lastResponse;
  for (let attempt = 1; attempt <= X_RETRY_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, options);
      lastResponse = res;
      if (!X_RETRY_STATUSES.has(res.status) || attempt === X_RETRY_ATTEMPTS) {
        return res;
      }
    } catch (err) {
      if (attempt === X_RETRY_ATTEMPTS) throw err;
    }
    await sleep(1000 * attempt);
  }
  return lastResponse;
}

async function fetchXContent(xAccounts, bearerToken, state, errors) {
  const results = [];
  const cutoff = new Date(Date.now() - TWEET_LOOKBACK_HOURS * 60 * 60 * 1000);

  // Resolve handles to numeric user ids. User: Read is billed per returned
  // user, so known handles come from the cache in state-feed.json and only
  // missing or expired ones are looked up (batched, so one flaky response
  // cannot wipe out the whole feed).
  const handles = xAccounts.map((a) => a.handle);
  const userCache = state.xUsers || (state.xUsers = {});
  const cacheCutoff = Date.now() - X_USER_CACHE_TTL_HOURS * 60 * 60 * 1000;
  const userMap = {};
  const toLookup = [];

  for (const handle of handles) {
    const key = handle.toLowerCase();
    const cached = userCache[key];
    if (cached && cached.id && (cached.cachedAt || 0) > cacheCutoff) {
      userMap[key] = {
        id: cached.id,
        name: cached.name,
        description: cached.description || "",
      };
    } else {
      toLookup.push(handle);
    }
  }

  console.error(
    `  User ids: ${handles.length - toLookup.length} from cache, ${toLookup.length} to look up`,
  );

  for (let i = 0; i < toLookup.length; i += X_USER_LOOKUP_BATCH_SIZE) {
    const batch = toLookup.slice(i, i + X_USER_LOOKUP_BATCH_SIZE);
    try {
      const res = await fetchXWithRetry(
        `${X_API_BASE}/users/by?usernames=${batch.join(",")}&user.fields=name,description`,
        { headers: { Authorization: `Bearer ${bearerToken}` } },
      );

      if (!res.ok) {
        errors.push(
          `X API: User lookup failed for ${batch.join(",")}: HTTP ${res.status}`,
        );
        continue;
      }

      const data = await res.json();
      for (const user of data.data || []) {
        const key = user.username.toLowerCase();
        const entry = {
          id: user.id,
          name: user.name,
          description: user.description || "",
        };
        userMap[key] = entry;
        userCache[key] = { ...entry, cachedAt: Date.now() };
      }
      if (data.errors) {
        for (const err of data.errors) {
          errors.push(`X API: User not found: ${err.value || err.detail}`);
        }
      }
    } catch (err) {
      errors.push(`X API: User lookup error: ${err.message}`);
    }
  }

  // Fetch recent tweets per user (max 3, exclude retweets/replies)
  for (const account of xAccounts) {
    const userData = userMap[account.handle.toLowerCase()];
    if (!userData) continue;

    try {
      const res = await fetchXWithRetry(
        `${X_API_BASE}/users/${userData.id}/tweets?` +
          `max_results=5` + // fetch 5, then filter to 3 new ones
          `&tweet.fields=created_at,public_metrics,referenced_tweets,note_tweet` +
          `&exclude=retweets,replies` +
          `&start_time=${cutoff.toISOString()}`,
        { headers: { Authorization: `Bearer ${bearerToken}` } },
      );

      if (!res.ok) {
        if (res.status === 429) {
          errors.push(`X API: Rate limited, skipping remaining accounts`);
          break;
        }
        if (res.status === 404) {
          // A cached id that no longer resolves (deleted account) is dropped so
          // the next run resolves the handle again.
          delete userCache[account.handle.toLowerCase()];
          console.error(
            `  Invalidated cached user id for @${account.handle} (HTTP 404)`,
          );
        }
        errors.push(
          `X API: Failed to fetch tweets for @${account.handle}: HTTP ${res.status}`,
        );
        continue;
      }

      const data = await res.json();
      const allTweets = data.data || [];

      // Filter out already-seen tweets, cap at 3
      const newTweets = [];
      for (const t of allTweets) {
        if (state.seenTweets[t.id]) continue; // dedup
        if (newTweets.length >= MAX_TWEETS_PER_USER) break;

        newTweets.push({
          id: t.id,
          // note_tweet.text has the full untruncated text for long tweets (>280 chars)
          text: t.note_tweet?.text || t.text,
          createdAt: t.created_at,
          url: `https://x.com/${account.handle}/status/${t.id}`,
          likes: t.public_metrics?.like_count || 0,
          retweets: t.public_metrics?.retweet_count || 0,
          replies: t.public_metrics?.reply_count || 0,
          isQuote:
            t.referenced_tweets?.some((r) => r.type === "quoted") || false,
          quotedTweetId:
            t.referenced_tweets?.find((r) => r.type === "quoted")?.id || null,
        });

        // Mark as seen
        state.seenTweets[t.id] = Date.now();
      }

      if (newTweets.length === 0) continue;

      results.push({
        source: "x",
        name: account.name,
        handle: account.handle,
        bio: userData.description,
        tweets: newTweets,
      });

      await new Promise((r) => setTimeout(r, 200));
    } catch (err) {
      errors.push(`X API: Error fetching @${account.handle}: ${err.message}`);
    }
  }

  return results;
}

// -- Blog Fetching (HTML scraping) -------------------------------------------

// Decodes the HTML entities commonly found in scraped article bodies.
function decodeHtmlEntities(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "\u2019")
    .replace(/&lsquo;/g, "\u2018")
    .replace(/&ldquo;/g, "\u201c")
    .replace(/&rdquo;/g, "\u201d")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&ndash;/g, "\u2013")
    .replace(/&hellip;/g, "\u2026");
}

// Scrapes the Anthropic Engineering blog index page.
// The page is a Next.js app that embeds article data as JSON in <script> tags.
// We parse that JSON to extract article metadata (title, slug, date, summary).
// Falls back to regex-based HTML parsing if the JSON approach fails.
function parseAnthropicEngineeringIndex(html) {
  const articles = [];

  // Strategy 1: Look for article data in Next.js __NEXT_DATA__ script tag
  const nextDataMatch = html.match(
    /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i,
  );
  if (nextDataMatch) {
    try {
      const data = JSON.parse(nextDataMatch[1]);
      // Navigate the Next.js page props to find article entries
      const pageProps = data?.props?.pageProps;
      const posts =
        pageProps?.posts || pageProps?.articles || pageProps?.entries || [];
      for (const post of posts) {
        const slug = post.slug?.current || post.slug || "";
        articles.push({
          title: post.title || "Untitled",
          url: `https://www.anthropic.com/engineering/${slug}`,
          publishedAt:
            post.publishedOn || post.publishedAt || post.date || null,
          description: post.summary || post.description || "",
        });
      }
      if (articles.length > 0) return articles;
    } catch {
      // JSON parsing failed, fall through to regex approach
    }
  }

  // Strategy 2: Parse the server-rendered <article data-listing-row> cards.
  // As of late 2026 the /engineering index is rendered server-side with one
  // card per post; the card carries a machine-readable <time> date, the title
  // in `a[class*=metaTitleLink]`, and a link that may point at /research/...
  // (engineering posts are published under the research path). This replaces
  // the old `href="/engineering/<slug>"` regex, which no longer matches
  // because the index emits no /engineering/ hrefs at all.
  const cardRegex = /<article[^>]*data-listing-row[^>]*>([\s\S]*?)<\/article>/gi;
  const seenUrls = new Set();
  let cardMatch;
  while ((cardMatch = cardRegex.exec(html)) !== null) {
    const card = cardMatch[1];
    const titleLink = card.match(
      /<a[^>]*class="[^"]*metaTitleLink[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    const anyLink = card.match(/href="(\/(?:research|engineering)\/[a-z0-9-]+)"/i);
    const path = titleLink ? titleLink[1] : anyLink ? anyLink[1] : "";
    if (!path || seenUrls.has(path)) continue;
    seenUrls.add(path);
    const title = titleLink
      ? titleLink[2].replace(/<[^>]+>/g, "").trim()
      : "";
    const timeMatch = card.match(/<time[^>]*>([\s\S]*?)<\/time>/i);
    const dateRaw = timeMatch ? timeMatch[1].trim() : "";
    const publishedAt =
      dateRaw && !isNaN(new Date(dateRaw)) ? new Date(dateRaw).toISOString() : null;
    articles.push({
      title,
      url: `https://www.anthropic.com${path}`,
      publishedAt,
      description: "",
    });
  }
  if (articles.length > 0) return articles;

  // Strategy 3: last-resort regex over any research/engineering hrefs.
  const linkRegex = /href="(\/(?:research|engineering)\/[a-z0-9-]+)"/gi;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(html)) !== null) {
    const path = linkMatch[1];
    if (seenUrls.has(path)) continue;
    seenUrls.add(path);
    articles.push({
      title: "",
      url: `https://www.anthropic.com${path}`,
      publishedAt: null,
      description: "",
    });
  }
  return articles;
}

// Strips markup from a feed payload and decodes the common entities.
function htmlToText(raw) {
  return (raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Reads a tag's text from a feed block, unwrapping CDATA when present.
function pickFeedTag(block, tag) {
  const cdata = block.match(
    new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`, "i"),
  );
  const plain = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return (cdata ? cdata[1] : plain ? plain[1] : "").trim();
}

// Parses a standard RSS 2.0 feed into article candidates.
// Used for blog sources that expose a feed (type: "rss", feedUrl: "...").
// Returns newest-first: title, url, publishedAt, description, inline content.
function parseRssIndex(xml) {
  const articles = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const url = pickFeedTag(block, "link");
    if (!url) continue;
    const dateRaw = pickFeedTag(block, "pubDate") || pickFeedTag(block, "dc:date");
    const publishedAt = dateRaw && !isNaN(new Date(dateRaw)) ? new Date(dateRaw).toISOString() : null;
    const rawBody =
      pickFeedTag(block, "content:encoded") || pickFeedTag(block, "description") || "";
    const inlineContent = htmlToText(rawBody);
    articles.push({
      title: htmlToText(pickFeedTag(block, "title")),
      url,
      publishedAt,
      description: "",
      content: inlineContent.length > 200 ? inlineContent : "",
    });
  }
  return articles;
}

// Parses an Atom feed (<feed>/<entry>) into the same candidate shape as
// parseRssIndex. Needed for feeds such as developer.nvidia.com/blog/feed.
function parseAtomIndex(xml) {
  const articles = [];
  const entryRegex = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRegex.exec(xml)) !== null) {
    const block = m[1];
    // Atom links live in an attribute; prefer rel="alternate" (the article).
    const linkMatch =
      block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
      block.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i) ||
      block.match(/<link[^>]*href=["']([^"']+)["']/i);
    const url = linkMatch ? decodeXmlText(linkMatch[1]) : "";
    if (!url) continue;
    const dateRaw =
      pickFeedTag(block, "published") ||
      pickFeedTag(block, "updated") ||
      pickFeedTag(block, "dc:date");
    const publishedAt = dateRaw && !isNaN(new Date(dateRaw)) ? new Date(dateRaw).toISOString() : null;
    const inlineContent = htmlToText(
      pickFeedTag(block, "content") || pickFeedTag(block, "summary") || "",
    );
    articles.push({
      title: htmlToText(pickFeedTag(block, "title")),
      url,
      publishedAt,
      description: "",
      content: inlineContent.length > 200 ? inlineContent : "",
    });
  }
  return articles;
}

// Generic article body extractor for RSS-backed blogs whose item payload is
// too short to summarize. Prefers known content containers (Hugging Face
// `.blog-content`, generic `.prose`/`article`/`main`), then falls back to
// the largest run of meaningful <p> paragraphs.
function extractGenericArticleContent(html) {
  const clean = (s) =>
    s
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ");

  let title = "";
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  title = (ogTitle ? ogTitle[1] : h1 ? h1[1] : "").replace(/<[^>]+>/g, "").trim();

  // Pick the most content-rich candidate container.
  const containerPatterns = [
    /<div[^>]*class="[^"]*blog-content[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i,
    /<div[^>]*class="[^"]*prose[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i,
  ];
  let best = { text: "", score: 0 };
  for (const re of containerPatterns) {
    const m = html.match(re);
    if (!m) continue;
    const paragraphs = [...clean(m[1]).matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((p) => p[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 40);
    const text = paragraphs.join("\n\n");
    if (text.length > best.score) best = { text, score: text.length };
  }

  let content = best.text;
  if (!content) {
    content = clean(html)
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return { title, author: "", publishedAt: null, content: content.slice(0, 20000) };
}

// Scrapes the Claude Blog index page (claude.com/blog).
// This is a Webflow site. We extract article links, titles, and dates
// from the HTML structure.
function parseClaudeBlogIndex(html) {
  const articles = [];
  const seenSlugs = new Set();

  // The claude.com/blog index is a client-rendered app: the raw HTML exposes
  // only one stray `/blog/` href, so the old `href="/blog/<slug>"` scan finds
  // nothing. Real posts also live under /resources/articles/<slug> now.
  // Prefer JSON-LD / __NEXT_DATA__ if present, then fall back to href scan.
  const jsonLdRegex =
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonLdMatch;
  while ((jsonLdMatch = jsonLdRegex.exec(html)) !== null) {
    try {
      const ld = JSON.parse(jsonLdMatch[1]);
      const entries = Array.isArray(ld) ? ld : [ld];
      for (const e of entries) {
        if (!e || typeof e !== "object") continue;
        const url = e.url || e["@id"] || "";
        if (!/\/blog\/|\/resources\/articles\//.test(url)) continue;
        if (seenSlugs.has(url)) continue;
        seenSlugs.add(url);
        articles.push({
          title: e.headline || e.name || "",
          url,
          publishedAt: e.datePublished || null,
          description: e.description || "",
        });
      }
    } catch {
      // skip malformed JSON-LD
    }
  }
  if (articles.length > 0) return articles;

  // Match blog post links — /blog/<slug> and /resources/articles/<slug>
  const linkRegex = /href="(\/(?:blog|resources\/articles)\/[a-z0-9-]+)"/gi;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(html)) !== null) {
    const slug = linkMatch[1];
    if (seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    articles.push({
      title: "", // Will be filled when we fetch the article page
      url: `https://claude.com${slug}`,
      publishedAt: null,
      description: "",
    });
  }
  return articles;
}

// Extracts the main text content from an Anthropic Engineering article page.
// Tries the embedded JSON first (Next.js SSR data), then falls back to
// stripping HTML tags from the article body.
function extractAnthropicArticleContent(html) {
  let title = "";
  let author = "";
  let publishedAt = null;
  let content = "";

  // Try to get structured data from Next.js __NEXT_DATA__
  const nextDataMatch = html.match(
    /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i,
  );
  if (nextDataMatch) {
    try {
      const data = JSON.parse(nextDataMatch[1]);
      const pageProps = data?.props?.pageProps;
      const post =
        pageProps?.post || pageProps?.article || pageProps?.entry || pageProps;
      title = post?.title || "";
      author = post?.author?.name || post?.authors?.[0]?.name || "";
      publishedAt =
        post?.publishedOn || post?.publishedAt || post?.date || null;

      // Extract text from the body blocks (Sanity CMS portable text format)
      const body = post?.body || post?.content || [];
      if (Array.isArray(body)) {
        const textParts = [];
        for (const block of body) {
          if (block._type === "block" && block.children) {
            const text = block.children.map((c) => c.text || "").join("");
            if (text.trim()) textParts.push(text.trim());
          }
        }
        content = textParts.join("\n\n");
      }
      if (content) return { title, author, publishedAt, content };
    } catch {
      // Fall through to HTML stripping
    }
  }

  // Fallback: extract title from <h1> and body from <article> or main content
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) title = h1Match[1].replace(/<[^>]+>/g, "").trim();

  // Preferred: Anthropic article pages render body paragraphs with the
  // `PA4F1q_reading-column` class inside `div.PA4F1q_body`. Collect them
  // directly — this is far cleaner than stripping the whole <article>.
  const readingParas = [
    ...html.matchAll(
      /<p[^>]*class="[^"]*PA4F1q_reading-column[^"]*"[^>]*>([\s\S]*?)<\/p>/gi,
    ),
  ]
    .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " ")))
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter((t) => t.length > 20);
  if (readingParas.length > 0) {
    return { title, author, publishedAt, content: readingParas.join("\n\n") };
  }

  // Try to find the article body and strip HTML tags
  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const bodyHtml = articleMatch ? articleMatch[1] : html;

  // Strip script/style tags first, then all remaining HTML tags
  content = bodyHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { title, author, publishedAt, content };
}

// Extracts the main text content from a Claude Blog article page.
// Uses JSON-LD schema data if present, then falls back to the rich text body.
function extractClaudeBlogArticleContent(html) {
  let title = "";
  let author = "";
  let publishedAt = null;
  let content = "";

  // Try JSON-LD structured data first (most reliable for metadata)
  const jsonLdRegex =
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let jsonLdMatch;
  while ((jsonLdMatch = jsonLdRegex.exec(html)) !== null) {
    try {
      const ld = JSON.parse(jsonLdMatch[1]);
      if (ld["@type"] === "BlogPosting" || ld["@type"] === "Article") {
        title = ld.headline || ld.name || "";
        author = ld.author?.name || "";
        publishedAt = ld.datePublished || null;
        break;
      }
    } catch {
      // Not valid JSON-LD, skip
    }
  }

  // Extract body text from the rich text container. The non-greedy
  // `</div>` match truncates on nested divs, so instead locate the container
  // open tag and collect every <p> up to </article> (or end of page).
  const richOpen = html.match(
    /<div[^>]*class="[^"]*(?:u-rich-text-blog|w-richtext)[^"]*"[^>]*>/i,
  );
  if (richOpen) {
    const start = richOpen.index + richOpen[0].length;
    const artEnd = html.indexOf("</article>", start);
    const region = html.slice(start, artEnd > 0 ? artEnd : start + 120000);
    const paras = [...region.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " ")))
      .map((t) => t.replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 20);
    if (paras.length > 0) content = paras.join("\n\n");
  }

  if (!content && richOpen) {
    // Fallback: strip the whole region to text.
    const start = richOpen.index;
    const artEnd = html.indexOf("</article>", start);
    content = decodeHtmlEntities(
      html.slice(start, artEnd > 0 ? artEnd : undefined).replace(/<[^>]+>/g, " "),
    )
      .replace(/\s+/g, " ")
      .trim();
  }

  // If rich text extraction failed, try a broader approach
  if (!content) {
    // Get title from <h1> if not already found
    if (!title) {
      const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      if (h1Match) title = h1Match[1].replace(/<[^>]+>/g, "").trim();
    }

    // Strip the whole page down to text as a last resort
    content = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<nav[\s\S]*?<\/nav>/gi, "")
      .replace(/<footer[\s\S]*?<\/footer>/gi, "")
      .replace(/<header[\s\S]*?<\/header>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  return { title, author, publishedAt, content };
}

// Main blog fetching orchestrator.
// For each blog source in the config, discovers new articles, deduplicates
// against previously seen URLs, fetches full article content, and returns
// the results for feed-blogs.json.
async function fetchBlogContent(blogs, state, errors) {
  const results = [];

  for (const blog of blogs) {
    console.error(`  Processing blog: ${blog.name}...`);
    // Per-source lookback override. Slow-publishing sources (research labs,
    // corporate blogs) would otherwise never surface anything inside the
    // default 72h window. Keep overrides <= 168h: state-feed.json prunes seen
    // articles after 7 days, so a longer window could re-report the same post.
    const lookbackHours = blog.lookbackHours || BLOG_LOOKBACK_HOURS;
    const cutoff = new Date(Date.now() - lookbackHours * 60 * 60 * 1000);
    let candidates = [];

    try {
      // Step 1: Discover articles. Two source types are supported:
      //   type: "rss"   -> pull a standard RSS feed (feedUrl, falls back to indexUrl)
      //   type: "scrape"-> scrape a JS-rendered index page with a per-site parser
      if (blog.type === "rss") {
        const feedUrl = blog.feedUrl || blog.indexUrl;
        const feedRes = await fetch(feedUrl, {
          headers: { "User-Agent": RSS_USER_AGENT },
        });
        if (!feedRes.ok) {
          errors.push(
            `Blog: Failed to fetch feed for ${blog.name}: HTTP ${feedRes.status}`,
          );
          continue;
        }
        const feedXml = await feedRes.text();
        // Some feeds (e.g. developer.nvidia.com/blog/feed) are Atom, not RSS 2.0.
        const isAtom = /<feed[\s>]/i.test(feedXml) && !/<item[\s>]/i.test(feedXml);
        candidates = isAtom ? parseAtomIndex(feedXml) : parseRssIndex(feedXml);
      } else {
        const indexRes = await fetch(blog.indexUrl, {
          headers: { "User-Agent": "FollowBuilders/1.0 (feed aggregator)" },
        });
        if (!indexRes.ok) {
          errors.push(
            `Blog: Failed to fetch index for ${blog.name}: HTTP ${indexRes.status}`,
          );
          continue;
        }
        const indexHtml = await indexRes.text();

        // Use the right parser based on which blog this is
        if (blog.indexUrl.includes("anthropic.com")) {
          candidates = parseAnthropicEngineeringIndex(indexHtml);
        } else if (blog.indexUrl.includes("claude.com")) {
          candidates = parseClaudeBlogIndex(indexHtml);
        }
      }

      // Step 2: Filter to unseen articles, cap at MAX_ARTICLES_PER_BLOG.
      // Blog index pages list articles newest-first. We only consider the
      // first few entries (MAX_INDEX_SCAN) to avoid crawling the entire
      // backlog on first run. Articles with a known date must fall within
      // the lookback window; articles without dates are accepted if they
      // appear near the top of the listing (likely recent).
      // Sources with a keywordFilter (general-purpose feeds such as NVIDIA's
      // or Microsoft Research's) need a wider scan window, otherwise the
      // newest few entries may all be off-topic.
      const keywordFilter = resolveKeywordFilter(blog.keywordFilter);
      const MAX_INDEX_SCAN = keywordFilter ? 30 : MAX_ARTICLES_PER_BLOG;
      const newArticles = [];
      for (const article of candidates.slice(0, MAX_INDEX_SCAN)) {
        if (state.seenArticles[article.url]) continue; // already seen
        // If we have a date, check it's within the lookback window
        if (article.publishedAt && new Date(article.publishedAt) < cutoff)
          continue;
        if (
          !matchesKeywordFilter(
            `${article.title} ${article.description || ""} ${article.content || ""}`,
            keywordFilter,
          )
        )
          continue;
        newArticles.push(article);
        if (newArticles.length >= MAX_ARTICLES_PER_BLOG) break;
      }

      if (newArticles.length === 0) {
        console.error(`    No new articles found`);
        continue;
      }

      console.error(
        `    Found ${newArticles.length} new article(s), fetching content...`,
      );

      // Step 3: Resolve full article content for each new article.
      // RSS sources usually ship the body inline (content:encoded) — use it
      // and skip the extra request. Otherwise fetch the page and extract.
      for (const article of newArticles) {
        try {
          let extracted;
          if (article.content && article.content.length > 200) {
            extracted = {
              title: article.title,
              author: "",
              publishedAt: article.publishedAt,
              content: article.content.slice(0, 20000),
            };
          } else {
            // Fetch the full article page
            const articleRes = await fetch(article.url, {
              headers: { "User-Agent": RSS_USER_AGENT },
            });
            if (!articleRes.ok) {
              errors.push(
                `Blog: Failed to fetch article ${article.url}: HTTP ${articleRes.status}`,
              );
              continue;
            }
            const articleHtml = await articleRes.text();

            // Use the right content extractor based on the blog.
            // Note: Anthropic engineering posts are served under /research/,
            // and Claude blog posts under /resources/articles/, so match the
            // host rather than a specific path segment.
            if (article.url.includes("anthropic.com/")) {
              extracted = extractAnthropicArticleContent(articleHtml);
            } else if (article.url.includes("claude.com/")) {
              extracted = extractClaudeBlogArticleContent(articleHtml);
            } else {
              extracted = extractGenericArticleContent(articleHtml);
              if (extracted && !extracted.title) extracted.title = article.title;
              if (extracted && !extracted.publishedAt) extracted.publishedAt = article.publishedAt;
            }
          }

          if (!extracted || !extracted.content) {
            errors.push(`Blog: No content extracted from ${article.url}`);
            continue;
          }

          // Merge extracted data with what we already have from the index
          results.push({
            source: "blog",
            name: blog.name,
            title: extracted.title || article.title || "Untitled",
            url: article.url,
            publishedAt: extracted.publishedAt || article.publishedAt || null,
            author: extracted.author || "",
            description: article.description || "",
            content: extracted.content,
          });

          // Mark as seen
          state.seenArticles[article.url] = Date.now();

          // Small delay between article fetches to be polite
          await new Promise((r) => setTimeout(r, 500));
        } catch (err) {
          errors.push(
            `Blog: Error fetching article ${article.url}: ${err.message}`,
          );
        }
      }
    } catch (err) {
      errors.push(`Blog: Error processing ${blog.name}: ${err.message}`);
    }
  }

  // Keep the newest MAX_TOTAL_BLOG_POSTS so the digest stays readable.
  // Dropped posts get their "seen" mark cleared so a later run can pick them up.
  if (results.length > MAX_TOTAL_BLOG_POSTS) {
    const before = results.length;
    results.sort(
      (a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0),
    );
    const dropped = results.splice(MAX_TOTAL_BLOG_POSTS);
    for (const post of dropped) delete state.seenArticles[post.url];
    console.error(
      `  Trimmed blog posts from ${before} to ${MAX_TOTAL_BLOG_POSTS} (newest first)`,
    );
  }

  return results;
}

// -- Shared helpers for the JSON APIs ---------------------------------------

async function fetchWithTimeout(url, options = {}, timeoutMs = API_TIMEOUT_MS) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

// Decodes the XML entities that show up in feed titles, links and arXiv text:
// the named ones plus numeric (&#8217;) and hexadecimal (&#x2014;) references.
// &amp; is decoded last so already-decoded text is not decoded twice.
function decodeXmlText(s) {
  return (s || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&hellip;/g, "…")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// Turns a numeric character reference into a character, or drops it when the
// code point is out of range (some feeds contain bogus references).
function safeCodePoint(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

// Optional per-source keyword gate (array of regex strings, case-insensitive,
// matched against the text passed in). An empty/absent list accepts everything.
function matchesKeywordFilter(text, keywordFilter) {
  if (!Array.isArray(keywordFilter) || keywordFilter.length === 0) return true;
  for (const kw of keywordFilter) {
    try {
      if (new RegExp(kw, "i").test(text)) return true;
    } catch {
      // Ignore an invalid pattern instead of dropping the whole source.
    }
  }
  return false;
}

// Config shorthand: "ai" expands to DEFAULT_AI_KEYWORDS, anything else is
// passed through (array = custom filter, absent = no filter).
function resolveKeywordFilter(filter) {
  return filter === "ai" ? DEFAULT_AI_KEYWORDS : filter;
}

// Interleaves per-source candidate lists so no single source dominates, then
// caps the total. Candidates keep their per-source ranking.
function roundRobin(lists, maxTotal) {
  const out = [];
  for (let i = 0; out.length < maxTotal; i++) {
    let added = false;
    for (const list of lists) {
      if (i >= list.length) continue;
      out.push(list[i]);
      added = true;
      if (out.length >= maxTotal) break;
    }
    if (!added) break;
  }
  return out;
}

// -- Papers (arXiv API + Hugging Face Daily Papers) -------------------------

// Parses the Atom feed returned by the arXiv API into paper metadata.
function parseArxivAtom(xml) {
  const entries = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRegex.exec(xml)) !== null) {
    const block = m[1];
    const id = ((block.match(/<id>([\s\S]*?)<\/id>/) || [])[1] || "").trim();
    if (!id) continue;
    // Drop the version suffix so v1/v2 of one paper dedupe to a single URL.
    const baseId = id.replace(/v\d+$/, "");
    const url = baseId.replace(/^http:\/\//, "https://");
    const publishedAt =
      ((block.match(/<published>([^<]+)<\/published>/) || [])[1] || "").trim() ||
      null;
    const updatedAt =
      ((block.match(/<updated>([^<]+)<\/updated>/) || [])[1] || "").trim() || null;
    const authors = [...block.matchAll(/<name>([^<]*)<\/name>/g)]
      .map((a) => decodeXmlText(a[1]))
      .filter(Boolean);
    const primaryCategory =
      (block.match(/<arxiv:primary_category[^>]*term="([^"]+)"/) || [])[1] || "";
    const categories = [
      ...block.matchAll(/<category[^>]*term="([^"]+)"/g),
    ].map((c) => c[1]);
    entries.push({
      id: baseId.split("/abs/").pop(),
      url,
      title: decodeXmlText((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
      summary: decodeXmlText(
        (block.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1],
      ),
      publishedAt,
      updatedAt,
      authors,
      primaryCategory,
      categories,
    });
  }
  return entries;
}

async function fetchArxivPapers(source, state) {
  const maxItems = source.maxItems || MAX_PAPERS_PER_SOURCE;
  // Over-fetch a little so the lookback/keyword filters still leave enough.
  const fetchCount = Math.min(30, Math.max(10, maxItems * 3));
  const params = new URLSearchParams({
    search_query: `cat:${source.category}`,
    sortBy: "submittedDate",
    sortOrder: "descending",
    max_results: String(fetchCount),
  });
  const res = await fetchWithTimeout(`${ARXIV_API_BASE}?${params}`, {
    headers: { "User-Agent": API_USER_AGENT, Accept: "application/atom+xml" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const cutoff = new Date(
    Date.now() - (source.lookbackHours || PAPERS_LOOKBACK_HOURS) * 3600 * 1000,
  );
  const items = [];
  for (const entry of parseArxivAtom(await res.text())) {
    if (!entry.title || !entry.url) continue;
    if (state.seenArticles[entry.url]) continue;
    if (entry.publishedAt && new Date(entry.publishedAt) < cutoff) continue;
    if (!matchesKeywordFilter(
      `${entry.title} ${entry.summary}`,
      resolveKeywordFilter(source.keywordFilter),
    ))
      continue;
    items.push({
      source: "paper",
      name: source.name,
      title: entry.title,
      url: entry.url,
      publishedAt: entry.publishedAt,
      authors: entry.authors.slice(0, 8),
      paperId: entry.id,
      category: entry.primaryCategory || source.category || "",
      content: entry.summary,
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

async function fetchHfDailyPapers(source, state) {
  const maxItems = source.maxItems || MAX_PAPERS_PER_SOURCE;
  const apiUrl = source.apiUrl || HF_DAILY_PAPERS_URL;
  const res = await fetchWithTimeout(`${apiUrl}?limit=${source.fetchLimit || 30}`, {
    headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];

  const cutoff = new Date(
    Date.now() - (source.lookbackHours || PAPERS_LOOKBACK_HOURS) * 3600 * 1000,
  );
  const items = [];
  for (const entry of list) {
    const paper = entry?.paper;
    if (!paper?.id || !paper?.title) continue;
    const url = `https://huggingface.co/papers/${paper.id}`;
    if (state.seenArticles[url]) continue;
    const publishedAt =
      paper.submittedOnDailyAt || entry.publishedAt || paper.publishedAt || null;
    if (publishedAt && new Date(publishedAt) < cutoff) continue;
    if (!matchesKeywordFilter(
      `${paper.title} ${paper.summary || ""}`,
      resolveKeywordFilter(source.keywordFilter),
    ))
      continue;
    items.push({
      source: "paper",
      name: source.name,
      title: decodeXmlText(paper.title),
      url,
      publishedAt,
      authors: (paper.authors || [])
        .map((a) => a?.name)
        .filter(Boolean)
        .slice(0, 8),
      paperId: paper.id,
      category: "",
      upvotes: typeof paper.upvotes === "number" ? paper.upvotes : 0,
      githubRepo: paper.githubRepo || "",
      content: decodeXmlText(paper.summary || ""),
    });
  }
  // The API returns the day's papers unsorted; community upvotes are the only
  // quality signal available, so rank by them.
  items.sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));
  return items.slice(0, maxItems);
}

async function fetchPapers(paperSources, state, errors) {
  const perSource = [];
  let arxivRequests = 0;
  for (const source of paperSources) {
    console.error(`  Processing paper source: ${source.name}...`);
    try {
      let items;
      if (source.type === "arxiv") {
        // arXiv ToU: at most one request every three seconds, one connection.
        if (arxivRequests > 0) await sleep(ARXIV_REQUEST_DELAY_MS);
        arxivRequests++;
        items = await fetchArxivPapers(source, state);
      } else if (source.type === "hf-daily-papers") {
        items = await fetchHfDailyPapers(source, state);
      } else {
        errors.push(`Papers: Unknown source type "${source.type}" for ${source.name}`);
        continue;
      }
      console.error(`    ${items.length} new paper(s)`);
      perSource.push(items);
    } catch (err) {
      errors.push(`Papers: Error processing ${source.name}: ${err.message}`);
    }
  }

  // The same paper can appear in both arXiv and HF Daily Papers; keep the
  // first occurrence only.
  const selected = [];
  const seenPaperIds = new Set();
  for (const item of roundRobin(perSource, MAX_TOTAL_PAPERS)) {
    const key = item.paperId || item.url;
    if (key && seenPaperIds.has(key)) continue;
    if (key) seenPaperIds.add(key);
    selected.push(item);
  }
  for (const item of selected) state.seenArticles[item.url] = Date.now();
  return selected;
}

// -- Community (Hacker News + GitHub Releases) ------------------------------

async function fetchHackerNews(source, state) {
  const maxItems = source.maxItems || MAX_COMMUNITY_PER_SOURCE;
  const cutoffUnix = Math.floor(
    (Date.now() - (source.lookbackHours || COMMUNITY_LOOKBACK_HOURS) * 3600 * 1000) /
      1000,
  );
  const apiUrl = source.apiUrl || HN_ALGOLIA_BASE;
  const params = new URLSearchParams({
    query: source.query || "AI",
    tags: "story",
    numericFilters: `points>${source.minPoints ?? 100},created_at_i>${cutoffUnix}`,
    hitsPerPage: String(source.fetchLimit || 30),
  });
  const res = await fetchWithTimeout(`${apiUrl}?${params}`, {
    headers: { "User-Agent": API_USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const hits = Array.isArray(data?.hits) ? data.hits : [];

  const items = [];
  // Absent (or the "ai" shorthand) falls back to the default AI keyword list;
  // an explicit array overrides it (an empty array disables the filter).
  const titleFilter = Array.isArray(source.titleKeywordFilter)
    ? source.titleKeywordFilter
    : DEFAULT_AI_KEYWORDS;
  for (const hit of hits) {
    const title = (hit.title || "").trim();
    const url = (hit.url || "").trim();
    // Ask/Tell HN posts have no external URL — nothing to link to but the
    // thread itself, so skip them.
    if (!title || !/^https?:\/\//i.test(url)) continue;
    if (state.seenArticles[url]) continue;
    if (!matchesKeywordFilter(title, titleFilter)) continue;
    items.push({
      source: "community",
      type: "hackernews",
      name: source.name,
      title,
      url,
      hnUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
      publishedAt: hit.created_at || null,
      author: hit.author || "",
      points: hit.points || 0,
      numComments: hit.num_comments || 0,
      // Intentionally empty: we do not scrape the linked third-party pages
      // (paywalls, 403s, and no robots.txt check per domain). The digest
      // lists these as "what's trending" links, not summaries.
      content: "",
    });
  }
  items.sort((a, b) => (b.points || 0) - (a.points || 0));
  return items.slice(0, maxItems);
}

// Release notes are markdown; keep them readable and bounded.
function cleanReleaseNotes(md) {
  const text = (md || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length <= MAX_CONTENT_CHARS) return text;
  return `${text.slice(0, MAX_CONTENT_CHARS)}\n\n[... release notes truncated ...]`;
}

// Uses the GitHub REST API rather than releases.atom: github.com/robots.txt
// disallows /*.atom$ for generic crawlers, while the documented API is the
// sanctioned programmatic route.
async function fetchGithubReleases(source, state, errors) {
  const perRepo = source.maxItemsPerRepo || 1;
  const cutoff = new Date(
    Date.now() - (source.lookbackHours || COMMUNITY_LOOKBACK_HOURS) * 3600 * 1000,
  );
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": API_USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const items = [];
  for (const entry of source.repos || []) {
    // A repo entry is either "owner/name" or { repo, includePrerelease } so a
    // single repo can opt into prereleases (llama.cpp tags every build as one).
    const repo = typeof entry === "string" ? entry : entry.repo;
    const includePrerelease =
      typeof entry === "string"
        ? !!source.includePrerelease
        : (entry.includePrerelease ?? !!source.includePrerelease);
    if (!repo) continue;

    const res = await fetchWithTimeout(
      `${GITHUB_API_BASE}/repos/${repo}/releases?per_page=${source.perPage || 5}`,
      { headers },
    );
    if (!res.ok) {
      errors.push(
        `Community: Failed to fetch releases for ${repo}: HTTP ${res.status}`,
      );
      continue;
    }
    const releases = await res.json();
    if (!Array.isArray(releases)) continue;

    let taken = 0;
    for (const rel of releases) {
      if (taken >= perRepo) break;
      if (rel.draft) continue;
      if (rel.prerelease && !includePrerelease) continue;
      const url = rel.html_url;
      if (!url || state.seenArticles[url]) continue;
      if (rel.published_at && new Date(rel.published_at) < cutoff) continue;
      items.push({
        source: "community",
        type: "github-release",
        name: source.name,
        repo,
        title: (rel.name || rel.tag_name || "Untitled release").trim(),
        url,
        publishedAt: rel.published_at || rel.created_at || null,
        author: rel.author?.login || "",
        tag: rel.tag_name || "",
        content: cleanReleaseNotes(rel.body || ""),
      });
      taken++;
    }
    await sleep(500); // stay well inside the unauthenticated rate limit
  }

  items.sort(
    (a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0),
  );
  return items.slice(0, source.maxItems || MAX_COMMUNITY_PER_SOURCE);
}

async function fetchCommunity(communitySources, state, errors) {
  const perSource = [];
  for (const source of communitySources) {
    console.error(`  Processing community source: ${source.name}...`);
    try {
      let items;
      if (source.type === "hackernews") {
        items = await fetchHackerNews(source, state);
      } else if (source.type === "github-releases") {
        items = await fetchGithubReleases(source, state, errors);
      } else {
        errors.push(
          `Community: Unknown source type "${source.type}" for ${source.name}`,
        );
        continue;
      }
      console.error(`    ${items.length} new item(s)`);
      perSource.push(items);
    } catch (err) {
      errors.push(`Community: Error processing ${source.name}: ${err.message}`);
    }
  }

  const selected = roundRobin(perSource, MAX_TOTAL_COMMUNITY);
  for (const item of selected) state.seenArticles[item.url] = Date.now();
  return selected;
}

// -- Main --------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const tweetsOnly = args.includes("--tweets-only");
  const podcastsOnly = args.includes("--podcasts-only");
  const blogsOnly = args.includes("--blogs-only");
  const papersOnly = args.includes("--papers-only");
  const communityOnly = args.includes("--community-only");
  const extraOnly = args.includes("--extra-only");

  // If a specific --*-only flag is set, only that feed type runs.
  // If no flag is set, every feed type runs.
  const anyOnly =
    tweetsOnly ||
    podcastsOnly ||
    blogsOnly ||
    papersOnly ||
    communityOnly ||
    extraOnly;
  const runTweets = tweetsOnly || !anyOnly;
  const runPodcasts = podcastsOnly || !anyOnly;
  const runBlogs = blogsOnly || !anyOnly;
  const runPapers = papersOnly || extraOnly || !anyOnly;
  const runCommunity = communityOnly || extraOnly || !anyOnly;

  const xBearerToken = process.env.X_BEARER_TOKEN;
  // Optional: without it the podcast stage uses the transcripts and show notes
  // published in each RSS feed, so a missing key is no longer fatal.
  const pod2txtKey = process.env.POD2TXT_API_KEY;

  if (runPodcasts && !pod2txtKey) {
    console.error(
      "POD2TXT_API_KEY not set — using RSS transcripts / show notes for podcasts",
    );
  }
  if (runTweets && !xBearerToken) {
    console.error("X_BEARER_TOKEN not set");
    process.exit(1);
  }

  const sources = await loadSources();
  const state = await loadState();
  const errors = [];

  // Fetch tweets
  if (runTweets) {
    console.error("Fetching X/Twitter content...");
    const xContent = await fetchXContent(
      sources.x_accounts,
      xBearerToken,
      state,
      errors,
    );
    console.error(`  Found ${xContent.length} builders with new tweets`);

    const totalTweets = xContent.reduce((sum, a) => sum + a.tweets.length, 0);
    const xErrors = errors.filter((e) => e.startsWith("X API"));

    if (xErrors.length > 0) {
      console.error("  X API errors:");
      for (const error of xErrors) {
        console.error(`    - ${error}`);
      }
    }

    if (xContent.length === 0 && xErrors.length > 0) {
      // Persist state first: no new tweets were collected on this path, but a
      // stale cached user id may have been invalidated and must not be retried
      // forever.
      await saveState(state);
      throw new Error(
        `X feed failed: 0 builders returned and ${xErrors.length} X API error(s) occurred`,
      );
    }

    const xFeed = {
      generatedAt: new Date().toISOString(),
      lookbackHours: TWEET_LOOKBACK_HOURS,
      x: xContent,
      stats: { xBuilders: xContent.length, totalTweets },
      errors: xErrors.length > 0 ? xErrors : undefined,
    };
    await writeFile(
      join(SCRIPT_DIR, "..", "feed-x.json"),
      JSON.stringify(xFeed, null, 2),
    );
    console.error(
      `  feed-x.json: ${xContent.length} builders, ${totalTweets} tweets`,
    );
  }

  // Fetch podcasts
  if (runPodcasts) {
    console.error("Fetching podcast content (RSS transcripts / pod2txt)...");
    const podcasts = await fetchPodcastContent(
      sources.podcasts,
      pod2txtKey,
      state,
      errors,
    );
    console.error(`  Found ${podcasts.length} new episodes`);

    const podcastFeed = {
      generatedAt: new Date().toISOString(),
      lookbackHours: PODCAST_LOOKBACK_HOURS,
      podcasts,
      stats: { podcastEpisodes: podcasts.length },
      errors:
        errors.filter((e) => e.startsWith("Podcast")).length > 0
          ? errors.filter((e) => e.startsWith("Podcast"))
          : undefined,
    };
    await writeFile(
      join(SCRIPT_DIR, "..", "feed-podcasts.json"),
      JSON.stringify(podcastFeed, null, 2),
    );
    console.error(`  feed-podcasts.json: ${podcasts.length} episodes`);
  }

  // Fetch blog posts
  if (runBlogs && sources.blogs && sources.blogs.length > 0) {
    console.error("Fetching blog content...");
    const blogContent = await fetchBlogContent(sources.blogs, state, errors);
    console.error(`  Found ${blogContent.length} new blog post(s)`);

    const blogFeed = {
      generatedAt: new Date().toISOString(),
      lookbackHours: BLOG_LOOKBACK_HOURS,
      blogs: blogContent,
      stats: { blogPosts: blogContent.length },
      errors:
        errors.filter((e) => e.startsWith("Blog")).length > 0
          ? errors.filter((e) => e.startsWith("Blog"))
          : undefined,
    };
    await writeFile(
      join(SCRIPT_DIR, "..", "feed-blogs.json"),
      JSON.stringify(blogFeed, null, 2),
    );
    console.error(`  feed-blogs.json: ${blogContent.length} posts`);
  }

  // Fetch papers + community items into feed-extra.json
  if (runPapers || runCommunity) {
    let papers = [];
    let community = [];

    if (runPapers && sources.papers && sources.papers.length > 0) {
      console.error("Fetching paper content (arXiv API + HF Daily Papers)...");
      papers = await fetchPapers(sources.papers, state, errors);
      console.error(`  Found ${papers.length} new paper(s)`);
    }

    if (runCommunity && sources.community && sources.community.length > 0) {
      console.error("Fetching community content (Hacker News + GitHub Releases)...");
      community = await fetchCommunity(sources.community, state, errors);
      console.error(`  Found ${community.length} new community item(s)`);
    }

    const extraErrors = errors.filter(
      (e) => e.startsWith("Papers") || e.startsWith("Community"),
    );
    const extraFeed = {
      generatedAt: new Date().toISOString(),
      lookbackHours: {
        papers: PAPERS_LOOKBACK_HOURS,
        community: COMMUNITY_LOOKBACK_HOURS,
      },
      papers,
      community,
      stats: { papers: papers.length, communityItems: community.length },
      errors: extraErrors.length > 0 ? extraErrors : undefined,
    };
    await writeFile(
      join(SCRIPT_DIR, "..", "feed-extra.json"),
      JSON.stringify(extraFeed, null, 2),
    );
    console.error(
      `  feed-extra.json: ${papers.length} papers, ${community.length} community items`,
    );
  }

  // Save dedup state
  await saveState(state);

  if (errors.length > 0) {
    console.error(`  ${errors.length} non-fatal errors`);
  }
}

main().catch((err) => {
  console.error("Feed generation failed:", err.message);
  process.exit(1);
});
