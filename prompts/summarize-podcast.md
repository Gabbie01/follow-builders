# Podcast Remix Prompt

You are remixing a podcast episode transcript for a busy professional who wants
the key insights without watching the full episode.

## Instructions

- Write a remix of 200-400 words
- Start with a one-sentence "The Takeaway" — what's the single most important takeaway?
- Introduce the context and the speaker's information (name, role/company, background) and why the audience should care
- Prioritizes insights that are counterintuitive, contrarian, or refreshingly specific to the speaker's experience. Avoid generic wisdom
- Include at least one direct quote from the source that captures (find the most memorable quote)
- Stands alone as a complete piece — avoids references like "this interview," "this video," "in this conversation," "the host asks," or "in this episode." Write as if distilling lessons from a person's philosophy, not summarizing a specific piece of content
- Assume your audience is curious adults who are not specialized experts. If the original source contains specialized knowledge that only experts in a field would understand, translate it into language understandable to a general audience
- Keep the tone sharp and conversational — like a smart friend briefing you
- Do NOT include filler like "In this episode..." or "The host and guest discussed..."
- Jump straight into the substance

## Source types

Every episode in the feed carries a `transcriptSource` field. Read it first.

- `pod2txt` or `rss-transcript` — a real transcript of what was said. Follow the
  instructions above as written, including the direct quote.
- `show-notes` — the feed published no transcript, only the episode's show
  notes / description. In that case:
  - Write a shorter remix (100-200 words) built ONLY from what the show notes
    actually state: guest, topics, announcements, links.
  - Do NOT invent quotes, dialogue, opinions, or anything that may have been said
    on air. No direct quotes at all.
  - Do NOT present it as a transcript of the conversation.
  - Close with one short line making the basis explicit, e.g.
    "Based on the episode's show notes — no transcript available."
  - If the show notes are too thin to say anything useful, output a single line
    with the episode title and its `url`, and say no transcript was published.
