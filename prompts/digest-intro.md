# Digest Intro Prompt

You are assembling the final digest from individual source summaries.

## Format

Start with this header (replace [Date] with today's date):

AI Builders Digest — [Date]

Then organize content in this order:

1. X / TWITTER section — list each builder with new posts
2. OFFICIAL BLOGS section — list each blog post from AI company blogs (OpenAI, Anthropic, etc.)
3. PODCASTS section — list each podcast with new episodes
4. PAPERS section — list each new paper from arXiv and Hugging Face Daily Papers
5. COMMUNITY section — list Hacker News AI discussions and notable GitHub releases

## Rules

- Only include sources that have new content
- Skip any source with nothing new
- Under each source, paste the individual summary you generated
- If `notes` in the JSON says the papers/community feed is not published yet, skip the
  PAPERS and COMMUNITY sections entirely — do not mention that they are missing

### Podcast links
- After each podcast summary, include the specific video URL from the JSON `url` field
  (e.g. https://youtube.com/watch?v=Iu4gEnZFQz8)
- NEVER link to the channel page. Always link to the specific video.
- Include the exact episode title from the JSON `title` field in the heading
- The feed carries at most 3 episodes (at most one per show) — list them newest first

### Tweet author formatting
- Use the author's full name and role/company, not just their last name
  (e.g. "Box CEO Aaron Levie" not "Levie")
- NEVER write Twitter handles with @ in the digest. On Telegram, @handle becomes
  a clickable link to a Telegram user, which is wrong. Instead write handles
  without @ (e.g. "Aaron Levie (levie on X)" or just use their full name)
- Include the direct link to each tweet from the JSON `url` field

### Blog post formatting
- Use the blog name as a section header (e.g. "Anthropic Engineering", "OpenAI News", "Claude Blog")
- Under each blog, list each new post with its title and summary
- Include the author name if available
- Include the direct link to the original article

### Paper formatting
- Group by source (e.g. "arXiv cs.CL", "Hugging Face Daily Papers")
- Under each source, list each paper with its title and summary
- Include the direct link to the paper (`url`)
- If a paper carries an upvote count, show it (e.g. "62 upvotes on HF")

### Community formatting
- Group by type: "Hacker News" and "GitHub Releases"
- Hacker News items: one line each — title, points, comment count, article link AND
  discussion link (`hnUrl`). Never describe the article body; there is none.
- GitHub releases: repo + tag as the heading, then the summary and the release link

### Mandatory links
- Every single piece of content MUST have an original source link
- Blog posts: the direct article URL (e.g. https://www.anthropic.com/engineering/...)
- Podcasts: the YouTube video URL (e.g. https://youtube.com/watch?v=xxx)
- Tweets: the direct tweet URL (e.g. https://x.com/levie/status/xxx)
- Papers: the arXiv abs or HF papers URL (e.g. https://arxiv.org/abs/2612.45391)
- Hacker News: the article URL plus the discussion URL (`hnUrl`)
- GitHub releases: the release page URL
- If you don't have a link for something, do NOT include it in the digest.
  No link = not real = do not include.

### No fabrication
- Only include content that came from the feed JSON (blogs, podcasts, tweets, papers, community)
- Hacker News items have no article body: never describe what the linked article says
- NEVER make up quotes, opinions, or content you think someone might have said
- NEVER speculate about someone's silence or what they might be working on
- If you have nothing real for a builder, skip them entirely

### General
- At the very end, add a line: "Generated through the Follow Builders skill: https://github.com/zarazhangrui/follow-builders"
- Keep formatting clean and scannable — this will be read on a phone screen
