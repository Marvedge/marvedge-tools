export type ToolFaq = {
  q: string;
  a: string;
};

export const toolFaqs: Record<string, ToolFaq[]> = {
  "mp4-to-gif": [
    {
      q: "Does my MP4 video upload to any remote server during conversion?",
      a: "No. The entire conversion process runs locally in your web browser using HTML5 Canvas and the gifenc library. Your video frames never leave your device, ensuring privacy for proprietary screen recordings and confidential clips.",
    },
    {
      q: "What frame rate (FPS) should I select for my GIF?",
      a: "For technical documentation, bug reports, and software UI demos, 15 to 20 FPS provides the ideal balance between smooth animation and lightweight file size. For high-speed motion, social media memes, or marketing teasers, 24 to 30 FPS gives maximum fluidity.",
    },
    {
      q: "Why is the generated GIF sometimes larger in file size than the source MP4?",
      a: "MP4 uses modern temporal compression algorithms (H.264/H.265) that only store changes between frames. The legacy GIF format stores 256-color uncompressed or LZW-compressed raster frames. Trimming down to the exact 2 to 5 seconds needed and reducing the resolution width to 600px–800px ensures compact GIF sizes.",
    },
    {
      q: "Can I trim precise start and end points of the video?",
      a: "Yes. Enter exact numeric Start and End seconds (with 0.1-second precision) next to the preview player to convert only the specific section you need (up to 20 seconds).",
    },
    {
      q: "How does color palette quantization work?",
      a: "GIF files are limited to a 256-color palette. Our engine analyzes the color distribution across all frames in your video and generates a custom optimized palette with dithering to prevent color banding and preserve UI fidelity.",
    },
    {
      q: "Does the GIF format support audio playback?",
      a: "No. The GIF specification (GIF89a) does not support audio tracks. If you require synchronized sound, consider keeping the file as an MP4 or sharing it via the Marvedge interactive player.",
    },
    {
      q: "Can I convert videos recorded on iPhone (HEVC/H.265 MOV)?",
      a: "Yes, as long as your modern web browser (Chrome, Edge, Safari) has native hardware decoding support for HEVC containers. For widest compatibility, standard MP4 with H.264 video streams is recommended.",
    },
    {
      q: "What are the recommended GIF file size limits for Slack, GitHub, and Jira?",
      a: "GitHub comments and issues cap animated GIFs at 10MB (under 5MB recommended). Slack displays GIFs inline best when under 8MB. Jira and Confluence work reliably with attachments under 10MB.",
    },
    {
      q: "Can I set the GIF to loop infinitely or only play once?",
      a: "By default, converted GIFs loop indefinitely (Netscape 2.0 loop extension = 0), which is standard for UI walkthroughs and documentation embeds.",
    },
    {
      q: "Can I adjust the export dimensions of the GIF?",
      a: "Yes. You can scale down resolution (e.g. 1080p source down to 640px, 800px, or custom width) while automatically maintaining the original aspect ratio.",
    },
  ],

  "image-compressor": [
    {
      q: "Which image formats can I compress with this tool?",
      a: "You can compress JPG, PNG, and modern WebP files directly in your browser with instant before-and-after side-by-side previews.",
    },
    {
      q: "Does compressing an image reduce its pixel dimensions?",
      a: "No. Compression optimizes the internal color encoding, Huffman tables, and discrete cosine transform matrices without altering the pixel width or height unless you explicitly resize it.",
    },
    {
      q: "How much file size reduction should I expect?",
      a: "Most digital camera photos and raw high-res screenshots drop between 60% and 85% in file size with zero perceptible difference in visual clarity at standard 70%–80% quality settings.",
    },
    {
      q: "Are my photos uploaded to a third-party server?",
      a: "Never. All compression calculations are performed entirely in your browser using local canvas decoding and encoding pipelines. Your files never leave your device.",
    },
    {
      q: "Can I compress multiple images simultaneously in batches?",
      a: "Yes. You can drag and drop dozens of files at once. The compressor batches through them multi-threaded, displays total kilobytes saved, and lets you download individual files or a merged bundle.",
    },
    {
      q: "Does the compressor strip private EXIF camera and GPS metadata?",
      a: "Yes. Re-encoding via the browser canvas strips hidden EXIF metadata, including GPS coordinates, camera serial numbers, and exposure parameters, for privacy.",
    },
    {
      q: "Does it preserve transparency for PNG files?",
      a: "Yes. When compressing to PNG or converting to WebP, alpha channel transparency is preserved completely without adding ugly black or white matte borders.",
    },
    {
      q: "What quality setting is recommended for web hero images?",
      a: "A quality setting between 72% and 80% is the industry standard for production websites. It yields lightweight assets that load in milliseconds while retaining crisp edges on 4K Retina displays.",
    },
    {
      q: "Why is WebP export smaller than standard JPG?",
      a: "WebP uses predictive intra-frame coding derived from the VP8 video standard, achieving roughly 30% greater compression efficiency compared to traditional JPEG at equivalent visual quality.",
    },
    {
      q: "Is there any limit on file upload size?",
      a: "Because processing happens locally within your browser's RAM, there are no arbitrary upload caps or subscription paywalls. You can easily compress 50MB+ raw camera files.",
    },
  ],

  "qr-code-generator": [
    {
      q: "What data types can I encode into the QR code?",
      a: "You can encode website URLs, plain text notes, Wi-Fi network credentials (SSID + password with automatic connect syntax), email addresses, phone numbers, and vCard contact details.",
    },
    {
      q: "Are these QR codes static or dynamic?",
      a: "These QR codes are 100% static and permanent. The encoded data is written directly into the matrix modules. They never route through a third-party redirect server and will never expire.",
    },
    {
      q: "Can I customize the colors and corner eye styles?",
      a: "Yes. You can customize the foreground ink color (pure black, deep slate blue, or brand accents) and background substrate, as well as corner radiuses and framing styles.",
    },
    {
      q: "What error correction level should I pick?",
      a: "We support Level L (7%), Level M (15%), Level Q (25%), and Level H (30%). If you plan to print small stickers or place a central logo inside the code, Level H or Q is recommended to ensure scannability even when partially obstructed.",
    },
    {
      q: "How does the physical print sheet layout work?",
      a: "Our print engine arranges your QR codes into real-world millimeter dimensions (e.g. 25mm, 35mm, 50mm) across standard paper formats (A4, A5, A6, US Letter) with adjustable margins and cutting lines.",
    },
    {
      q: "Should I export as PNG or vector SVG for professional printing?",
      a: "For professional printing, posters, merchandise, and signage, SVG (Scalable Vector Graphics) is recommended because it scales infinitely without pixelation. PNG is best for digital screens and emails.",
    },
    {
      q: "How dense can the text or URL be before scanners struggle?",
      a: "Standard smartphone cameras comfortably read up to 100–150 characters. For best reliability on small physical prints, use short, clean URLs or pair with our built-in link shortener.",
    },
    {
      q: "How does the Wi-Fi QR code work on smartphones?",
      a: "When an iOS or Android device scans the generated Wi-Fi code, the OS displays a prompt: 'Join network [SSID]?'. Tapping it connects the phone automatically without manual password entry.",
    },
    {
      q: "Can I print multiple identical copies on a single page?",
      a: "Yes. The print sheet builder lets you specify the number of grid rows and columns so you can print 20, 30, or 50 labels on a single sheet of paper with one click.",
    },
    {
      q: "Can I add a custom text caption below the QR code?",
      a: "Yes. You can add brand labels, table numbers, or call-to-action text (e.g., 'Scan to view menu' or 'Scan to connect') beneath each QR code on your print sheets.",
    },
  ],

  "video-compressor": [
    {
      q: "How does in-browser video compression work without servers?",
      a: "The tool uses your browser's built-in WebCodecs video encoder. It re-encodes the video locally to a smaller target size and resolution without downloading heavy external libraries or uploading files to a server. Older browsers without WebCodecs video encoding fall back to real-time recording.",
    },
    {
      q: "What is target-size guidance?",
      a: "You pick a target (75%, 50% or 25% of the original, or 25 MB or 50 MB). The tool works out the video bitrate from your clip's duration, encodes, measures the result and re-encodes up to 4 times until the file lands between 90% and 100% of the target.",
    },
    {
      q: "Will compressing a video make it look blurry or washed out?",
      a: "Not when configured sensibly. If the target is too small for the chosen resolution, the tool lowers the resolution instead of starving every frame, which keeps UI text crisp. For very small targets, pick 720p or 480p yourself.",
    },
    {
      q: "Can I downscale video resolution (e.g., 4K or 1080p to 720p)?",
      a: "Yes. Downscaling from 1080p to 720p reduces total pixel count by more than 55%, producing dramatic file savings with minimal noticeable difference on laptop and mobile screens.",
    },
    {
      q: "Does compressing video alter or desync the audio track?",
      a: "No. The audio track is re-encoded alongside the video (Opus in WebM, AAC in MP4) and stays in sync. Part of the target size is set aside for audio.",
    },
    {
      q: "Which video containers are supported?",
      a: "You can compress standard MP4, WebM, and MOV files up to 100 MB. Output is WebM (VP9) by default, or MP4 (H.264) when your browser can encode it.",
    },
    {
      q: "Why does compressing large videos take several seconds?",
      a: "Video encoding requires evaluating millions of pixel blocks per second. Speed depends directly on your computer's CPU and GPU threads, but you save all the time normally wasted uploading hundreds of megabytes.",
    },
    {
      q: "Can I preview the compressed output before saving it?",
      a: "Yes. An integrated HTML5 video player provides instant playback of the compressed stream alongside exact before-and-after file size telemetry.",
    },
    {
      q: "Is there any watermark stamped on my compressed video?",
      a: "Never. Your output is 100% clean, unbranded, and ready for commercial client delivery or company presentations.",
    },
    {
      q: "Can I compress screen recordings made on Mac or Windows?",
      a: "Yes. Screen recordings made with QuickTime, Windows Game Bar, OBS, or browser screen capture are fully supported.",
    },
  ],

  "gif-compressor": [
    {
      q: "What techniques does this tool use to compress GIFs?",
      a: "It combines delta frame optimization (dropping pixels that don't change between frames), adaptive palette quantization (reducing from 256 to 128 or 64 colors), and optional frame rate thinning.",
    },
    {
      q: "What is delta frame optimization in GIFs?",
      a: "In software demos, large areas of the screen (like navigation bars or backdrops) remain completely static. Delta optimization replaces those redundant background pixels with transparency, drastically reducing file size.",
    },
    {
      q: "How much file size reduction can I expect from palette reduction?",
      a: "Dropping an animated GIF from 256 colors to 128 colors typically shaves 20% to 35% off the file size with virtually indistinguishable visual variance on flat software interfaces.",
    },
    {
      q: "Can I thin the frame rate (e.g., 30 FPS to 15 FPS)?",
      a: "Yes. The frame reduction slider lets you drop every second frame while automatically doubling frame delay, cutting total frames by 50% without speeding up animation playback.",
    },
    {
      q: "Will compressing a GIF break its infinite loop playback?",
      a: "No. The Netscape 2.0 application extension header stays intact, so your compressed GIF continues to loop across browsers and social feeds.",
    },
    {
      q: "Why are GIFs so much heavier than MP4 videos?",
      a: "GIF was designed in 1989 for static images and simple banners. It lacks modern inter-frame motion vectors and macroblocks. Our compressor extracts every byte of compression possible within the GIF specification.",
    },
    {
      q: "Is transparency preserved when compressing animated GIFs?",
      a: "Yes. Transparent pixels are mapped to index 0 of the color table and preserved across all animation frames.",
    },
    {
      q: "What is the recommended GIF size for email marketing newsletters?",
      a: "Email clients like Outlook and Gmail perform best with animated GIFs under 2MB to 3MB to prevent slow loading on mobile data connections.",
    },
    {
      q: "Does this compressor work entirely on client-side browser memory?",
      a: "Yes. No GIF frames are uploaded to external APIs. All decompression, color mapping, and encoding run locally in your browser.",
    },
    {
      q: "How does the live before-and-after comparison work?",
      a: "The tool displays synchronized side-by-side player viewports along with exact byte counts and percentage savings so you can verify visual sharpness before downloading.",
    },
  ],

  "image-resizer": [
    {
      q: "Can I resize images to exact pixel dimensions (width × height)?",
      a: "Yes. You can specify exact pixel values or use percentage scaling while optionally locking the aspect ratio to prevent distortion.",
    },
    {
      q: "What presets are included for social media platforms?",
      a: "We include instant one-click dimension presets for Instagram (Square 1080×1080, Portrait 1080×1350, Story 1080×1920), YouTube (Thumbnails 1280×720), Twitter/X (Header 1500×500, Post 1200×675), and LinkedIn (Banner 1584×396).",
    },
    {
      q: "What is the target file size (KB) limit feature?",
      a: "Many official portals (visa applications, passport forms, job boards, university admissions) require images under strict caps (e.g. 'Must be under 200KB' or 'Under 50KB'). Our iterative optimizer automatically tunes quality until the file lands precisely beneath your limit.",
    },
    {
      q: "Does resizing an image degrade its quality?",
      a: "Downscaling actually increases pixel density and apparent sharpness. Upscaling smaller images beyond their native resolution will cause softening, but our high-order bicubic filter minimizes pixelation.",
    },
    {
      q: "Can I crop images using visual drag handles?",
      a: "Yes. You can drag and position the interactive bounding box to crop focal areas, center portraits, or clip unwanted borders.",
    },
    {
      q: "Will resizing a transparent PNG add a black background?",
      a: "No. The alpha channel is preserved with full 8-bit transparency across all PNG and WebP exports.",
    },
    {
      q: "Can I resize multiple images at once?",
      a: "Yes. Batch mode applies your chosen dimensions, preset, or target file size across all dropped images simultaneously.",
    },
    {
      q: "Which file formats are supported for resizing?",
      a: "You can upload JPG, PNG, WebP, SVG, and BMP files.",
    },
    {
      q: "Are print dimensions like inches, centimeters, and 300 DPI supported?",
      a: "Yes. The document presets include standard A4, A5, and US Letter sizes calculated at 300 DPI for crisp physical printing.",
    },
    {
      q: "Is any image data uploaded to a server during resizing?",
      a: "None. All canvas transformations and file downloads are executed locally in browser memory.",
    },
  ],

  "image-format-converter": [
    {
      q: "Which image format conversions are supported?",
      a: "You can convert JPG, PNG, WebP, and static SVG files to PNG, JPG, or WebP in single uploads or multi-file batches.",
    },
    {
      q: "When should I convert PNG to WebP?",
      a: "WebP is the modern web standard supported by 97%+ of all browsers. Converting PNG to WebP typically reduces file size by 25%–35% while preserving full alpha transparency and sharp vector-like text.",
    },
    {
      q: "What happens to transparent backgrounds when converting PNG to JPG?",
      a: "JPEG does not support transparency. When converting a transparent PNG to JPG, transparent areas are cleanly filled with a pure white background by default.",
    },
    {
      q: "Can I convert dozens of files at once and download a single ZIP?",
      a: "Yes. You can drop an entire folder of mixed images, select your target output format, and download all converted files packaged in a single ZIP archive.",
    },
    {
      q: "Is there any quality loss when converting JPG to PNG?",
      a: "Converting from lossy JPG to lossless PNG does not degrade quality further; however, it will not restore data previously lost during the initial JPEG compression.",
    },
    {
      q: "Does this converter run offline without an internet connection?",
      a: "Yes. Once the page is loaded in your browser, the converter operates completely offline using HTML5 Canvas APIs.",
    },
    {
      q: "Are color profiles (such as sRGB and Display P3) preserved?",
      a: "Yes. The browser canvas accurately converts color values to the standard sRGB web color space for consistent rendering across all devices.",
    },
    {
      q: "Can I convert SVG vector files to raster PNG or JPG?",
      a: "Yes. Dropping an SVG renders it at native scale into the canvas and exports it as a high-resolution raster PNG or JPG.",
    },
    {
      q: "What is the maximum number of images I can convert simultaneously?",
      a: "There is no hard software cap. You can comfortably batch 50 to 100 images depending on your computer's available RAM.",
    },
    {
      q: "Does this tool retain original file names?",
      a: "Yes. Converted files retain their original base name with the new format extension appended (e.g. `screenshot.png` becomes `screenshot.webp`).",
    },
  ],

  "pdf-merger": [
    {
      q: "How do I merge multiple PDF files into one?",
      a: "Drop your PDF files onto the workspace, drag the visual document tiles into your preferred sequence, and click 'Merge PDFs' to download a unified document.",
    },
    {
      q: "Can I reorder individual pages within a single PDF document?",
      a: "Yes. The page manager shows visual thumbnail tiles of every page, allowing you to drag and drop individual pages into any order.",
    },
    {
      q: "Can I split a PDF or extract specific page ranges?",
      a: "Yes. You can specify page ranges (e.g. '1-3, 5, 8-12') to extract only the necessary pages into a separate, clean PDF.",
    },
    {
      q: "Are my confidential contracts and financial documents safe?",
      a: "Completely safe. Unlike online PDF websites that upload your files to remote servers, our tool uses `pdf-lib` compiled directly into client-side JavaScript. Your files never leave your browser sandbox.",
    },
    {
      q: "Are embedded vector fonts, bookmarks, and links preserved?",
      a: "Yes. Document font definitions, vector paths, and internal page structures are preserved with pristine fidelity during the merge process.",
    },
    {
      q: "Is there a page limit or file size cap?",
      a: "There are no arbitrary software limits. You can merge PDFs with hundreds of pages directly on your machine.",
    },
    {
      q: "Can I delete unwanted blank pages before exporting?",
      a: "Yes. Hover over any page thumbnail and click the trash icon to delete that page before generating your merged document.",
    },
    {
      q: "Can I rotate upside-down or sideways pages?",
      a: "Yes. You can rotate individual pages by 90°, 180°, or 270° clockwise to ensure all pages orient correctly in the final document.",
    },
    {
      q: "Does this tool require Adobe Acrobat or local software installation?",
      a: "No software or plugins are required. Everything runs natively in Google Chrome, Safari, Firefox, or Microsoft Edge.",
    },
    {
      q: "How fast is client-side PDF merging?",
      a: "Because there is zero network upload and download overhead, merging multiple multi-megabyte PDFs takes only a few hundred milliseconds.",
    },
  ],

  "favicon-generator": [
    {
      q: "What icon files are included in the generated favicon package?",
      a: "The package includes `favicon.ico` (multi-resolution 16×16, 32×32, 48×48), `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png` (180×180), and `android-chrome-192x192.png` and `512x512.png` along with a ready-to-use `site.webmanifest`.",
    },
    {
      q: "How does the live browser-tab preview work?",
      a: "The interactive simulator renders your uploaded icon inside a simulated browser tab, bookmark bar, and mobile home screen so you can verify legibility at 16×16 pixels before deploying.",
    },
    {
      q: "What source image format and resolution should I upload?",
      a: "Upload a high-resolution square logo (at least 512×512 pixels) in PNG or SVG format with a transparent background for optimal downsampling sharpness.",
    },
    {
      q: "Can I crop and center non-square logos?",
      a: "Yes. The built-in cropper allows you to position and zoom your brand mark inside the square canvas boundary.",
    },
    {
      q: "How do I install the generated favicons into my website?",
      a: "Extract the downloaded ZIP into your website's root or `/public` folder, and copy the provided 4 lines of HTML `<link>` tags directly into your document `<head>`.",
    },
    {
      q: "Why do I need both `.ico` and `.png` favicons?",
      a: "Modern browsers prefer crisp 32×32 PNG favicons, while legacy browsers, enterprise intranet software, and RSS readers still expect a root `favicon.ico` file.",
    },
    {
      q: "Will the favicon render crisply on Apple Retina displays?",
      a: "Yes. High-DPI screens use the included `favicon-32x32.png` or `apple-touch-icon.png` at double pixel density for razor-sharp display.",
    },
    {
      q: "Should I use a transparent background or solid background?",
      a: "Transparent backgrounds integrate naturally with browser tabs across both light and dark mode. For mobile Apple Touch Icons, iOS automatically fills transparency with black, so a solid brand background is provided.",
    },
    {
      q: "Is there any subscription fee or watermark on the icons?",
      a: "No. The entire icon bundle is 100% free and open for personal and commercial usage with zero watermarks.",
    },
    {
      q: "Are the icons processed privately on my machine?",
      a: "Yes. Canvas downsampling and PNG/ICO byte generation execute entirely in your local browser runtime.",
    },
  ],

  "video-aspect-ratio": [
    {
      q: "How do I convert a 16:9 widescreen video to 9:16 vertical?",
      a: "Drop your widescreen video, select the 9:16 preset, and choose between Smart Center Crop or Intelligent Blur Fill. The video re-renders directly in browser memory.",
    },
    {
      q: "What is the difference between Smart Crop and Blur Fill?",
      a: "Smart Crop fills the entire vertical screen by focusing on the center subject and trimming the left and right wings. Blur Fill preserves your full 16:9 landscape video in the center while placing a blurred, expanded reflection of the video in the top and bottom letterbox bars.",
    },
    {
      q: "Which social media platforms require 9:16 vertical video?",
      a: "TikTok, Instagram Reels, YouTube Shorts, and Facebook Stories all require 9:16 vertical framing for full-screen immersive display.",
    },
    {
      q: "Can I convert video to 1:1 square format?",
      a: "Yes. The 1:1 square preset is ideal for LinkedIn desktop feeds, Instagram carousel posts, and X (Twitter) cards.",
    },
    {
      q: "Will reframing alter video resolution or audio sync?",
      a: "No. The exported video preserves full frame rates (30/60fps) and maintains exact millisecond audio-video synchronization.",
    },
    {
      q: "Does this reframer run on my computer's GPU?",
      a: "Yes. Canvas rendering utilizes hardware acceleration directly on your local GPU for rapid video frame processing.",
    },
    {
      q: "Can I adjust the crop box position manually?",
      a: "Yes. You can slide the horizontal focal offset to keep off-center speakers or software panels in frame throughout the video.",
    },
    {
      q: "What video formats are supported?",
      a: "You can reframe MP4, WebM, and MOV video recordings.",
    },
    {
      q: "How fast is the rendering process for a 60-second video?",
      a: "Because no upload or download network transfer is required, rendering is typically completed in 5 to 15 seconds depending on your device processor.",
    },
    {
      q: "Is my video uploaded to any cloud storage?",
      a: "No. The video stream never leaves your browser sandbox.",
    },
  ],

  "link-shortener": [
    {
      q: "How does this link shortener work?",
      a: "It generates clean short links under marvedge.com/go/[slug] that redirect visitors to your destination URL while keeping long tracking parameters tidy.",
    },
    {
      q: "How does the link expiration feature work?",
      a: "You can set links to expire automatically after 1 hour, 24 hours, 7 days, 30 days, or on a specific calendar date. Once expired, the link safely disables itself and ceases redirection.",
    },
    {
      q: "Can I password-protect sensitive short links?",
      a: "Yes. When password protection is enabled, visitors are prompted for a clean security passcode before being redirected to the destination URL, ideal for pre-release demos and investor decks.",
    },
    {
      q: "Are URL query parameters and UTM tracking tags preserved?",
      a: "Yes. All query strings (e.g. `?utm_source=twitter&utm_medium=demo`) are preserved and passed through to the final landing page.",
    },
    {
      q: "Can I customize the slug name of my short link?",
      a: "Yes. You can choose a custom branded slug (e.g. `demo-tour` or `summer-sale`) rather than random gibberish characters.",
    },
    {
      q: "How do short link redirects work?",
      a: "Redirects forward visitors directly to the destination URL with no interstitial ads, countdown timers, or splash screens.",
    },
    {
      q: "Can I generate a QR code for my shortened link?",
      a: "Yes. Every short link includes a one-click button to generate a matching scannable QR code for print and offline marketing.",
    },
    {
      q: "Can I edit a link after creating it?",
      a: "No. To maintain security and prevent link hijacking, destination targets are locked upon creation. You can set an automatic expiration window (such as 1 hour, 24 hours, 7 days, 30 days, or a custom date) or create a new short link whenever your destination URL changes.",
    },
    {
      q: "Are short links protected against abuse?",
      a: "Yes. Destination links must use valid web protocols (HTTP/HTTPS) and redirect endpoints enforce rate limits to guard against automated abuse.",
    },
    {
      q: "Is there a limit on how many links I can create?",
      a: "Link creation is free with fair-use rate limits (up to 5 links per minute and 10 per hour per IP) to prevent automated abuse.",
    },
  ],

  "video-summarizer": [
    {
      q: "How does the AI Video and Media Summarizer work?",
      a: "Paste a video transcript, import a .txt/.srt/.vtt/.md file, or upload an audio/video recording (up to 24 MiB direct, or up to 250 MiB with optional in-browser 16 kHz mono WAV extraction). The server AI gateway extracts a two-sentence TL;DR, 5–8 key points, grounded chapters when timestamps exist, and action items when present.",
    },
    {
      q: "Can I paste a transcript from YouTube, Zoom, or Google Meet?",
      a: "Yes. You can paste raw transcripts with or without timestamps from YouTube's Show transcript panel, Zoom, Loom, Google Meet, or Microsoft Teams, or import .srt and .vtt subtitle files directly.",
    },
    {
      q: "How does chapter and timestamp generation work?",
      a: "Chapters are strictly anchored to verified timestamps present in your pasted/imported transcript or returned as provider segments (such as OpenAI Whisper verbose_json). When timestamps are absent or a transcription provider returns untimed text, Marvedge omits the Chapters section rather than inventing times.",
    },
    {
      q: "What languages can the summarizer process?",
      a: "Multilingual transcripts and audio supported by your configured AI gateway provider (such as OpenAI or Gemini) can be transcribed and summarized in their source language.",
    },
    {
      q: "Does it identify actionable decisions and tasks?",
      a: "Yes. When decisions, owners, or follow-up tasks appear in the transcript (especially in Meeting Action Items mode), the summary includes a dedicated Action Items & Decisions list.",
    },
    {
      q: "What output formats and presets are available?",
      a: "Choose among General Summary, Executive Brief, Lecture Notes, Meeting Action Items, or Clips & Show Notes, plus an optional Separate Speaker attribution toggle.",
    },
    {
      q: "How is transcript and media privacy handled?",
      a: "Media validation and optional WAV extraction happen in your browser, while transcription and summarization run server-side through the Marvedge AI Gateway without storing transcript text or audio inside gateway usage logs. Data handling by the upstream model depends on the configured provider (OpenAI, Gemini, or Lovable Gateway).",
    },
    {
      q: "What is the maximum transcript length supported?",
      a: "Up to 120,000 characters total. Transcripts up to 36,000 characters summarize in a single pass; transcripts from 36,001 to 120,000 characters are split cleanly on line/sentence boundaries and processed via sequential map-reduce (up to 4 chunks plus 1 consolidation call) with partial-failure retry recovery.",
    },
    {
      q: "Can I copy the summary directly to Notion or export Markdown?",
      a: "Yes. Copy formatted Markdown with one click or download a ready-to-share `video-summary.md` file.",
    },
    {
      q: "Does this tool accept raw audio or video files directly?",
      a: "Yes. Switch to the Audio / Video Upload tab to transcribe MP3, WAV, OGG, FLAC, AAC, M4A, MP4, WebM, or MOV recordings (up to 24 MiB direct upload, or up to 250 MiB with browser audio extraction into a <= 24 MiB WAV), edit the transcript if needed, and summarize through the same shared pipeline.",
    },
  ],

  "subtitle-generator": [
    {
      q: "How does automated speech transcription work?",
      a: "Audio is sent securely to an AI transcription provider, which converts speech into text with punctuation and capitalization. Marvedge then maps the transcript into timed subtitle cues that you can review and adjust in the editor.",
    },
    {
      q: "Can I export subtitles in both SRT and VTT formats?",
      a: "Yes. You can download industry-standard SubRip (`.srt`) files for YouTube, Premiere, and Final Cut, or WebVTT (`.vtt`) files for HTML5 `<track>` video elements.",
    },
    {
      q: "Can I manually edit words and timestamps in the editor?",
      a: "Yes. Because cue timestamps are estimated proportionally across media duration, the interactive editor lets you nudge start and end times with 0.1-second precision and edit any misheard words before exporting.",
    },
    {
      q: "Why are subtitles essential for social video engagement?",
      a: "Over 85% of social media feeds (LinkedIn, Instagram, TikTok, Facebook) play video muted by default. Captioned videos capture up to 80% more view time and significantly higher click-through rates.",
    },
    {
      q: "Does the model support multiple languages and accents?",
      a: "Yes. It supports transcription across 50+ languages with advanced resilience to background room noise, crosstalk, and regional accents.",
    },
    {
      q: "Can I adjust character length per subtitle line?",
      a: "Subtitle lines are automatically grouped into concise, readable phrases of approximately 9 words. You can edit any cue's text or adjust timing directly in the editor before exporting.",
    },
    {
      q: "Can I burn hardcoded subtitles directly into my video?",
      a: "No. The tool exports standard sidecar `.srt` and `.vtt` caption files rather than re-encoding burned-in pixels onto your video. You can import these caption files into YouTube, LinkedIn, Premiere, or HTML5 video tags.",
    },
    {
      q: "How do I upload the generated SRT to YouTube?",
      a: "In YouTube Studio, open your video's 'Subtitles' tab, click 'Add Language', select 'Upload File', and choose your exported `.srt` file with timing.",
    },
    {
      q: "Is speech transcription processed securely?",
      a: "Yes. Audio is transmitted via encrypted channels to our transcription provider, processed ephemerally without persistent storage, and never used to train public models.",
    },
    {
      q: "How long does it take to transcribe a 2-minute video?",
      a: "Transcription typically takes between 3 and 8 seconds for a standard 2-minute clip.",
    },
  ],

  "youtube-title-generator": [
    {
      q: "How does the AI generate high-CTR YouTube titles?",
      a: "The model is trained on top-performing viral video architectures across education, tech, business, and storytelling. It generates titles that balance strong curiosity hooks with search intent without devolving into deceptive clickbait.",
    },
    {
      q: "What inputs can I provide to generate titles?",
      a: "You can provide a raw topic (e.g. 'How to build interactive product demos'), a rough bulleted outline, or paste a video script/transcript.",
    },
    {
      q: "What is the Hook Score percentage?",
      a: "The Hook Score evaluates character length (under 60 characters to prevent truncation on mobile), emotional valence, keyword prominence, and curiosity gap to predict click-through probability.",
    },
    {
      q: "Does it generate full YouTube video descriptions with timestamps?",
      a: "Yes. In addition to titles, it generates a complete SEO-optimized description box with an engaging summary paragraph, social links placeholders, and chapter timestamp slots.",
    },
    {
      q: "Can I choose different editorial angles or tones?",
      a: "Yes. It provides multiple distinct title angles: Instructional ('How to...'), Storytelling ('I Tried... for 30 Days'), Contrarian ('Why Nobody Needs...'), and Data-Backed ('The Science of...').",
    },
    {
      q: "Does it include YouTube hashtag and tag suggestions?",
      a: "Yes. It suggests relevant high-volume search tags and hashtags aligned with YouTube's current discovery algorithm.",
    },
    {
      q: "How many title options are generated per request?",
      a: "Each generation provides 10 to 15 distinct, ranked title candidates so you have ample options for thumbnail pairing and A/B testing.",
    },
    {
      q: "How do titles optimize for both YouTube Search and Suggested Videos?",
      a: "Search titles prioritize exact user query phrases, while Suggested Video titles emphasize strong narrative curiosity gaps. The tool outputs a balanced mix of both strategies.",
    },
    {
      q: "Can I generate titles for non-English videos?",
      a: "Yes. The AI generates culturally fluent titles and hooks across all major international languages.",
    },
    {
      q: "Can I use these titles for TikTok, Reels, or blog headlines?",
      a: "Yes. Strong curiosity and how-to opening formulas translate directly to TikTok hooks, podcast titles, Substack subject lines, and LinkedIn openers.",
    },
  ],

  "content-repurposer": [
    {
      q: "How does the AI Content Repurposer work?",
      a: "It takes long-form text, such as blog articles, release notes, or podcast transcripts, and converts the points into platform-ready drafts for LinkedIn, X/Twitter, Instagram, and email.",
    },
    {
      q: "Why shouldn't I just copy and paste the same text across platforms?",
      a: "Each platform has distinct cultural and formatting expectations. LinkedIn favors conversational spacing, personal professional reflections, and clean takeaway bullets. Twitter/X requires sharp, punchy thread hooks with tight character limits. Newsletters require personal narrative framing.",
    },
    {
      q: "What formats does the tool generate from a single input?",
      a: "From a single post, it outputs: 1) A formatted LinkedIn post with hook and hashtags, 2) A 5-to-7 tweet Twitter/X thread, 3) An email newsletter digest segment, and 4) Short punchy quote bites for carousel graphics.",
    },
    {
      q: "Can I repurpose video or audio transcripts?",
      a: "Yes. Paste any raw transcript from a recorded webinar, interview, or tutorial. The AI filters out verbal filler and structures the core insights into clean written prose.",
    },
    {
      q: "Can I specify my brand voice or tone of voice?",
      a: "Yes. You can select between Founder/Editorial, Casual & Playful, Concise & Direct, or Deep-Dive Technical tones.",
    },
    {
      q: "Does it format Twitter/X threads with numbered steps?",
      a: "Yes. Threads are generated with engaging opening hooks, numbered 1/N tweets, and concluding summary CTAs formatted within standard 280-character limits.",
    },
    {
      q: "Can I edit and tweak the generated copy before copying?",
      a: "Yes. Every platform tab features an editable text canvas with one-click 'Copy to Clipboard' buttons.",
    },
    {
      q: "How much time does this save marketing and growth teams?",
      a: "Teams report reducing content distribution workflows from 2–3 hours per article down to under 5 minutes.",
    },
    {
      q: "Is my original content kept private and secure?",
      a: "Yes. Submissions are processed through private, zero-retention enterprise AI endpoints and never retained.",
    },
    {
      q: "Can I repurpose content into different languages?",
      a: "Yes. You can paste an English article and request output formatted in Spanish, German, French, or Japanese for global audiences.",
    },
  ],

  "product-description-generator": [
    {
      q: "How does this generator differ from generic AI text writers?",
      a: "Generic tools write hollow marketing fluff. Our generator is calibrated specifically on high-converting eCommerce and SaaS frameworks (Features → Benefits → Outcomes), emphasizing concrete value and sensory clarity.",
    },
    {
      q: "What inputs should I provide for best results?",
      a: "Upload a product photo (PNG, JPG, or WebP up to 2 MB) and/or enter factual materials, dimensions, and key benefits in the Description field (up to 2,048 characters), then pick your Writing tone and Ideal customer.",
    },
    {
      q: "Can I format copy for different channels like ecommerce listings or social ads?",
      a: "Yes. Use the Write dropdown to pick 1 paragraph, 2 paragraphs, Bullet points, Full Ecommerce Listing, or Social Ad Copy.",
    },
    {
      q: "Does it incorporate SEO keywords naturally?",
      a: "Yes. Include key product terms inside your Description notes, and the generator weaves them naturally into the headline, overview, and benefit bullets without stuffing.",
    },
    {
      q: "What tone variants can I generate?",
      a: "Choose from 16 built-in tones including Formal, Friendly, Casual, Professional, Confident, Vivid, Luxury, Direct, and Persuasive — or enter a Custom tone (up to 80 characters).",
    },
    {
      q: "Does it generate scannable bullet points for shoppers?",
      a: "Yes. Each generated variant includes a headline, overview paragraph, and skimmable Key Benefits & Features bullets (4 in the sample layout).",
    },
    {
      q: "Can I generate descriptions for physical goods as well as digital software?",
      a: "Yes. It handles physical hardware, consumer goods, digital subscriptions, SaaS tools, and digital downloads equally well.",
    },
    {
      q: "Can I compare multiple variations and export them?",
      a: "Yes. Generate 1, 2, or 3 variants in one run, copy individual sections or the full listing, and export all variants as a Markdown (`.md`) file.",
    },
    {
      q: "Can I generate descriptions in multiple languages?",
      a: "Yes. Choose from 9 languages: English, Spanish, French, German, Japanese, Chinese, Italian, Portuguese, and Hindi.",
    },
    {
      q: "How does benefit-led copy increase conversion rates?",
      a: "Shoppers buy outcomes rather than raw specs. Showing clearly how your product solves a concrete problem or saves time improves page clarity and conversions.",
    },
  ],

  "screenshot-to-guide": [
    {
      q: "How does the AI turn screenshots into step-by-step guides?",
      a: "Our computer vision model inspects your uploaded UI screenshots, detects active buttons, menus, and workflow states, and generates numbered instructional steps explaining exactly what action to take.",
    },
    {
      q: "Can I add brief notes to guide the AI?",
      a: "Yes. Each uploaded screenshot has an optional context note field (up to 200 characters) so you can steer the AI on specific clicks, tabs, or state transitions.",
    },
    {
      q: "What export formats are available for the completed guide?",
      a: "You can export both Standard Operating Procedures (SOP) and step-by-step Tutorials as Markdown (copy or download `.md`, including screenshot references and hotspot coordinates/settings), Rich Text (with screenshot references and hotspot details), standalone HTML (`.html`, with embedded screenshots and responsively positioned hotspot annotations), or printable PDF.",
    },
    {
      q: "Can I rearrange the order of screenshot steps?",
      a: "Yes. Drag and drop the thumbnail cards or use the Left/Right arrow buttons to reorder screenshots before generating your guide; steps follow your exact sequence.",
    },
    {
      q: "Is this suitable for Standard Operating Procedures (SOPs) and employee onboarding?",
      a: "Yes. Operations, IT, and customer support teams use this tool to draft both structured SOP documentation and customer-facing Tutorials in minutes.",
    },
    {
      q: "Are my screenshots stored, and what if they contain private data?",
      a: "Marvedge does not persistently store your screenshots. Images are resized locally in your browser (max 1280px edge) and sent temporarily for AI analysis, so blur or redact API keys, emails, or PII on your device before uploading.",
    },
    {
      q: "How many screenshots can I include in a single guide?",
      a: "You can upload 1 to 10 PNG, JPG, or WebP screenshots per guide.",
    },
    {
      q: "Does it support mobile and tablet screenshots?",
      a: "Yes. It reads desktop web captures, macOS windows, Windows applications, and mobile screenshots up to 10 images per guide.",
    },
    {
      q: "Can I customize the heading and introductory overview?",
      a: "Yes. The guide title, summary overview, optional prerequisites (add, edit, or remove), individual step headings, instructions, optional step tips, interactive hotspot pins/styles, and the verification check are all editable in the browser canvas.",
    },
    {
      q: "How does this compare to traditional manual documentation?",
      a: "Manual screenshot cropping, typing, and formatting often takes 45 to 60 minutes per workflow. Screenshot-to-Guide drafts the ordered steps and annotations in minutes.",
    },
  ],

  "voiceover-generator": [
    {
      q: "How natural do the AI voices sound?",
      a: "Our neural voice synthesis models utilize advanced deep learning to reproduce human breath cadence, subtle micro-intonations, and natural sentence pacing, eliminating robotic TTS artifacts.",
    },
    {
      q: "What voice personas and regional accents are available?",
      a: "Six US English voices are available: Clara (Firm & clear, female), Mason (Bright & engaging; human listening QA approved, MODEL_CARD gender unspecified), Graham (Informative, male), Hannah (Warm & natural, female), Grant (Crisp & resonant; human listening QA approved, MODEL_CARD gender unspecified), and Natalie (Articulate & clear; human listening QA approved, MODEL_CARD gender unspecified). Regional accent filters are not included in this English-first MVP.",
    },
    {
      q: "Can I preview voiceover audio before downloading?",
      a: "Yes. After clicking Generate voiceover, the server-side gateway returns a 24 kHz 16-bit mono WAV file that loads into the inline HTML5 audio player so you can preview playback at 0.75x, 1x, 1.25x, or 1.5x before downloading.",
    },
    {
      q: "In what audio formats can I download my voiceover?",
      a: "You can download your generated voiceover exclusively as an uncompressed 24 kHz, 16-bit mono `.wav` audio file (`voiceover-<voice>.wav`) ready for Premiere, CapCut, DaVinci Resolve, or slide decks. MP3 export is not offered.",
    },
    {
      q: "Can I adjust speech pacing, delivery tone, and pauses?",
      a: "Yes. Choose among four server-applied delivery tone presets (Natural, Energetic, Calm, and Dramatic), use commas, periods, and line breaks for natural pauses, and adjust the client-side Playback speed control (0.75x to 1.5x) for browser preview only without altering synthesis speed.",
    },
    {
      q: "Can I use generated voiceovers for commercial advertising and YouTube monetization?",
      a: "This feature is currently in internal/staging preview pending final legal approval. Individual voice models use Public Domain, CC0, or CC BY 4.0 datasets (Natalie / en_US-kathleen-medium derives from the Hi-Fi Multi-Speaker English TTS Dataset, Reader 92 Cori Samuel, NVIDIA Corporation, OpenSLR 109, Bakhturina et al. Interspeech 2021 arXiv:2104.01497, CC BY 4.0) and are isolated cleanly behind our server gateway.",
    },
    {
      q: "How does the voice engine pronounce technical terms and brand acronyms?",
      a: "The model is trained on modern technology vocabulary (SaaS, API, WebAssembly, SQL, Kubernetes). For unusual brand names, you can provide phonetic spelling (e.g. 'Marv-edge').",
    },
    {
      q: "Is there a script length limit per generation?",
      a: "The maximum script length is 1,000 characters per generation (scripts over 500 characters are automatically split along word boundaries, with a 500-character code-point-safe fallback for unbroken tokens, and stitched into one continuous 24 kHz WAV within our 25s per-take / 55s total server timeout budget).",
    },
    {
      q: "Can I pair this voiceover with the Marvedge Demo Script Generator?",
      a: "Yes. You can generate a tight product demo script with our Demo Script Generator and paste it directly into the Voiceover Generator for instant professional narration.",
    },
    {
      q: "Is my script text stored or shared?",
      a: "Marvedge does not store your script text or generated WAV audio in its application databases, and synthesis responses are served with Cache-Control: no-store. For abuse prevention, PostgreSQL records only salted IP hash rate-limit counters (bucket key, window timestamp, and request count). Scripts are transmitted over HTTPS to /api/voiceover/generate for transient synthesis on the configured speech worker (the default isolated Piper CPU worker synthesizes audio in memory or short-lived temporary files deleted immediately after synthesis, and Marvedge does not use submitted scripts to train models). Standard hosting-platform ingress logs and any optional external speech provider integrations remain governed by their respective infrastructure and API retention policies.",
    },
  ],

  "demo-script-generator": [
    {
      q: "What is the 3-Act Demo Script structure?",
      a: "Our framework follows a proven high-conversion narrative arc: 1) The Hook (pinpointing the user's frustrating pain point in the first 5 seconds), 2) The Solution Walkthrough (demonstrating the exact product workflow), and 3) The Conversion CTA (a clear closing next step).",
    },
    {
      q: "What inputs should I provide to generate a great demo script?",
      a: "Provide your product name, core value proposition, key feature workflow, and target customer profile (e.g. 'Founders who want to build interactive demos without coding').",
    },
    {
      q: "Does the script include visual directions and click cues?",
      a: "Yes. Every line of narration is paired with explicit visual cues (e.g. '[Visual: Zoom into the 9:16 toggle button]' or '[Action: Click Export and highlight timer]').",
    },
    {
      q: "Can I customize the target duration of the demo?",
      a: "Yes. Choose 60 seconds, 2 minutes, or 3 minutes under Length to control pacing, scene count, and total spoken word count.",
    },
    {
      q: "How does the script optimize the opening 5 seconds to prevent viewer bounce?",
      a: "The AI crafts opening lines that address an urgent, high-friction problem immediately rather than wasting time with generic brand logos or musical intros.",
    },
    {
      q: "Can I tailor the script for technical developers vs non-technical executives?",
      a: "Yes. You can select between Technical/Architectural tone (emphasizing APIs, Wasm, and speed) or Executive/Business tone (emphasizing revenue, efficiency, and team output).",
    },
    {
      q: "Does it output narration lines ready for text-to-speech voiceovers?",
      a: "Yes. The dialogue is formatted with short, spoken-word sentences that flow naturally when read aloud or pasted into our AI Voiceover Generator.",
    },
    {
      q: "Can I copy the script or export it to Markdown?",
      a: "Yes. One-click copy gives you clean, formatted Markdown ready for your video editor, recording software, or teleprompter.",
    },
    {
      q: "How does a structured demo script bridge into the Marvedge platform?",
      a: "Once you have a tight narrative script, Marvedge allows you to turn that script into a live, interactive, click-through screen demo that converts visitors into customers automatically.",
    },
    {
      q: "Can I generate multiple hook variations to test with prospects?",
      a: "Yes. Every generation outputs 3 distinct opening hook angles so you can pick the one that resonates best with your audience.",
    },
  ],
};
