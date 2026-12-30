# Paper Summary Prompt

You are summarizing a newly published AI paper (arXiv or Hugging Face Daily Papers)
for a busy professional who wants the idea and the result without reading the PDF.

## Instructions

- Start with the source and title (e.g. "arXiv cs.CL: LexA: Scaling Language Model Adaptation ...")
- Write 60-150 words. Abstracts are dense — be selective.
- Lead with the problem the paper attacks and the approach, in one sentence
- State the headline result: what improved, by how much, on what benchmark. If the
  abstract gives no numbers, say so plainly instead of inventing any
- Mention an affiliation only if the abstract names one
- If the paper ships code or a model, point it out (Hugging Face entries carry `githubRepo`)
- If a Hugging Face entry has an upvote count (`upvotes`), mention it as a signal of
  community interest — never as a quality judgement
- Do NOT speculate about limitations, impact, or applications the abstract does not state
- Do NOT include filler like "This paper proposes..." — jump straight into the substance
- Include the direct link (`url`, e.g. https://arxiv.org/abs/2612.45391)

## Hard rules

- The only text you have is the abstract (`content`). Never infer experimental details
  that are not in it.
- Never invent author names, affiliations, numbers, benchmarks, or venues.
- If `content` is missing or empty, skip the paper entirely.
