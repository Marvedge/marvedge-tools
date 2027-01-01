import type { ToolSeoData } from "./tool-seo-types";

export const aiToolSeo: Record<string, ToolSeoData> = {
  "video-summarizer": {
    seoTitle: "AI Video and Media Summarizer | Marvedge",
    metaDescription:
      "Summarize transcripts up to 120,000 characters or transcribe audio/video clips into a 2-sentence TL;DR, 5-8 key bullets, action items, and grounded chapters.",
    primaryKeyword: "ai video and media summarizer",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge AI Video and Media Summarizer turns transcripts (`.txt`, `.srt`, `.vtt`, `.md`) and recorded audio/video files into a concise two-sentence TL;DR, 5–8 key points, action items, and chronological chapters anchored strictly to verified timestamps. Supports pasted scripts up to 120,000 characters via boundary-aware chunked summarization plus audio/video transcription under 24 MiB.",
    lastUpdated: "December 2026",
    lastUpdatedIso: "2026-12-09",
    capabilities: [
      "Transcript paste up to 120,000 chars",
      "Audio/video transcription (<= 24 MiB)",
      "Verified-timestamp chapters only",
      "5 structured output presets & .md export",
    ],
    howItWorks: {
      heading: "How to summarize a video transcript or recording",
      intro:
        "Skip re-watching long meeting replays. Paste a transcript, import captions, or upload a recording to extract structured takeaways cleanly.",
      steps: [
        {
          title: "Paste transcript text or upload audio/video",
          body: "Paste up to 120,000 characters, import a `.txt`, `.srt`, `.vtt`, or `.md` file, or switch to Audio / Video Upload to transcribe MP3, WAV, M4A, MP4, WebM, or MOV files (max 24 MiB direct).",
        },
        {
          title: "Choose an output preset and speaker option",
          body: "Pick General Summary, Executive Brief, Lecture Notes, Meeting Action Items, or Clips & Show Notes, and toggle Separate Speaker attribution if needed.",
        },
        {
          title: "Generate, inspect grounded chapters, and export Markdown",
          body: "Transcripts over 36,000 characters run sequentially in boundary-aware parts with partial-retry recovery. Copy Markdown or save `video-summary.md`.",
        },
      ],
    },
    environments: {
      heading: "Built for every async team workflow",
      intro:
        "Most video insights get lost inside hours of unindexed recordings. Convert transcripts and media into reusable written artifacts.",
      cards: [
        {
          title: "Show Notes & Grounded Chapters",
          steps: [
            "Import `.srt`/`.vtt` captions or paste `[MM:SS]` transcripts to generate chronological chapters.",
            "OpenAI Whisper `verbose_json` segment timestamps flow through automatically from uploads.",
            "Untimed transcripts omit chapters rather than inventing placeholder times.",
          ],
        },
        {
          title: "Long Calls & Map-Reduce Recovery",
          steps: [
            "Single-pass summarization runs up to 36,000 characters in one gateway request.",
            "36,001–120,000 characters split on line/sentence boundaries (up to 4 parts + 1 merge).",
            "If a transient rate limit or error interrupts part 2+, completed parts stay preserved for one-click retry.",
          ],
        },
        {
          title: "Audio & Video Upload Support",
          steps: [
            "Validates magic bytes before upload across 10 audio/video formats.",
            "Optional in-browser extraction converts up to 250 MiB video into compact 16 kHz mono WAV (<= 24 MiB).",
            "Edit transcribed text freely before running the shared summary engine.",
          ],
        },
      ],
      note: "Grounded chapter timestamps with zero fabricated times. Chapters are strictly validated against real timestamps present in the source transcript or OpenAI Whisper `verbose_json` provider segments; untimed inputs omit chapters cleanly.",
    },
    specs: {
      heading: "Input limits and structured output sections",
      intro:
        "Explicit limits prevent silent truncation and keep gateway call budgets predictable.",
      items: [
        {
          label: "Max transcript length",
          value: "120,000 chars",
          detail: "Single pass up to 36,000 chars; 36,001–120,000 chars use sequential chunking (<= 4 parts + merge).",
        },
        {
          label: "Media upload limit",
          value: "24 MiB direct",
          detail:
            "Supports MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, MOV (or <= 250 MiB source before optional browser WAV extraction).",
        },
        {
          label: "Output sections",
          value: "TL;DR + Bullets + Chapters",
          detail: "Two-sentence TL;DR, 5–8 key points, optional action items, and grounded chronological chapters.",
        },
        {
          label: "Output presets",
          value: "5 modes",
          detail: "General Summary, Executive Brief, Lecture Notes, Meeting Action Items, and Clips & Show Notes.",
        },
        {
          label: "Gateway call budget",
          value: "1 to 6 calls",
          detail: "Up to 4 map + 1 reduce (+1 optional transcription) inside the default 6 requests/minute visitor limit.",
        },
        {
          label: "Format compatibility",
          value: "Markdown (.md) / Copy",
          detail: "One-click copy or download `video-summary.md` for Slack, Notion, Linear, or YouTube descriptions.",
        },
      ],
      callouts: [
        {
          title: "When do chapter timestamps appear?",
          body: "Chapters appear when your transcript contains real timestamps (or Whisper `verbose_json` returns verified segments). Gemini/Lovable plain-text transcripts without segments are treated honestly as untimed.",
        },
        {
          title: "Preserving speaker attribution in interviews",
          body: "Enable Separate Speaker and keep speaker labels (`Alice:` / `Jordan:`) in your pasted transcript so key points and action items preserve attribution.",
        },
        {
          title: "Handling transcripts over 120,000 characters",
          body: "Inputs above 120,000 characters are explicitly rejected instead of clipped so important context is never silently dropped.",
        },
      ],
    },
    compatibility: {
      heading: "Transcript & media source compatibility",
      intro:
        "Supports both direct text/caption workflows and audio/video transcription through Marvedge's AI gateway.",
      columns: ["Source input", "Supported", "Behavior notes"],
      rows: [
        {
          target: "Pasted transcripts (Zoom, Meet, Teams, YouTube)",
          status: "Yes",
          detail: "Preserves inline `00:24` / `[01:02:15]` timestamps cleanly up to 120,000 characters.",
        },
        {
          target: "Imported `.txt`, `.srt`, `.vtt`, `.md` files",
          status: "Yes",
          detail: "Parses SRT/WebVTT cue timestamps into `[MM:SS]` anchors directly in the browser.",
        },
        {
          target: "Audio & video files (`<= 24 MiB`)",
          status: "Yes",
          detail: "Magic-byte validated and transcribed via `/api/ai` / Server Action (`runTranscribe`).",
        },
        {
          target: "Large video files (`<= 250 MiB`)",
          status: "Conditional",
          detail:
            "Optional in-browser 16 kHz mono WAV extraction succeeds whenever extracted WAV fits under 24 MiB.",
        },
        {
          target: "Untimed transcripts or > 120,000 chars",
          status: "Explicit rule",
          detail:
            "Untimed transcripts omit chapters instead of guessing times; >120k chars is explicitly rejected without truncation.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting transcript summaries",
      intro: "Resolve validation, timestamp, or chunk-limit issues cleanly.",
      items: [
        {
          issue: "Chapters section did not appear in result",
          fix: "Chapters only generate when verified timestamps (`00:24`, `[1:02]`, `00:04:10`, or Whisper `verbose_json` segments) exist. Untimed plain text omits chapters so zero times are fabricated.",
        },
        {
          issue: "Transcript exceeds the 120,000-character limit",
          fix: "Split multi-hour transcripts into separate <=120,000-character parts to avoid silent truncation.",
        },
        {
          issue: "Long-transcript part hit a rate limit (429)",
          fix: "Wait for the Retry-After cooldown (typically up to 60s on the 6 requests/minute visitor limit) and click the Retry Part button, since earlier completed parts stay preserved.",
        },
        {
          issue: "Extracted WAV still exceeds 24 MiB",
          fix: "Trim recordings longer than ~12 minutes or upload compressed MP3/M4A audio under 24 MiB.",
        },
      ],
    },
    privacy: {
      heading: "Server gateway handling",
      paragraphs: [
        "Media validation, .srt/.vtt parsing, and optional browser audio extraction run locally before upload. Transcription and summarization requests go exclusively through the server-side AI gateway with usage metadata logged separately from prompt/transcript content.",
        "Always verify names, dates, and quoted decisions against the source recording before publishing.",
      ],
    },
  },

  "subtitle-generator": {
    seoTitle: "Free AI Subtitle Generator (SRT & WebVTT) | Marvedge",
    metaDescription:
      "Transcribe MP4, MOV, WebM, and audio files under 24 MB into editable timed cues. Adjust timestamps inline and export SRT, WebVTT, or plain text.",
    primaryKeyword: "subtitle generator",
    applicationCategory: "MultimediaApplication",
    definitionLead:
      "Marvedge Subtitle Generator transcribes audio and video files under 24 MB into editable caption tracks in your browser workspace. Drop an MP4, MOV, WebM, or audio file, inspect AI speech transcription paired with estimated line timing, nudge start or end seconds directly inside the list, and export standard `.srt` or `.vtt` subtitle files.",
    lastUpdated: "November 2026",
    lastUpdatedIso: "2026-11-12",
    capabilities: [
      "Supports audio & video under 24 MB",
      "Editable cue text & timestamps",
      "One-click SRT & WebVTT export",
      "Full plain-text transcript copy",
    ],
    howItWorks: {
      heading: "How to generate, tweak, and export video subtitles",
      intro:
        "Captions boost silent-autoplay completion across LinkedIn, Reels, and docs while making product training accessible.",
      steps: [
        {
          title: "Drop an audio or video clip under 24 MB",
          body: "Upload MP4, WebM, MOV, MP3, WAV, or M4A recordings, or click Try a sample narration to caption our built-in 15-second voiceover demo immediately.",
        },
        {
          title: "Inspect transcript and nudge cue timings",
          body: "Marvedge transcribes speech, reads real media duration, splits phrasing into crisp ~9-word subtitle lines, and lets you adjust start/end times (`0.1s` step) or fix brand spellings inline.",
        },
        {
          title: "Download .srt, .vtt, or copy full text",
          body: "Save `subtitles.srt` for desktop NLE editors and social platforms, `subtitles.vtt` for HTML5 `<track>` video players, or copy clean transcript text.",
        },
      ],
    },
    environments: {
      heading: "Built for social editors, doc writers, and course creators",
      intro:
        "Whether adding closed captions in Premiere/CapCut or shipping compliant HTML5 documentation videos, clean SRT and VTT files save manual typing.",
      cards: [
        {
          title: "SRT for CapCut, Premiere & YouTube",
          steps: [
            "Download standard numbered `subtitles.srt` (`00:00:01,200 --> 00:00:03,800`).",
            "Fix uncommon SaaS brand names inside the inline cue fields before exporting.",
            "Import cleanly into YouTube Studio, LinkedIn native video, CapCut, or Descript.",
          ],
        },
        {
          title: "WebVTT for HTML5 Players",
          steps: [
            "Download spec-compliant `subtitles.vtt` starting with a clean `WEBVTT` header and dot millisecond timestamps.",
            "Attach straight onto `<video><track kind='captions' src='/subtitles.vtt' /></video>` embeds.",
            "Keep cue lines short at roughly 9 words max for fast single-glance reading.",
          ],
        },
        {
          title: "Instant Transcript Recycling",
          steps: [
            "Click Copy in the toolbar to grab clean concatenated text with timestamps removed.",
            "Paste into AI Video and Media Summarizer or Content Repurposer for instant blog drafts.",
            "Preview uploaded video or audio right inside the tool panel while checking timing.",
          ],
        },
      ],
      note: "Staying cleanly under the 24 MB file cap on long videos. For 20-minute HD screen recordings that weigh 80 MB, you do not need video pixels to generate subtitles: run your video through Video Compressor (360p, 0.3 Mbps) first or upload an extracted audio-only `.mp3`/`.m4a` track, which shrinks an hour of speech comfortably below 24 MB.",
    },
    specs: {
      heading: "Caption file formats, size caps, and cue rules",
      intro: "Review exact accepted formats and cue formatting logic before publishing.",
      items: [
        {
          label: "Max upload size",
          value: "24 MB max",
          detail: "Enforced cleanly before transfer so oversized raw captures do not stall.",
        },
        {
          label: "Accepted inputs",
          value: "Audio & Video",
          detail: "audio/* plus MP4, WebM, and QuickTime (.mov) media containers.",
        },
        {
          label: "Export files",
          value: "SRT & VTT + Text",
          detail: "Downloads subtitles.srt, subtitles.vtt, or copies plain transcript text.",
        },
        {
          label: "Cue line length",
          value: "~9 words max",
          detail: "Punctuation-aware splitting breaks long run-on sentences into readable chunks.",
        },
        {
          label: "Timing editor",
          value: "0.1s precision",
          detail: "Inline Start, End, and text inputs per cue row before final download.",
        },
        {
          label: "Preview player",
          value: "Built-in",
          detail: "Scrub uploaded video/audio right above the cue list while adjusting times.",
        },
      ],
      callouts: [
        {
          title: "How timing estimation works under the hood",
          body: "Our speech model returns a clean punctuated transcript. Marvedge reads your exact audio/video duration (`m.duration`) and assigns each cue segment proportional start/end offsets based on character weight, so spoken density matches naturally before optional manual nudging.",
        },
        {
          title: "SRT vs WebVTT formatting differences",
          body: "SRT uses comma milliseconds (`00:00:12,500`) without a file header, favored by desktop editors and social uploads. VTT starts with `WEBVTT` and uses period milliseconds (`00:00:12.500`), required by web browsers.",
        },
        {
          title: "Handling noisy backgrounds or multiple speakers",
          body: "Clean close-mic narration yields near-verbatim punctuation. If music is loud, edit tricky technical terms directly inside the cue text fields prior to saving SRT.",
        },
      ],
    },
    compatibility: {
      heading: "Platform and media input compatibility",
      intro: "Check container limits and downstream subtitle destinations at a glance.",
      columns: ["Input or export target", "Supported", "Notes"],
      rows: [
        {
          target: "MP4 / WebM / QuickTime MOV (under 24 MB)",
          status: "Yes",
          detail: "Transcribed cleanly with native video preview player rendered inline.",
        },
        {
          target: "MP3, WAV, M4A, OGG voice notes (under 24 MB)",
          status: "Yes",
          detail: "Audio-only files compress far more speech into 24 MB than video streams.",
        },
        {
          target: "YouTube, LinkedIn, Instagram, Vimeo captions",
          status: "Yes",
          detail: "Upload exported `subtitles.srt` directly inside native platform caption menus.",
        },
        {
          target: "HTML5 `<track>` web embeds",
          status: "Yes",
          detail: "Export `subtitles.vtt` (WebVTT standard) for zero-plugin browser support.",
        },
        {
          target: "Hardcoding burned-in open captions onto MP4",
          status: "No",
          detail:
            "Outputs sidecar `.srt` and `.vtt` files for YouTube, Vimeo, and web video players.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting subtitle generation",
      intro: "Fast solutions if a clip is too large or speech is undetected.",
      items: [
        {
          issue: "Error: Please use a file under 24 MB",
          fix: "Your raw recording exceeds the 24 MB speech payload cap. Shrink the clip with Video Compressor (pick 360p + 0.4 Mbps) or export an audio-only `.mp3`/`.m4a` track before dropping it here.",
        },
        {
          issue: "Error: No speech was detected in that file",
          fix: "Ensure the file contains spoken audio. Background music without voice tracks will not transcribe.",
        },
        {
          issue: "Captions run slightly early after a silent intro pause",
          fix: "Check the video player timestamp where talking begins, and nudge the first few numeric Start/End fields (0.1s resolution) directly inside the cue editor before saving `.srt` or `.vtt`.",
        },
        {
          issue: "Proper product names were misspelled",
          fix: "Click directly inside the affected text box in the scrollable cue list, fix spelling cleanly, then re-download SRT/VTT.",
        },
      ],
    },
    privacy: {
      heading: "Audio sent securely to transcription provider",
      paragraphs: [
        "Media preview runs locally in your browser. When you drop a file to transcribe, the audio is sent securely to an AI transcription provider solely to extract text. It is processed ephemerally and never retained or used for training.",
        "Edit typos and trim confidential cues directly in your browser prior to downloading SRT/VTT files.",
      ],
    },
  },

  "youtube-title-generator": {
    seoTitle: "AI YouTube Title, Hook & Description Tool | Marvedge",
    metaDescription:
      "Generate 8 high-CTR YouTube titles under 70 characters, 3 opening hooks, a 150-250 word SEO description with CTA, and 15 tags from one topic or transcript.",
    primaryKeyword: "youtube title generator",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge YouTube Title Generator builds complete upload packaging from a brief topic summary or rough video transcript. Choose your target audience and packaging style (Curiosity, How-to, Listicle, or Bold & punchy) to get 8 titles kept under 70 characters, 3 first-frame spoken hooks, an SEO-ready 150-250 word description, and 15 copy-ready tags.",
    lastUpdated: "November 2026",
    lastUpdatedIso: "2026-11-12",
    capabilities: [
      "8 click-worthy titles (< 70 chars)",
      "3 opening retention hooks",
      "150-250 word SEO description",
      "15 comma-separated topic tags",
    ],
    howItWorks: {
      heading: "How to package YouTube videos for higher clicks and search",
      intro:
        "Great edits flop when the headline gets truncated on mobile or lacks search clarity. Dial audience + angle in before publishing.",
      steps: [
        {
          title: "Describe your video or paste the transcript",
          body: "Share core tension, test results, or exact tutorial outcome in the top field. Concrete numbers (like testing 5 budget mics under $50) produce far stronger titles than vague topics.",
        },
        {
          title: "Name your viewer audience and pick packaging style",
          body: "Specify who is watching (e.g. Beginner podcasters or B2B founders) and choose Curiosity, How-to, Listicle, or Bold & punchy framing.",
        },
        {
          title: "Compare 8 title variants and grab complete metadata",
          body: "Click Generate titles to inspect 8 un-truncated titles under 70 characters, pick an opening hook that matches the promise, and copy the SEO description and 15 tags cleanly.",
        },
      ],
    },
    environments: {
      heading: "Packaging built around YouTube mobile and search constraints",
      intro:
        "Most generated titles cut off awkwardly past ~65 characters in suggested feeds. Every option enforces strict length discipline.",
      cards: [
        {
          title: "8 Titles Under 70 Chars",
          steps: [
            "Front-loads curiosity gaps, concrete outcomes, or contrast cleanly within desktop & mobile width.",
            "Explore multiple angles in one pass to find the highest-intent title.",
            "Re-run quickly under Curiosity vs How-to to shortlist A/B thumbnail tests.",
          ],
        },
        {
          title: "3 Matched Opening Hooks",
          steps: [
            "Never promise something in the title and ramble for 40 seconds on intro fluff.",
            "Use the 3 suggested opening lines right at second zero to validate viewer expectations instantly.",
            "Aligns spoken first line directly with the thumbnail concept.",
          ],
        },
        {
          title: "Description & 15 Tags",
          steps: [
            "Outputs a clean 150-250 word natural-keyword description ending with a clear CTA.",
            "Includes 15 comma-separated keyword tags ready to paste straight into YouTube Studio.",
            "Test input comes pre-filled so you can verify output structure immediately.",
          ],
        },
      ],
      note: "Test titles before editing your final intro voiceover. Pick your winning title and opening hook *before* exporting final edits or recording voiceovers. When your first 5 seconds deliver straight on the title promise, average view duration climbs naturally.",
    },
    specs: {
      heading: "Packaging deliverable inventory",
      intro:
        "Each run returns four distinct packaging blocks formatted for rapid copy-paste into YouTube Studio.",
      items: [
        {
          label: "Title variations",
          value: "8 options (<70 ch)",
          detail: "Tuned across different emotional and structural triggers without truncation.",
        },
        {
          label: "Opening hooks",
          value: "3 first lines",
          detail: "Short spoken openers aligned directly with thumbnail/title intrigue.",
        },
        {
          label: "Video description",
          value: "150 - 250 words",
          detail: "Natural readable SEO copy with keyword context plus call to action.",
        },
        {
          label: "Studio tags",
          value: "15 comma list",
          detail: "Paste directly into YouTube Studio's tags box cleanly.",
        },
        {
          label: "Style presets",
          value: "4 angles",
          detail: "Curiosity, How-to, Listicle, and Bold & punchy framing options.",
        },
        {
          label: "Input limit",
          value: "Up to 40,000 ch",
          detail: "Accepts either a 1-sentence brief or an entire video transcript.",
        },
      ],
      callouts: [
        {
          title: "Pairing How-to for Search vs Curiosity for Browse",
          body: "How-to titles rank consistently in evergreen YouTube and Google Search ('How to fix slow React renders'). Curiosity titles pull higher CTR on Home feeds ('The $30 mic beat every flagship in blind tests'). Run both styles and compare!",
        },
        {
          title: "Do not leave 'Who is it for?' vague",
          body: "'Everyone' writes generic copy. Changing Audience from 'creators' to 'SaaS founders launching solo' turns bland titles specific and clickable.",
        },
        {
          title: "A/B testing titles cleanly in YouTube Studio",
          body: "Grab 2 or 3 distinct angles from the 8 titles returned here and rotate them across YouTube's native Test & Compare workflow or early upload analytics.",
        },
      ],
    },
    compatibility: {
      heading: "Content types and packaging use cases",
      intro:
        "See which YouTube and short-form video formats benefit most from structured packaging runs.",
      columns: ["Video style", "Supported", "Recommended style"],
      rows: [
        {
          target: "Software tutorials & product walkthroughs",
          status: "Yes",
          detail: "Use How-to style to lead with concrete end results ('Build X in 5 Minutes').",
        },
        {
          target: "Experiments, tear-downs & gear tests",
          status: "Yes",
          detail: "Pick Curiosity or Bold & punchy to highlight unexpected outcomes or contrasts.",
        },
        {
          target: "Curated roundups & tool rankings",
          status: "Yes",
          detail: "Choose Listicle to generate scannable numbered title options.",
        },
        {
          target: "YouTube Shorts (<60s) & Reels",
          status: "Yes",
          detail: "Borrow the 3 generated opening Hooks as on-screen text overlays at frame one.",
        },
        {
          target: "Raw unlisted URL crawling",
          status: "No",
          detail:
            "Paste your topic summary or transcript text directly into the input field.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting generated titles and metadata",
      intro: "Quick ways to sharpen generic outputs into standout titles.",
      items: [
        {
          issue: "Titles feel slightly generic or soft",
          fix: "Feed stronger concrete constraints into 'What's your video about?': add dollar numbers, failure moments, time saved, or surprising test winners so the generator avoids broad filler.",
        },
        {
          issue: "Tags included broad phrases you don't rank for",
          fix: "Trim generic 1-word tags before pasting into Studio and keep the specific multi-word intent phrases tailored to your channel size.",
        },
        {
          issue: "Need more listicle angles vs mystery hooks",
          fix: "Keep your topic text untouched, toggle Style from Curiosity to Listicle or How-to, and click Generate titles again.",
        },
        {
          issue: "Description needs affiliate or product links added",
          fix: "Click Copy, paste into Studio, and plug your clean `/go/` short links directly where the CTA block ends.",
        },
      ],
    },
    privacy: {
      heading: "Pre-publish ideas and drafts stay private",
      paragraphs: [
        "Topic prompts run transiently via server gateway without persistent archive storage. Nothing connects to your Google/YouTube Studio OAuth account; you choose and edit what publishes.",
        "Refine, shorten, or mix-and-match title pieces freely across thumbnails and descriptions.",
      ],
    },
  },

  "content-repurposer": {
    seoTitle: "AI Content Repurposer (LinkedIn, X & Email) | Marvedge",
    metaDescription:
      "Turn any blog post, transcript, or release note into a LinkedIn post, 5-post X/Twitter thread, Instagram caption, and newsletter draft matching your voice.",
    primaryKeyword: "content repurposer",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge Content Repurposer converts one finished blog post, changelog, or transcript into four platform-native formats in a single click. Paste your source text (up to 40,000 characters), choose Same as original, Professional, Casual, or Witty voice, and receive a tailored LinkedIn post, 5-part X/Twitter thread, Instagram caption, and newsletter draft.",
    lastUpdated: "November 2026",
    lastUpdatedIso: "2026-11-12",
    capabilities: [
      "LinkedIn post + 5-post X thread",
      "Instagram caption + hashtags",
      "Newsletter subject + body draft",
      "Matches original or chosen voice",
    ],
    howItWorks: {
      heading: "How to turn one piece of content into four social channels",
      intro:
        "Writing natively per channel takes hours. Reformat strong source thinking across formats cleanly without sounding robotic.",
      steps: [
        {
          title: "Paste your finished article, changelog, or transcript",
          body: "Drop full written prose or a spoken video transcript into Source content. Clear arguments and specific real examples yield crisp social posts.",
        },
        {
          title: "Choose your target editorial voice",
          body: "Leave Voice set to Same as original to preserve your personal phrasing, or switch to Professional, Casual, or Witty to adapt tone cleanly per campaign.",
        },
        {
          title: "Generate and copy channel-native drafts",
          body: "Click Repurpose to generate LinkedIn, X thread (5 posts), Instagram caption, and Newsletter draft together, then click Copy to grab and refine before scheduling.",
        },
      ],
    },
    environments: {
      heading: "Designed around real editorial workflows",
      intro:
        "Rather than repeating the same paragraph four times, each block respects native length, hook style, and reader pacing.",
      cards: [
        {
          title: "Founder & Product Updates",
          steps: [
            "Extracts scannable short-line LinkedIn commentary formatted for professional feeds.",
            "Breaks complex arguments into a structured 5-post X/Twitter thread where post 1 carries standalone pull.",
            "Works cleanly from shipped release notes or internal engineering post-mortems.",
          ],
        },
        {
          title: "Newsletter + Visual Captions",
          steps: [
            "Generates both an email Subject line and tight Newsletter body ready for weekly digests.",
            "Drafts conversational Instagram captions with clean relevant hashtag sets.",
            "Matches exact product specs found in your input without inventing unverified claims.",
          ],
        },
        {
          title: "Transcript-to-Distribution Loop",
          steps: [
            "Transcribe a quick 2-minute spoken founder memo with Subtitle Generator.",
            "Paste the copied text right here to produce a week of social distribution.",
            "Save hours staring at blank LinkedIn or newsletter compose windows.",
          ],
        },
      ],
      note: "Tip: Always run 'Same as original' when sharing opinion pieces. When your draft already contains strong founder anecdotes or contrarian takes, keeping Voice on Same as original retains your real sentence cadence instead of flattening your phrasing.",
    },
    specs: {
      heading: "Output formats and input specifications",
      intro: "One prompt generates all four formatted social and email deliverables side by side.",
      items: [
        {
          label: "Channel outputs",
          value: "4 complete formats",
          detail: "LinkedIn post, 5-post X thread, Instagram caption, and Newsletter draft.",
        },
        {
          label: "Voice controls",
          value: "4 tone modes",
          detail: "Same as original, Professional, Casual, or Witty styling.",
        },
        {
          label: "Source ceiling",
          value: "40,000 chars",
          detail: "Accepts longform guides, whitepapers, podcasts, and founder memos.",
        },
        {
          label: "Thread depth",
          value: "5 posts (X)",
          detail: "Tight self-contained thread avoiding bloated 15-tweet filler.",
        },
        {
          label: "Email structure",
          value: "Subject + body",
          detail: "Includes punchy open-ready subject suggestion plus tight body copy.",
        },
        {
          label: "State retention",
          value: "store: false",
          detail: "Zero server storage of embargoed announcements or unpublished blogs.",
        },
      ],
      callouts: [
        {
          title: "Why copying links rarely works on LinkedIn or X",
          body: "Feeds suppress bare outbound links. Repurposing key takeaways into self-contained native posts drives clicks into comments or profile CTAs reliably.",
        },
        {
          title: "Re-running from focused highlights",
          body: "Got a massive 4,000-word pillar post? Paste one sub-section at a time to generate deeply focused threads per insight instead of diluting the whole guide into one post.",
        },
        {
          title: "Always verify quotes and figures",
          body: "Give the generated X thread and newsletter a quick 30-second human pass to double-check URLs, numbers, and handle mentions before posting.",
        },
      ],
    },
    compatibility: {
      heading: "Source inputs that convert cleanly",
      intro: "Better source clarity creates noticeably sharper social drafts.",
      columns: ["Source content type", "Supported", "Best practice"],
      rows: [
        {
          target: "Longform blog posts & case studies",
          status: "Yes",
          detail: "Paste core narrative sections with clear customer outcomes or metrics.",
        },
        {
          target: "Video & podcast transcripts",
          status: "Yes",
          detail: "Pair with AI Video and Media Summarizer first if the raw recording is very noisy.",
        },
        {
          target: "Product changelog & release memos",
          status: "Yes",
          detail:
            "Select Casual or Professional tone to frame 'why users care' beyond raw PR logs.",
        },
        {
          target: "Direct URL scraping",
          status: "No",
          detail: "Paste article body text directly into the input field.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting repurposed outputs",
      intro: "How to tighten voice, hook strength, or length quickly.",
      items: [
        {
          issue: "Output sounds slightly stiff or marketing-heavy",
          fix: "Check your Voice selector and switch from Professional to Casual or Same as original so plain natural cadence from your draft shines through.",
        },
        {
          issue: "Source note too short for four rich outputs",
          fix: "Two bullet fragments leave very little meat to expand across 5 X posts + a newsletter. Paste at least 3 to 5 clear paragraphs of real context.",
        },
        {
          issue: "Newsletter body is shorter than your regular edition",
          fix: "Use the generated newsletter draft as your scannable intro + core insight block, then plug in curated links below it.",
        },
        {
          issue: "Input rejected near character ceiling",
          fix: "Trim transcripts or whitepapers cleanly under 40,000 characters by chapter before running.",
        },
      ],
    },
    privacy: {
      heading: "Embargoed announcements stay unindexed",
      paragraphs: [
        "Source content and outputs pass transiently through server inference without archival. No LinkedIn or X API tokens required: review and schedule manually inside your preferred client.",
        "Publish, remix, or adapt every generated post across personal and company accounts freely.",
      ],
    },
  },

  "product-description-generator": {
    seoTitle: "AI Product Description & Copy Generator | Marvedge",
    metaDescription:
      "Turn product photos and notes into benefit-led ecommerce headlines, descriptions, and 4 key benefit bullets across 16 writing tones and 9 languages.",
    primaryKeyword: "product description generator",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge Product Description Generator transforms product photos and rough notes (up to 2,048 characters) into structured ecommerce copy. Choose from 9 languages, 16 writing tones (plus Custom), 12 ideal customer personas (plus Custom), format length, detail level, and 1–3 variants to generate a Headline, Product Story & Overview, and Key Benefits & Features bullets.",
    lastUpdated: "December 2026",
    lastUpdatedIso: "2026-12-29",
    capabilities: [
      "Headline + product story paragraph",
      "Scannable benefit bullets (4 per variant)",
      "16 writing tones + custom tone",
      "1–3 distinct variants & .md export",
    ],
    howItWorks: {
      heading: "How to write grounded, conversion-ready product copy",
      intro:
        "Most AI copywriters fabricate fake battery hours, waterproof ratings, or materials when sparse specs are given. This prompt instructs the model to stay grounded in your notes and uploaded image.",
      steps: [
        {
          title: "Upload a product photo or enter Description notes",
          body: "Drop a PNG, JPG, or WebP photo (up to 2 MB) and/or paste factual measurements, materials, and features in the Description field (up to 2,048 characters).",
        },
        {
          title: "Pick Language, Writing tone, Ideal customer & Write format",
          body: "Choose from 9 languages, 16 writing tones (or Custom), 12 ideal customer personas (or Custom Persona), format (1 paragraph, 2 paragraphs, Bullet points, Full Ecommerce Listing, or Social Ad Copy), Concise/Detailed style, and 1–3 variants.",
        },
        {
          title: "Generate, copy, or export Markdown",
          body: "Click Generate Description to receive your structured Headline, Product Story & Overview, and Key Benefits & Features bullets ready to copy or export as `.md`.",
        },
      ],
    },
    environments: {
      heading: "Ready-made structure for storefronts and marketplaces",
      intro:
        "Each output segment maps cleanly to standard product detail page (PDP) layout blocks and ad fields.",
      cards: [
        {
          title: "Clean PDP Layout Blocks",
          steps: [
            "Drop the Headline right beside gallery images; use Product Story & Overview as your narrative intro.",
            "Paste the Key Benefits & Features bullets straight into accordion spec tabs or scannable lists.",
            "Toggle Concise or Detailed under Make to tune output length for mobile or desktop PDPs.",
          ],
        },
        {
          title: "Multiple Variants & Markdown Export",
          steps: [
            "Generate 1, 2, or 3 distinct variants in one run to compare hooks and phrasing side by side.",
            "Double-check tone consistency across formal, luxury, casual, or persuasive voices.",
            "Export all generated variants as a clean `.md` file anytime.",
          ],
        },
        {
          title: "No Invented Certifications or Specs",
          steps: [
            "System instructions explicitly forbid inventing certifications, dimensions, or performance figures not in your input.",
            "Avoids compliance headaches with misstated materials or warranty claims.",
            "Test input comes pre-filled cleanly on load so you can inspect exact formatting.",
          ],
        },
      ],
      note: "Better raw facts beat clever adjectives every time. Listing '350ml stoneware, dishwasher & microwave safe, matte unglazed base' lets the generator translate tangible craftsmanship into customer benefits, whereas entering 'great coffee mug' leaves little substance to sell.",
    },
    specs: {
      heading: "Copy sections and tone matrix",
      intro:
        "Every SKU run outputs four structured sections tuned to your selected storefront voice.",
      items: [
        {
          label: "Output blocks",
          value: "Headline + Story + Bullets",
          detail:
            "Headline, Product Story & Overview paragraph, and 4 Key Benefits & Features bullets per variant.",
        },
        {
          label: "Available tones",
          value: "16 presets + Custom",
          detail: "Formal, Friendly, Casual, Professional, Luxury, Persuasive, Vivid, Academic, and more (custom up to 80 chars).",
        },
        {
          label: "Languages",
          value: "9 languages",
          detail: "English, Spanish, French, German, Japanese, Chinese, Italian, Portuguese, and Hindi.",
        },
        {
          label: "Variants per run",
          value: "1, 2, or 3",
          detail: "Generate up to 3 distinct variants and export all variants as Markdown (`.md`).",
        },
        {
          label: "Max Description input",
          value: "2,048 chars",
          detail:
            "Plus optional PNG, JPG, or WebP product photo up to 2 MB for AI vision analysis.",
        },
        {
          label: "Format options",
          value: "5 Write formats",
          detail: "1 paragraph, 2 paragraphs, Bullet points, Full Ecommerce Listing, or Social Ad Copy.",
        },
      ],
      callouts: [
        {
          title: "Translating raw engineering specs into buyer benefits",
          body: "B2B buyers want accurate specs plus why they save time. Use Technical tone to emphasize measured precision, or Minimal tone for clean Apple-style restraint.",
        },
        {
          title: "Handling multi-product variations cleanly",
          body: "Run your flagship SKU through once, pick the crispest structure, and adapt color or dimension swaps uniformly across the whole collection.",
        },
        {
          title: "Optimize product photos right alongside copy",
          body: "Before uploading SKU imagery to Shopify or Etsy, shrink lossless PNG captures below target store weights in Marvedge Image Compressor or Image Resizer (Ecommerce presets).",
        },
      ],
    },
    compatibility: {
      heading: "Storefront channels and tone pairing guide",
      intro: "Match store platform needs and choose tones that fit different buyer categories.",
      columns: ["Catalog type or platform", "Supported", "Recommended tone setting"],
      rows: [
        {
          target: "Boutique / Craft / Food & Home Goods",
          status: "Yes",
          detail: "Warm or Minimal tone highlights sensory craft without cheesy exaggeration.",
        },
        {
          target: "Jewelry, Watches, Beauty & Apparel",
          status: "Yes",
          detail: "Luxury tone crafts restrained sensory elegance cleanly around real materials.",
        },
        {
          target: "Electronics, SaaS Add-ons & Tools",
          status: "Yes",
          detail: "Technical tone focuses sharply on specs, tolerances, and buyer clarity.",
        },
        {
          target: "Gifts, Toys & Lifestyle Accessories",
          status: "Yes",
          detail: "Playful tone creates upbeat energy while sticking to true features.",
        },
        {
          target: "Wholesale CSV batch sheet imports",
          status: "No",
          detail:
            "Interactive single-SKU editor built for fast copy editing and export.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting product copy runs",
      intro: "Ways to pull sharper benefits or match stricter store compliance.",
      items: [
        {
          issue: "Bullets feel shorter or thinner than hoped",
          fix: "Feed at least 4 to 6 concrete specs, use cases, materials, or size details into Description (or upload a clear product photo). Because the tool refuses to invent fake specifications, richer inputs yield sharper bullets.",
        },
        {
          issue: "Description included phrasing too casual for B2B",
          fix: "Change Writing tone to Formal, Professional, or Direct and click Generate Description again.",
        },
        {
          issue: "Store platform has medical or regulatory rules",
          fix: "Review generated Headline and bullets against FDA, FTC, or marketplace compliance claims before publishing live.",
        },
        {
          issue: "Validation error asks for more details",
          fix: "Enter at least 5 characters in the Description field or upload a PNG, JPG, or WebP product photo (up to 2 MB).",
        },
      ],
    },
    privacy: {
      heading: "Keep upcoming product launches under wraps",
      paragraphs: [
        "Submitted product names and SKU specs are processed transiently with storage opted out. Modify and publish generated descriptions anywhere across DTC sites, marketplaces, and print catalogs.",
        "Each generation evaluates purely your inputs inside an isolated session.",
      ],
    },
  },

  "screenshot-to-guide": {
    seoTitle: "Free AI Screenshot to Step-by-Step Guide & SOP Tool | Marvedge",
    metaDescription:
      "Turn up to 10 ordered screenshots and quick context notes into a clean title, numbered how-to steps, pro tips, and SOP summary. Fast documentation in one click.",
    primaryKeyword: "screenshot to guide",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge Screenshot to Guide converts ordered app screenshots into formatted step-by-step documentation automatically. Upload up to 10 screenshots (scaled smartly to 1280px max on your device before sending), optionally add a one-line context note per screen, and get a clean Title, Purpose, Numbered Steps, Tips, and short SOP summary.",
    lastUpdated: "November 2026",
    lastUpdatedIso: "2026-11-12",
    capabilities: [
      "Up to 10 screenshots per guide",
      "Per-screen context notes",
      "Auto-marks inferred areas (verify)",
      "Title, steps, tips & SOP block",
    ],
    howItWorks: {
      heading: "How to turn screenshots into clean SOPs and help docs",
      intro:
        "Skip typing out 'Step 1: Click Settings in the top right' manually for twenty help center updates every sprint.",
      steps: [
        {
          title: "Name your guide topic and add up to 10 screenshots",
          body: "Drag PNG/JPG/WebP captures in sequence (each numbered badge confirms step order), or click Try sample screenshots to test with 3 built-in ordered UI captures.",
        },
        {
          title: "Add brief optional notes beneath tricky screens",
          body: "Write a 3-word pointer under ambiguous views (like 'Select billing tab' or 'Paste API key') so captions hit 100% accuracy.",
        },
        {
          title: "Generate, verify flagged spots, and publish",
          body: "Click Generate guide to create a structured title, 1-line purpose, numbered instructions, tips, and SOP recap. Check any spots marked `(verify)` before sharing.",
        },
      ],
    },
    environments: {
      heading: "Built for support teams, onboarding writers, and internal ops",
      intro:
        "Turn scattered bug captures or visual QA walkthroughs into clean written documentation that reads naturally across help desks.",
      cards: [
        {
          title: "Help Center Articles (Intercom / Zendesk)",
          steps: [
            "Drop ordered feature screenshots once and paste clean step text straight beneath them.",
            "Consistent imperative style ('Click Publish', 'Select Team Role') removes author voice variance.",
            "Copy clean plain text with zero bloated HTML spans.",
          ],
        },
        {
          title: "Internal Standard Operating Procedures",
          steps: [
            "Document multi-step billing, payroll, or admin dashboard workflows in 60 seconds.",
            "Use the bottom SOP summary block for quick onboarding checklists in Notion or Confluence.",
            "Spot subtle edge checks right where AI flags `(verify)` on unclear screenshots.",
          ],
        },
        {
          title: "Built-in Verification Flag `(verify)`",
          steps: [
            "Instead of confidently hallucinating labels you cannot see, Marvedge appends `(verify)` when visual text is ambiguous.",
            "Includes an explicit reminder beneath output to review steps prior to team rollout.",
            "Delete or reorder workflow slots cleanly before running.",
          ],
        },
      ],
      note: "Need interactive clickable walkthroughs alongside static guides? Written guides work cleanly for internal Notion wikis, while customer-facing onboarding often converts far better as interactive Marvedge demos where users actually click through real UI states.",
    },
    specs: {
      heading: "Vision pipeline specs and screenshot handling",
      intro:
        "Client-side image downscaling keeps multi-screenshot AI runs snappy and bandwidth-light.",
      items: [
        {
          label: "Screenshots per run",
          value: "1 - 10 images",
          detail: "Sequential numbered tiles maintain step order from screenshot 1 through 10.",
        },
        {
          label: "Client downscale",
          value: "Max 1280px WebP/JPG",
          detail: "Large 5K retina screenshots resize and compress locally in the browser prior to API upload.",
        },
        {
          label: "Output structure",
          value: "Title, Steps, SOP",
          detail: "Title, 1-line purpose, numbered instructions per screen, tips, and SOP summary.",
        },
        {
          label: "Uncertainty flag",
          value: "`(verify)` marker",
          detail: "Highlights inferred button clicks for manual verification.",
        },
        {
          label: "Per-screen notes",
          value: "Optional input",
          detail: "Supply short hints per screenshot card to steer complex state transitions.",
        },
        {
          label: "Storage policy",
          value: "No persistent store",
          detail: "Resized images process transiently for AI generation without persistent storage; redact private data first.",
        },
      ],
      callouts: [
        {
          title: "Tighter crops read far better than full 32-inch desktops",
          body: "Downscaling a huge dual-monitor capture to 1280px makes 9pt sidebar text tiny. Capture tight window or region screenshots around the relevant dialog so vision reads button names accurately.",
        },
        {
          title: "Add 1 screenshot per user click/action",
          body: "Skipping 3 clicks between screenshot 2 and 3 forces guesswork. Upload sequential screens so every step writes clearly without gaps.",
        },
        {
          title: "Always follow up with image compression for your live help docs",
          body: "When dropping the original crisp screenshots into Zendesk or Notion alongside this guide text, run them through Marvedge Image Compressor (WebP) so the doc loads instantaneously.",
        },
      ],
    },
    compatibility: {
      heading: "Supported image captures and doc outputs",
      intro: "Know how different capture sources behave before batching 10 screenshots.",
      columns: ["Screenshot input or destination", "Supported", "Best practice"],
      rows: [
        {
          target: "Desktop / Web / Mobile UI PNG, JPG, WebP",
          status: "Yes",
          detail: "Tight window captures maximize label readability after 1280px scaling.",
        },
        {
          target: "Sample 3-screen Marvedge test bundle",
          status: "Yes",
          detail: "Instant 1-click sample screens available directly inside dropzone.",
        },
        {
          target: "Handwritten whiteboard sketches",
          status: "Partial",
          detail: "Legible block handwriting works well when accompanied by per-image note hints.",
        },
        {
          target: "Docs over 10 steps long",
          status: "Partial",
          detail:
            "Split 20-step onboarding sequences cleanly into Part 1 and Part 2 runs of up to 10 screens.",
        },
        {
          target: "SOP & Tutorial Markdown + HTML",
          status: "Yes",
          detail:
            "Exports SOP and Tutorial formats as Markdown (.md with screenshot references and hotspot coordinates), Rich Text, and standalone HTML (.html with embedded screenshots and positioned hotspots).",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting screenshot guides",
      intro: "Fix tiny UI misreads, dropped screenshots, or vague notes cleanly.",
      items: [
        {
          issue: "Output keeps tagging `(verify)` on small menu items",
          fix: "Your screenshot showed too wide a viewport, shrinking small menu text during 1280px compression. Crop tightly around the active panel or mention the clicked tab inside 'Optional note: what happens here?'.",
        },
        {
          issue: "Cannot drop screenshot #11",
          fix: "Each guide run caps at 10 images to keep multimodal latency tight. Break longer journeys into logical Phase 1 and Phase 2 docs.",
        },
        {
          issue: "Steps came out in the wrong workflow sequence",
          fix: "Drop files in numbered order (`step1.png`, `step2.png`) or remove and re-add trailing shots cleanly via the card `X` button.",
        },
        {
          issue: "Notice: Always review AI-written steps before sharing",
          fix: "Treat generated steps as an ultra-fast first draft, and verify URLs, keyboard shortcuts, and warning prompts against live production UI.",
        },
      ],
    },
    privacy: {
      heading: "Redact private data before uploading UI screens",
      paragraphs: [
        "Screenshots may contain private or sensitive information such as customer emails, billing keys, or PII. Redact sensitive areas on your device prior to upload; resized frames process transiently for guide generation and are never stored persistently by Marvedge.",
        "Full-resolution source PNGs remain inside your browser; only compressed images scaled up to 1280px travel over HTTPS.",
      ],
    },
  },

  "voiceover-generator": {
    seoTitle: "AI Voiceover Generator (6 Voices + WAV) | Marvedge",
    metaDescription:
      "Convert scripts up to 1,000 characters into 24 kHz mono WAV narration across 6 voices (Clara, Mason, Graham, Hannah, Grant, Natalie) and 4 tones.",
    primaryKeyword: "ai voiceover generator",
    applicationCategory: "MultimediaApplication",
    definitionLead:
      "Marvedge Voiceover Generator converts plain-text scripts up to 1,000 characters into 24 kHz, 16-bit mono WAV narration through a server-side Piper speech gateway (internal/staging preview). Choose among six US English voices (Clara, Mason, Graham, Hannah, Grant, and Natalie), apply one of four delivery tones (Natural, Energetic, Calm, Dramatic), audition inline at 0.75x to 1.5x preview speed, and download `.wav` audio.",
    lastUpdated: "December 2026",
    lastUpdatedIso: "2026-12-14",
    capabilities: [
      "6 verified US English voices",
      "4 preset delivery tones",
      "Up to 1,000 chars (~500/take)",
      "24 kHz 16-bit mono WAV export",
    ],
    howItWorks: {
      heading: "How to generate studio-grade voiceovers from text",
      intro:
        "Skip microphone acoustic setup or choppy rerecordings just to tweak one product feature name.",
      steps: [
        {
          title: "Write or paste plain text (up to 1,000 characters)",
          body: "Enter plain-text narration (HTML and SSML tags are rejected) into the Script box. Scripts over 500 characters automatically split on word boundaries into ~500-character takes and stitch into one continuous WAV.",
        },
        {
          title: "Pick a voice persona and delivery tone",
          body: "Select from Clara (Firm & clear), Mason (Bright & engaging), Graham (Informative), Hannah (Warm & natural), Grant (Crisp & resonant), or Natalie (Articulate & clear), then choose Natural, Energetic, Calm, or Dramatic.",
        },
        {
          title: "Generate, audition playback, and download WAV",
          body: "Click Generate voiceover to synthesize WAV audio through `/api/voiceover/generate`, preview inline with client-side 0.75x to 1.5x playback speed, and click Download .wav to save `voiceover-<voice>.wav`.",
        },
      ],
    },
    environments: {
      heading: "Six verified voices across demos, explainers, and walkthroughs",
      intro:
        "Different channels call for distinct pacing. Re-run the same script across different voices or tones to compare takes cleanly.",
      cards: [
        {
          title: "Clara & Graham (Clear Authority)",
          steps: [
            "Clara (Firm & clear) fits B2B product walkthroughs, onboarding tours, and technical documentation.",
            "Graham (Informative) keeps educational tutorials, training modules, and deep-dive videos measured and grounded.",
            "Pair with the Calm or Natural tone presets for steady instructional pacing.",
          ],
        },
        {
          title: "Mason, Hannah, Grant & Natalie",
          steps: [
            "Mason (Bright & engaging) works cleanly on product launch trailers and feature highlights.",
            "Hannah (Warm & natural) suits conversational creator introductions and storytelling.",
            "Grant (Crisp & resonant) and Natalie (Articulate & clear) deliver confident announcements and modern app demos.",
          ],
        },
        {
          title: "Normalized 24 kHz Mono WAV Export",
          steps: [
            "Outputs valid uncompressed `voiceover-<voice>.wav` audio normalized to 24,000 Hz, 16-bit mono PCM.",
            "Drag straight into DaVinci Resolve, Premiere Pro, CapCut, iMovie, or Keynote.",
            "Internal/staging preview builds on isolated Piper TTS models with OpenSLR 109 Hi-Fi TTS CC BY 4.0 attribution for Natalie.",
          ],
        },
      ],
      note: "Controlling tone and punctuation pauses: Choose Natural, Energetic, Calm, or Dramatic to steer synthesis prosody, and use commas, periods, and line breaks for natural breathing pauses. The 0.75x to 1.5x speed pills adjust browser playback preview only and are never sent as a synthesis parameter.",
    },
    specs: {
      heading: "Voice inventory, script limit, and audio export specs",
      intro:
        "Review character boundaries, voice models, and server timeout limits before scripting multi-take narration.",
      items: [
        {
          label: "Voice library",
          value: "6 US English voices",
          detail: "Clara, Mason, Graham, Hannah, Grant, and Natalie running on our isolated Piper CPU sidecar (Kokoro fallback / Gemini planned).",
        },
        {
          label: "Script cap",
          value: "1,000 chars max",
          detail: "Live character counter tracks up to 1,000 characters; scripts above 500 characters split into ~500-character takes.",
        },
        {
          label: "Delivery tone",
          value: "4 preset tones",
          detail: "Natural, Energetic, Calm, and Dramatic map to verified prosody parameters; playback speed (0.75x to 1.5x) is browser-only.",
        },
        {
          label: "Audio container",
          value: "24 kHz mono WAV",
          detail: "Uncompressed 24,000 Hz 16-bit mono PCM exported as `voiceover-<voice>.wav` (MP3 export is not offered).",
        },
        {
          label: "Playback check",
          value: "Inline <audio> + speed",
          detail: "Browser preview loads the generated WAV Blob URL with 0.75x, 1x, 1.25x, and 1.5x preview controls.",
        },
        {
          label: "Timeout & access",
          value: "Internal / staging preview",
          detail: "Enforces a 25s per-take / 55s total server timeout and rate limits without account signups.",
        },
      ],
      callouts: [
        {
          title: "Split longer narrations into ~1,000-character sections",
          body: "Generate each scene or section within the 1,000-character budget so audio stays well within the 25s per-take timeout and drops cleanly onto video timelines.",
        },
        {
          title: "Fixing tricky brand or technical pronunciation",
          body: "If an unusual product name blends syllables awkwardly, swap it phonetically (e.g. writing 'Marv-edge' or 'Postgres' -> 'Post-gres') in a quick re-run.",
        },
        {
          title: "Always pair spoken demos with subtitles",
          body: "Drop your finished video cut with this WAV narration into Marvedge Subtitle Generator so social feeds keep silent viewers engaged.",
        },
      ],
    },
    compatibility: {
      heading: "Voices and delivery workflow compatibility",
      intro: "Match voice presets to common production scenarios and check practical boundaries.",
      columns: ["Voiceover scenario", "Supported", "Recommended setup"],
      rows: [
        {
          target: "Product demo narration & feature announcements",
          status: "Yes",
          detail: "Pair Clara or Mason with Demo Script Generator and Natural or Energetic tone.",
        },
        {
          target: "YouTube tutorial & SaaS help center explainers",
          status: "Yes",
          detail: "Select Graham or Hannah with the Calm tone preset for steady pacing.",
        },
        {
          target: "Short launch hooks & promotional announcements",
          status: "Yes",
          detail: "Use Grant or Natalie with Energetic or Dramatic delivery tones.",
        },
        {
          target: "Voice cloning, SSML markup, or regional accent filters",
          status: "No",
          detail: "Plain-text English-first MVP with 6 curated voices; HTML and SSML tags are rejected.",
        },
        {
          target: "Scripts above 1,000 characters in one request",
          status: "Partial",
          detail:
            "Split longer scripts into separate runs of up to 1,000 characters (~500 chars per take) and join them in your video editor.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting AI voiceover takes",
      intro: "Fix awkward pronunciation, character-limit warnings, or temporary rate-limit errors cleanly.",
      items: [
        {
          issue: "Generate button disabled or limit warning appears",
          fix: "Check that your script is plain text between 1 and 1,000 characters; scripts above 1,000 characters or with HTML/SSML tags are blocked.",
        },
        {
          issue: "Pacing sounds too fast or lacks pauses between steps",
          fix: "Try the Calm tone preset, add commas, periods, or line breaks in your script, or adjust 0.75x to 1.5x browser preview speed.",
        },
        {
          issue: "Inline preview blocked or won't play in browser",
          fix: "Click Download .wav to save the file locally; blob: media playback requires CSP `media-src 'self' blob:` support.",
        },
        {
          issue: "Error: Too many requests or temporary timeout",
          fix: "Use the Retry button after the indicated cooldown, and keep scripts concise (under 1,000 characters) for fast multi-take synthesis.",
        },
      ],
    },
    privacy: {
      heading: "Server-side synthesis & internal/staging release notice",
      paragraphs: [
        "Your plain-text script is sent to our server-side `/api/voiceover/generate` gateway and isolated Piper CPU sidecar to synthesize uncompressed `.wav` audio, with all outputs labeled as AI-generated speech.",
        "This tool is currently an internal/staging preview pending final legal approval; Natalie (`en_US-kathleen-medium`) requires Hi-Fi Multi-Speaker English TTS Dataset (Reader 92 Cori Samuel, NVIDIA Corporation, OpenSLR 109, CC BY 4.0) attribution.",
      ],
    },
  },

  "demo-script-generator": {
    seoTitle: "AI Product Demo Script & Scene Generator | Marvedge",
    metaDescription:
      "Turn product specs and buyer personas into a structured Demo outline, numbered Scenes pairing screen actions with spoken narration, and a Closing CTA.",
    primaryKeyword: "product demo script generator",
    applicationCategory: "BusinessApplication",
    definitionLead:
      "Marvedge Demo Script Generator writes structured product demo scripts tailored to B2B buyers and product launches. Enter your product summary, features to highlight, target viewer persona, and length (60 seconds, 2 minutes, or 3 minutes) to get a crisp Demo outline, numbered Scenes mapping on-screen actions to spoken lines, and a Closing CTA.",
    lastUpdated: "November 2026",
    lastUpdatedIso: "2026-11-12",
    capabilities: [
      "Structured Demo outline block",
      "Numbered Action + Narration scenes",
      "60s, 2-min & 3-min pacing presets",
      "Benefit-driven Closing CTA",
    ],
    howItWorks: {
      heading: "How to write a conversion-focused product demo script",
      intro:
        "Random unscripted feature clicking puts prospects to sleep. Lock on-screen visuals cleanly to concise spoken benefits before recording.",
      steps: [
        {
          title: "Summarize your product & core buyer workflow",
          body: "Fill in Product name & what it does and list only the 3 to 5 key workflows buyers care about in Features to show (skip boring login and settings screens).",
        },
        {
          title: "Set Who's watching and pick target spoken Length",
          body: "Specify buyer persona (e.g. Sales leaders at B2B SaaS companies or DevOps engineers) and choose 60 seconds (homepage teaser), 2 minutes (landing explainer), or 3 minutes (buyer champion share).",
        },
        {
          title: "Generate scenes, rehearse, and voice or publish",
          body: "Click Write demo script to inspect your Demo outline, numbered Action + Narration scenes, and Closing CTA, then click Copy to build your visual sequence.",
        },
      ],
    },
    environments: {
      heading: "Built for founder launches, GTM teams, and interactive demos",
      intro:
        "Pairing explicit visual cue directions with tight spoken lines prevents rambling mid-take.",
      cards: [
        {
          title: "60-Second Teaser Scripts",
          steps: [
            "Opens with the customer's primary workflow challenge.",
            "Alternates 3 high-impact UI screens tightly within ~140 spoken words.",
            "Ends on a single unmistakable Closing CTA (`Book a demo`, `Start free`, or `Try it now`).",
          ],
        },
        {
          title: "2-3 Minute Deal Accelerators",
          steps: [
            "Structured around value milestones buyers forward smoothly to economic decision makers.",
            "On-screen cues tell editors cleanly when to zoom, highlight, or click menus.",
            "Strict output prompt ensures zero fake URL claims or invented site scrapes.",
          ],
        },
        {
          title: "Script -> Voice -> Loop/Tour",
          steps: [
            "Copy narration straight into Voiceover Generator to audition studio audio speed.",
            "Capture real screen scenes matching numbered Scene descriptions cleanly.",
            "Package product flows as interactive walkthroughs in Marvedge.",
          ],
        },
      ],
      note: "Why leading with buyer outcomes beats showing the login screen. Prospects already know how signup forms and workspace settings look. Listing only high-impact product actions inside 'Features to show' steers your script straight into the core payoff inside the first 10 seconds.",
    },
    specs: {
      heading: "Script structure and pacing specs",
      intro:
        "Every generated script separates spoken voiceover cleanly from visual director notes.",
      items: [
        {
          label: "Duration targets",
          value: "60s · 2m · 3m",
          detail: "Matches typical homepage teaser, explainer, and deep-dive walkthrough lengths.",
        },
        {
          label: "Script anatomy",
          value: "Outline + Scenes + CTA",
          detail: "Clean hierarchy built for editors, voice artists, and product marketers.",
        },
        {
          label: "Scene pairing",
          value: "Action + Narration",
          detail: "Every numbered beat explicitly couples UI cursor movement with spoken phrasing.",
        },
        {
          label: "Factual guard",
          value: "No URL hallucination",
          detail:
            "Relies strictly on features you list; never fabricates details from outside URLs.",
        },
        {
          label: "Max prompt box",
          value: "40,000 chars",
          detail:
            "Handles full product PRDs or positioning briefs if pasted alongside core bullets.",
        },
        {
          label: "State privacy",
          value: "store: false",
          detail:
            "Pre-launch product positioning stays private with storage disabled on API calls.",
        },
      ],
      callouts: [
        {
          title: "Timing check: 130 to 150 spoken words per minute",
          body: "After generating your script, read narration lines aloud once with a stopwatch. Trimming 20% of filler adjectives lets on-screen transitions breathe naturally.",
        },
        {
          title: "Writing clearly for silent & captioned viewing",
          body: "Even with clear narration, keep on-screen actions obvious visually so muted LinkedIn or landing-page visitors follow the story easily.",
        },
        {
          title: "Turn scenes straight into Marvedge hotspots",
          body: "Each numbered Scene returned by this generator translates cleanly into one clickable tooltip/hotspot step inside an interactive Marvedge demo.",
        },
      ],
    },
    compatibility: {
      heading: "Demo formats supported cleanly",
      intro:
        "Adapt numbered action-and-narration beats across video, live calls, or self-serve product tours.",
      columns: ["Demo destination", "Supported", "Usage tip"],
      rows: [
        {
          target: "Interactive clickable demos (Marvedge)",
          status: "Yes",
          detail: "Map every numbered Scene directly into one guided click-through step.",
        },
        {
          target: "Product Hunt & launch announcement videos",
          status: "Yes",
          detail: "Choose 60 seconds + send narration lines straight to Voiceover Generator.",
        },
        {
          target: "Asynchronous sales Loom leave-behinds",
          status: "Yes",
          detail:
            "Use 2-minute length tailored to specific buyer role (e.g., VP Engineering vs RevOps).",
        },
        {
          target: "Live AE discovery call scripts",
          status: "Yes",
          detail:
            "Keep Demo outline beside Zoom as a guard against drifting into irrelevant menus.",
        },
        {
          target: "Automatic crawling of private app URLs",
          status: "No",
          detail:
            "Describe your product behavior directly in the input fields.",
        },
      ],
    },
    troubleshooting: {
      heading: "Troubleshooting demo scripts",
      intro: "Fix vague action beats or overly long word counts rapidly.",
      items: [
        {
          issue: "On-screen actions look too generic (e.g. 'Show dashboard')",
          fix: "List real feature names and UI workflows inside 'Features to show' (e.g. 'Drop a video, set 480px width slider, drag start/end trim handles, copy link') for concrete visual direction.",
        },
        {
          issue: "Script felt slightly long for a 60-second sprint",
          fix: "Verify Length is selected as 60 seconds and trim secondary features out of 'Features to show', since showing 3 workflows clearly beats cramming 8.",
        },
        {
          issue: "Need script tailored to different buyer personas",
          fix: "Keep Product text untouched and rerun twice changing only 'Who's watching?' (for example: Marketing Directors vs Frontend Engineers).",
        },
        {
          issue: "Forgot to clear prefilled Marvedge example text",
          fix: "Click Clear example directly next to the Generate button to reset fields immediately before pasting your own product details.",
        },
      ],
    },
    privacy: {
      heading: "Unlaunched features stay private cleanly",
      paragraphs: [
        "Inputs travel over HTTPS for one-shot generation with state persistence disabled. Tool never probes private staging links; only details typed explicitly enter the prompt.",
        "Adapt, record, voice, and publish finished scripts freely across landing pages and sales teams.",
      ],
    },
  },
};
