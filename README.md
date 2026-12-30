**English** | [中文](README.zh-CN.md)

# Follow Builders, Not Influencers

An AI-powered digest that tracks the top builders in AI — researchers, founders, PMs,
and engineers who are actually building things — and delivers curated summaries of
what they're saying.

**Philosophy:** Follow people who build products and have original opinions, not
influencers who regurgitate information.

> **Fork:** this is [Gabbie01/follow-builders](https://github.com/Gabbie01/follow-builders),
> a fork of [zarazhangrui/follow-builders](https://github.com/zarazhangrui/follow-builders)
> that adds paper + community feeds, six more blogs and per-source lookback windows.

## What You Get

A daily or weekly digest delivered to your preferred messaging app (Telegram, Discord,
WhatsApp, etc.) with:

- Summaries of new podcast episodes from top AI podcasts
- Key posts and insights from 28 curated AI builders on X/Twitter
- Full articles from official AI lab and research blogs (Anthropic, Claude, Google DeepMind, Hugging Face, OpenAI, Meta AI, Google AI, Microsoft Research, NVIDIA, BAIR, MIT News)
- Summaries of new papers (arXiv cs.AI / cs.CL / cs.LG + Hugging Face Daily Papers)
- Community signals (AI stories trending on Hacker News, GitHub releases from major AI infrastructure projects)
- Links to all original content
- Available in English, Chinese, or bilingual

## Quick Start

1. Install the skill in your agent (OpenClaw or Claude Code)
2. Say "set up follow builders" or invoke `/follow-builders`
3. The agent walks you through setup conversationally — no config files to edit

The agent will ask you:
- How often you want your digest (daily or weekly) and what time
- What language you prefer
- How you want it delivered (Telegram, email, or in-chat)

No API keys needed — all content is fetched centrally.
Your first digest arrives immediately after setup.

## Changing Settings

Your delivery preferences are configurable through conversation. Just tell your agent:

- "Switch to weekly digests on Monday mornings"
- "Change language to Chinese"
- "Make the summaries shorter"
- "Show me my current settings"

The source list (builders and podcasts) is curated centrally and updates
automatically — you always get the latest sources without doing anything.

## Customizing the Summaries

The skill uses plain-English prompt files to control how content is summarized.
You can customize them two ways:

**Through conversation (recommended):**
Tell your agent what you want — "Make summaries more concise," "Focus on actionable
insights," "Use a more casual tone." The agent updates the prompts for you.

**Direct editing (power users):**
Edit the files in the `prompts/` folder:
- `summarize-podcast.md` — how podcast episodes are summarized
- `summarize-tweets.md` — how X/Twitter posts are summarized
- `summarize-blogs.md` — how blog posts are summarized
- `summarize-papers.md` — how paper abstracts are summarized
- `summarize-community.md` — how Hacker News stories and GitHub releases are summarized
- `digest-intro.md` — the overall digest format and tone
- `translate.md` — how English content is translated to Chinese

These are plain English instructions, not code. Changes take effect on the next digest.

## Default Sources

### Podcasts (6)
- [Latent Space](https://www.youtube.com/@LatentSpacePod)
- [Training Data](https://www.youtube.com/playlist?list=PLOhHNjZItNnMm5tdW61JpnyxeYH5NDDx8)
- [No Priors](https://www.youtube.com/@NoPriorsPodcast)
- [Unsupervised Learning](https://www.youtube.com/@RedpointAI)
- [The MAD Podcast with Matt Turck](https://www.youtube.com/@DataDrivenNYC)
- [AI & I by Every](https://www.youtube.com/playlist?list=PLuMcoKK9mKgHtW_o9h5sGO2vXrffKHwJL)

> No API key is needed for podcasts. Each episode's content is taken from the
> transcript its RSS feed already publishes (`<podcast:transcript>`, Podcasting
> 2.0) — Latent Space and AI & I by Every provide one — and otherwise from the
> episode's show notes, with `transcriptSource` recording which one was used.
> `POD2TXT_API_KEY` is optional: when set, pod2txt is tried first for higher
> quality transcripts.

### AI Builders on X (28)
[Andrej Karpathy](https://x.com/karpathy), [Swyx](https://x.com/swyx), [Josh Woodward](https://x.com/joshwoodward), [Boris Cherny](https://x.com/bcherny), [Thibault Sottiaux](https://x.com/thsottiaux), [Peter Yang](https://x.com/petergyang), [Nan Yu](https://x.com/thenanyu), [Madhu Guru](https://x.com/realmadhuguru), [Amanda Askell](https://x.com/AmandaAskell), [Cat Wu](https://x.com/_catwu), [Thariq](https://x.com/trq212), [Google Labs](https://x.com/GoogleLabs), [Amjad Masad](https://x.com/amasad), [Guillermo Rauch](https://x.com/rauchg), [Alex Albert](https://x.com/alexalbert__), [Aaron Levie](https://x.com/levie), [Ryo Lu](https://x.com/ryolu_), [Garry Tan](https://x.com/garrytan), [Matt Turck](https://x.com/mattturck), [Zara Zhang](https://x.com/zarazhangrui), [Nikunj Kothari](https://x.com/nikunj), [Peter Steinberger](https://x.com/steipete), [Dan Shipper](https://x.com/danshipper), [Aditya Agarwal](https://x.com/adityaag), [Sam Altman](https://x.com/sama), [Claude](https://x.com/claudeai), [Andrew Ng](https://x.com/AndrewYNg), [Yann LeCun](https://x.com/ylecun)

### Official Blogs (12)
- [Anthropic Engineering](https://www.anthropic.com/engineering) — technical deep-dives from the Anthropic team
- [Claude Blog](https://claude.com/blog) — product announcements and updates from Claude
- [Google DeepMind](https://deepmind.google/blog/) — research and product blog from DeepMind
- [Hugging Face](https://huggingface.co/blog) — community blog from Hugging Face
- [OpenAI News (Chinese)](https://openai.com/zh-Hans-CN/news/) — official OpenAI news, Chinese edition
- [Meta AI (Engineering)](https://engineering.fb.com/category/ai-research/feed/) — Meta AI Research engineering blog (ai.meta.com/blog is JS-rendered and its robots.txt forbids automated collection, so this RSS is used)
- [Google AI Blog](https://blog.google/technology/ai/) — Google's official AI blog
- [Microsoft Research](https://www.microsoft.com/en-us/research/) — site-wide feed, filtered by AI keywords
- [NVIDIA Blog](https://blogs.nvidia.com/) — NVIDIA's official blog, filtered by AI keywords
- [NVIDIA Developer Blog](https://developer.nvidia.com/blog/) — Atom feed, filtered by AI keywords
- [BAIR (Berkeley AI Research)](https://bair.berkeley.edu/blog/) — Berkeley AI Research blog
- [MIT News (AI)](https://news.mit.edu/topic/artificial-intelligence2) — MIT News, AI topic

> Note: Microsoft Research, NVIDIA, BAIR and MIT News publish slowly, so these sources
> use a 7-day lookback instead of the default 3 days. 7 days is the ceiling — a longer
> window would overlap the dedup history and re-report the same posts.

### Papers (4 sources)
- [arXiv cs.AI](https://arxiv.org/list/cs.AI/recent) — official arXiv API, newest submissions
- [arXiv cs.CL](https://arxiv.org/list/cs.CL/recent) — computation and language
- [arXiv cs.LG](https://arxiv.org/list/cs.LG/recent) — machine learning
- [Hugging Face Daily Papers](https://huggingface.co/papers) — daily papers, sorted by upvotes

> Only metadata and abstracts are stored (the arXiv API terms of use allow sharing
> descriptive metadata); PDFs are never downloaded, and requests are spaced ≥3s apart.
> At most 10 papers per run, deduplicated across sources.

### Community (2 sources)
- [Hacker News (AI)](https://news.ycombinator.com/) — via the official Algolia search API:
  stories from the last 48h with ≥100 points whose title matches AI keywords. **Only the
  title, points, comment count and links are kept — third-party article bodies are never
  scraped** (paywalls, 403s, and no way to verify each site's robots.txt)
- GitHub Releases — the latest release of vllm, llama.cpp, transformers, ollama,
  openai-python and anthropic-sdk-python via the GitHub REST API
  (`github.com/robots.txt` disallows `*.atom`). Prereleases are skipped by default
  (llama.cpp excepted); release notes are truncated to 6000 characters

## Installation

### OpenClaw
```bash
# From ClawhHub (coming soon)
clawhub install follow-builders

# Or manually
git clone https://github.com/Gabbie01/follow-builders.git ~/skills/follow-builders
cd ~/skills/follow-builders/scripts && npm install
```

### Claude Code
```bash
git clone https://github.com/Gabbie01/follow-builders.git ~/.claude/skills/follow-builders
cd ~/.claude/skills/follow-builders/scripts && npm install
```

## Requirements

- An AI agent (OpenClaw, Claude Code, or similar)
- Internet connection (to fetch the feed)

That's it. No API keys needed to *read* a published feed. All content (blog articles + YouTube
transcripts + X/Twitter posts + paper abstracts + community signals) is fetched by this repo's
GitHub Actions and updated daily.

> **Generating the feeds in this fork** needs one GitHub Actions secret: `X_BEARER_TOKEN`
> (an X API v2 app-only bearer token from developer.x.com). The scheduled `all` run aborts
> before writing anything if it is missing. `POD2TXT_API_KEY` (from pod2txt.vercel.app) is
> optional and only improves podcast transcripts. The `podcasts-only`, `blogs-only`,
> `papers-only`, `community-only` and `extra-only` modes need no keys at all and can be
> triggered manually from the Actions tab.

## How It Works

1. This repo's GitHub Actions update the feeds daily with the latest content from all sources
   (blog articles via RSS/web scraping, podcast transcripts from each feed's own
   `<podcast:transcript>` tag or pod2txt when a key is set, X/Twitter via
   official API, papers via the arXiv API and the Hugging Face Daily Papers API, community
   signals via the Hacker News Algolia API and the GitHub REST API)
2. Your agent fetches the feed — one HTTP request, no API keys
3. Your agent remixes the raw content into a digestible summary using your preferences
4. The digest is delivered to your messaging app (or shown in-chat)

See [examples/sample-digest.md](examples/sample-digest.md) for what the output looks like.

## Privacy

- No API keys are sent anywhere — all content is fetched centrally
- If you use Telegram/email delivery, those keys are stored locally in `~/.follow-builders/.env`
- The skill only reads public content (public blog posts, public YouTube videos, public X posts)
- Your configuration, preferences, and reading history stay on your machine

## License

MIT
