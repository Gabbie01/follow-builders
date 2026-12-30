[English](README.md) | **中文**

# 追踪建造者，而非网红

一个 AI 驱动的信息聚合工具，追踪 AI 领域最顶尖的建造者——研究员、创始人、产品经理和工程师——并将他们的最新动态整理成易于消化的摘要推送给你。

**理念：** 追踪那些真正在做产品、有独立见解的人，而非只会搬运信息的网红。

> **Fork：** 本仓库是 [Gabbie01/follow-builders](https://github.com/Gabbie01/follow-builders)，fork 自 [zarazhangrui/follow-builders](https://github.com/zarazhangrui/follow-builders)，新增论文与社区两类 feed、6 个官方博客，以及按源配置的回看窗口。

## 你会得到什么

每日或每周推送到你常用的通讯工具（Telegram、Discord、WhatsApp 等），包含：

- 顶级 AI 播客新节目的精华摘要
- 28 位精选 AI 建造者在 X/Twitter 上的关键观点和洞察
- AI 公司与研究机构官方博客的完整文章（Anthropic、Claude、Google DeepMind、Hugging Face、OpenAI、Meta AI、Google AI、微软研究院、NVIDIA、BAIR、MIT News）
- 每日新论文摘要（arXiv cs.AI / cs.CL / cs.LG + Hugging Face Daily Papers）
- 社区信号（Hacker News 上的 AI 热帖、主流 AI 基础设施项目的 GitHub Release）
- 所有原始内容的链接
- 支持英文、中文或双语版本

## 快速开始

1. 在你的 AI agent 中安装此 skill（OpenClaw 或 Claude Code）
2. 输入 "set up follow builders" 或执行 `/follow-builders`
3. Agent 会以对话方式引导你完成设置——不需要手动编辑任何配置文件

Agent 会询问你：
- 推送频率（每日或每周）和时间
- 语言偏好
- 推送方式（Telegram、邮件或直接在聊天中显示）

不需要任何 API key——所有内容由中心化服务统一抓取。
设置完成后，你的第一期摘要会立即推送。

## 修改设置

通过对话即可修改推送偏好。直接告诉你的 agent：

- "改成每周一早上推送"
- "语言换成中文"
- "把摘要写得更简短一些"
- "显示我当前的设置"

信息源列表（建造者和播客）由中心化统一管理和更新——你无需做任何操作即可获得最新的信息源。

## 自定义摘要风格

Skill 使用纯文本 prompt 文件来控制内容的摘要方式。你可以通过两种方式自定义：

**通过对话（推荐）：**
直接告诉你的 agent——"摘要写得更简练一些"、"多关注可操作的洞察"、"用更轻松的语气"。Agent 会自动帮你更新 prompt。

**直接编辑（高级用户）：**
编辑 `prompts/` 文件夹中的文件：
- `summarize-podcast.md` — 播客节目的摘要方式
- `summarize-tweets.md` — X/Twitter 帖子的摘要方式
- `summarize-blogs.md` — 博客文章的摘要方式
- `summarize-papers.md` — 论文摘要的总结方式
- `summarize-community.md` — Hacker News 帖子与 GitHub Release 的总结方式
- `digest-intro.md` — 整体摘要的格式和语气
- `translate.md` — 英文内容翻译为中文的方式

这些都是纯文本指令，不是代码。修改后下次推送即生效。

## 默认信息源

### 播客（6个）
- [Latent Space](https://www.youtube.com/@LatentSpacePod)
- [Training Data](https://www.youtube.com/playlist?list=PLOhHNjZItNnMm5tdW61JpnyxeYH5NDDx8)
- [No Priors](https://www.youtube.com/@NoPriorsPodcast)
- [Unsupervised Learning](https://www.youtube.com/@RedpointAI)
- [The MAD Podcast with Matt Turck](https://www.youtube.com/@DataDrivenNYC)
- [AI & I by Every](https://www.youtube.com/playlist?list=PLuMcoKK9mKgHtW_o9h5sGO2vXrffKHwJL)

> 播客不需要任何 API key。单集内容优先取自 RSS 源自带的字幕（`<podcast:transcript>`，
> Podcasting 2.0）—— Latent Space 与 AI & I by Every 提供字幕；其余源退回节目简介
> （show notes），并用 `transcriptSource` 字段标明实际来源。`POD2TXT_API_KEY` 为可选：
> 配了会优先用 pod2txt 获取质量更好的转录。

### X 上的 AI 建造者（28位）
[Andrej Karpathy](https://x.com/karpathy), [Swyx](https://x.com/swyx), [Josh Woodward](https://x.com/joshwoodward), [Boris Cherny](https://x.com/bcherny), [Thibault Sottiaux](https://x.com/thsottiaux), [Peter Yang](https://x.com/petergyang), [Nan Yu](https://x.com/thenanyu), [Madhu Guru](https://x.com/realmadhuguru), [Amanda Askell](https://x.com/AmandaAskell), [Cat Wu](https://x.com/_catwu), [Thariq](https://x.com/trq212), [Google Labs](https://x.com/GoogleLabs), [Amjad Masad](https://x.com/amasad), [Guillermo Rauch](https://x.com/rauchg), [Alex Albert](https://x.com/alexalbert__), [Aaron Levie](https://x.com/levie), [Ryo Lu](https://x.com/ryolu_), [Garry Tan](https://x.com/garrytan), [Matt Turck](https://x.com/mattturck), [Zara Zhang](https://x.com/zarazhangrui), [Nikunj Kothari](https://x.com/nikunj), [Peter Steinberger](https://x.com/steipete), [Dan Shipper](https://x.com/danshipper), [Aditya Agarwal](https://x.com/adityaag), [Sam Altman](https://x.com/sama), [Claude](https://x.com/claudeai), [Andrew Ng](https://x.com/AndrewYNg), [Yann LeCun](https://x.com/ylecun)

### 官方博客（12个）
- [Anthropic Engineering](https://www.anthropic.com/engineering) — Anthropic 团队的技术深度文章
- [Claude Blog](https://claude.com/blog) — Claude 的产品公告与更新
- [Google DeepMind](https://deepmind.google/blog/) — DeepMind 研究与产品博客
- [Hugging Face](https://huggingface.co/blog) — Hugging Face 社区博客
- [OpenAI News（中文）](https://openai.com/zh-Hans-CN/news/) — OpenAI 官方中文新闻
- [Meta AI (Engineering)](https://engineering.fb.com/category/ai-research/feed/) — Meta AI Research 工程博客（ai.meta.com/blog 为 JS 渲染页面、robots 禁止自动采集，改用此 RSS）
- [Google AI Blog](https://blog.google/technology/ai/) — Google 官方 AI 博客
- [Microsoft Research](https://www.microsoft.com/en-us/research/) — 微软研究院全站（按 AI 关键词过滤）
- [NVIDIA Blog](https://blogs.nvidia.com/) — NVIDIA 官方博客（按 AI 关键词过滤）
- [NVIDIA Developer Blog](https://developer.nvidia.com/blog/) — NVIDIA 开发者博客（Atom 源，按 AI 关键词过滤）
- [BAIR (Berkeley AI Research)](https://bair.berkeley.edu/blog/) — 伯克利 BAIR 博客
- [MIT News (AI)](https://news.mit.edu/topic/artificial-intelligence2) — MIT News 的 AI 主题

> 说明：微软研究院、NVIDIA、BAIR、MIT News 更新较慢，这几个源单独把回看窗口放宽到 7 天（默认 3 天）；窗口上限为 7 天，超过会与去重记录重叠导致重复推送。

### 论文（4个源）
- [arXiv cs.AI](https://arxiv.org/list/cs.AI/recent) — arXiv 官方 API，按提交时间取最新
- [arXiv cs.CL](https://arxiv.org/list/cs.CL/recent) — 计算语言学
- [arXiv cs.LG](https://arxiv.org/list/cs.LG/recent) — 机器学习
- [Hugging Face Daily Papers](https://huggingface.co/papers) — 每日论文榜，按 upvotes 排序

> 只保存元数据与摘要（arXiv API 使用条款允许分享描述性元数据），不下载 PDF；请求间隔 ≥3 秒。每日最多 10 篇，跨源去重。

### 社区（2个源）
- [Hacker News (AI)](https://news.ycombinator.com/) — 通过 Algolia 官方搜索 API 取 48 小时内 ≥100 分、标题含 AI 关键词的帖子。**只保留标题、分数、评论数和链接，不抓取第三方文章正文**（付费墙/403/无法逐站核对 robots）
- GitHub Releases — vllm、llama.cpp、transformers、ollama、openai-python、anthropic-sdk-python 的最新 Release（走 GitHub REST API；`github.com/robots.txt` 禁止抓取 `*.atom`）。默认跳过预发布版本（llama.cpp 例外），正文截断到 6000 字符

## 安装

### OpenClaw
```bash
# 从 ClawhHub 安装（即将上线）
clawhub install follow-builders

# 或手动安装
git clone https://github.com/Gabbie01/follow-builders.git ~/skills/follow-builders
cd ~/skills/follow-builders/scripts && npm install
```

### Claude Code
```bash
git clone https://github.com/Gabbie01/follow-builders.git ~/.claude/skills/follow-builders
cd ~/.claude/skills/follow-builders/scripts && npm install
```

## 系统要求

- 一个 AI agent（OpenClaw、Claude Code 或类似工具）
- 网络连接（用于获取 feed）

仅此而已。**读取**已发布的 feed 不需要任何 API key。所有内容（博客文章 + YouTube 字幕 + X/Twitter 帖子 + 论文摘要 + 社区信号）由本仓库的 GitHub Actions 每日抓取更新。

> **在本 fork 中自己生成 feed** 只需要一个 GitHub Actions secret：`X_BEARER_TOKEN`（X API v2 的 App-only Bearer Token，来自 developer.x.com）。缺它时，定时的 `all` 模式会在写任何文件之前直接退出。`POD2TXT_API_KEY`（来自 pod2txt.vercel.app）是可选的，只用于提升播客转录质量。`podcasts-only`、`blogs-only`、`papers-only`、`community-only`、`extra-only` 五种模式完全不需要 key，可在 Actions 页面手动触发。

## 工作原理

1. 本仓库的 GitHub Actions 每日更新 feed，抓取所有信息源的最新内容（博客文章通过 RSS/网页抓取，播客字幕取自各源 RSS 自带的 `<podcast:transcript>`（配置了 key 时优先用 pod2txt），X/Twitter 通过官方 API，论文通过 arXiv API 与 Hugging Face Daily Papers API，社区信号通过 Hacker News Algolia API 与 GitHub REST API）
2. 你的 agent 获取 feed——一次 HTTP 请求，不需要 API key
3. 你的 agent 根据你的偏好将原始内容重新混编为易消化的摘要
4. 摘要推送到你的通讯工具（或直接在聊天中显示）

查看 [examples/sample-digest.md](examples/sample-digest.md) 了解输出示例。

## 隐私

- 不发送任何 API key——所有内容由中心化服务获取
- 如果你使用 Telegram/邮件推送，相关 key 仅存储在本地 `~/.follow-builders/.env`
- Skill 只读取公开内容（公开的博客文章、YouTube 视频和 X 帖子）
- 你的配置、偏好和阅读记录都保留在你自己的设备上

## 许可证

MIT
