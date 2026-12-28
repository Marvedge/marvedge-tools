/**
 * Marvedge Micro-SaaS — Shared Video Core File Prober
 *
 * Extracts video duration, dimensions, aspect ratio, and browser decoding
 * readiness using browser-native HTMLVideoElement APIs with strict timeout
 * protection and guaranteed Object URL cleanup.
 */

import type { VideoMetadata, ProbeOptions } from "./types";
import { validateInputFileSize } from "./memory-guard";

/** Default timeout in milliseconds for reading video metadata */
export const DEFAULT_PROBE_TIMEOUT_MS = 6000;

/**
 * Checks whether the current browser environment can natively decode HEVC/H.265 video.
 * Modern Safari (iOS/macOS) and modern Edge/Chrome (with hardware/OS HEVC support) return true.
 */
export function canBrowserDecodeHevc(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const v = document.createElement("video");
    if (!v || typeof v.canPlayType !== "function") return false;
    const hvc1 = v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
    const hev1 = v.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"');
    const hevcMime = v.canPlayType("video/hevc");
    const quicktimeHevc = v.canPlayType('video/quicktime; codecs="hvc1"');
    return (
      hvc1 === "probably" ||
      hvc1 === "maybe" ||
      hev1 === "probably" ||
      hev1 === "maybe" ||
      hevcMime === "probably" ||
      hevcMime === "maybe" ||
      quicktimeHevc === "probably" ||
      quicktimeHevc === "maybe"
    );
  } catch {
    return false;
  }
}

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  warning?: string;
}

/**
 * Validates whether an uploaded file is a supported video format before attempting
 * browser video decoding. Rejects PDFs, images, documents, audio, and non-video files.
 */
export function validateVideoFile(file: File | Blob): FileValidationResult {
  if (!file || !(file instanceof Blob)) {
    return { valid: false, error: "Invalid input: Expected a valid File or Blob." };
  }

  if (file.size === 0) {
    return { valid: false, error: "The selected file is empty (0 bytes). Please upload a valid MP4 video." };
  }

  const mime = file.type ? file.type.toLowerCase().trim() : "";
  const fileName = "name" in file && typeof file.name === "string" ? file.name.toLowerCase() : "";

  // 1. Explicit check for common non-video extensions (pdf, images, docs, audio, archives)
  const nonVideoExtRegex =
    /\.(pdf|jpe?g|png|gif|webp|svg|bmp|ico|tiff|txt|md|json|csv|zip|tar|gz|exe|docx?|xlsx?|pptx?|mp3|wav|ogg|aac|flac|m4a)$/i;
  if (fileName && nonVideoExtRegex.test(fileName)) {
    return {
      valid: false,
      error: "Unsupported file type. Please upload a valid MP4 video.",
    };
  }

  // 2. Explicit check for non-video MIME types (image, audio, application documents, text)
  if (
    mime.startsWith("image/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("text/") ||
    mime === "application/pdf" ||
    mime === "application/json" ||
    mime === "application/zip" ||
    mime === "application/x-zip-compressed" ||
    mime.includes("officedocument") ||
    mime.includes("msword")
  ) {
    return {
      valid: false,
      error: "Unsupported file type. Please upload a valid MP4 video.",
    };
  }

  // 3. Must have a video MIME type or a recognized video extension
  const videoExtRegex = /\.(mp4|mov|webm|m4v|mkv|ogv|avi)$/i;
  const isVideoMime = mime.startsWith("video/");
  const hasVideoExt = fileName ? videoExtRegex.test(fileName) : false;

  if (!isVideoMime && !hasVideoExt) {
    return {
      valid: false,
      error: "Unsupported file type. Please upload a valid MP4 video.",
    };
  }

  // 4. File size boundary safeguard
  const sizeCheck = validateInputFileSize(file);
  if (!sizeCheck.valid) {
    return {
      valid: false,
      error: sizeCheck.error,
    };
  }

  return { valid: true, warning: sizeCheck.warning };
}

/**
 * Probes an input video file or blob and extracts its essential metadata.
 *
 * Guaranteed resource safety:
 * - Creates a temporary object URL and revokes it immediately when finished, failed, or timed out.
 * - Detaches all DOM event listeners and resets the video element to prevent memory leaks.
 *
 * @param file - Input video File or Blob
 * @param options - Optional configuration (e.g., custom timeout)
 * @returns Promise resolving to a structured VideoMetadata object
 */
export function probeVideo(file: File | Blob, options?: ProbeOptions): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    // 1. Validate File / Blob Input
    if (!file || !(file instanceof Blob)) {
      return reject(new Error("Invalid input: Expected a valid File or Blob."));
    }

    if (file.size === 0) {
      return reject(new Error("The selected file is empty (0 bytes)."));
    }

    const mime = file.type ? file.type.toLowerCase() : "";
    const fileName = "name" in file && typeof file.name === "string" ? file.name.toLowerCase() : "";

    // Early validation for unsupported non-video file types and MIME types
    if (mime.startsWith("image/")) {
      return reject(
        new Error(
          "Unsupported file type: Image files cannot be converted with the MP4 to GIF tool. Please select an MP4, MOV or WebM clip.",
        ),
      );
    }

    if (mime.startsWith("text/") || mime === "application/json") {
      return reject(
        new Error(
          "Unsupported file type: Text documents cannot be converted. Please select an MP4, MOV or WebM clip.",
        ),
      );
    }

    if (mime.startsWith("audio/")) {
      return reject(
        new Error(
          "Unsupported file type: Audio files contain no video track. Please select an MP4, MOV or WebM clip.",
        ),
      );
    }

    const nonVideoExtRegex =
      /\.(jpe?g|png|gif|webp|svg|bmp|ico|tiff|txt|md|json|csv|pdf|zip|tar|gz|exe|docx?|xlsx?)$/i;
    if (fileName && nonVideoExtRegex.test(fileName)) {
      return reject(
        new Error(
          `Unsupported file format: "${fileName}". Please select an MP4, MOV or WebM clip.`,
        ),
      );
    }

    const videoExtRegex = /\.(mp4|mov|webm|m4v|mkv|ogv|avi)$/i;
    if (
      mime &&
      !mime.startsWith("video/") &&
      mime !== "application/octet-stream" &&
      !videoExtRegex.test(fileName)
    ) {
      return reject(
        new Error(`Unsupported file type: "${mime}". Please select an MP4, MOV or WebM clip.`),
      );
    }

    const effectiveMime = mime || "video/mp4";

    const isHevcDetected =
      fileName.endsWith(".hevc") ||
      fileName.endsWith(".h265") ||
      effectiveMime.includes("hvc1") ||
      effectiveMime.includes("hev1") ||
      effectiveMime === "video/hevc";

    // If file is explicitly an HEVC container/stream and the browser environment cannot decode it,
    // reject early with a clear, actionable error instructing the user to use standard H.264 MP4.
    if (isHevcDetected && !canBrowserDecodeHevc()) {
      return reject(
        new Error(
          "This video is encoded in HEVC/H.265, which your browser cannot decode. Please export or convert your video to standard H.264 MP4 and try again.",
        ),
      );
    }

    // 2. Allocate Object URL
    let objectUrl: string;
    try {
      objectUrl = URL.createObjectURL(file);
    } catch (err) {
      return reject(
        new Error(
          `Failed to create object URL for video: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }

    // 3. Create Temporary Video Element
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let isSettled = false;

    // 4. Guaranteed Resource Cleanup Handler
    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      video.onloadedmetadata = null;
      video.ondurationchange = null;
      video.ontimeupdate = null;
      video.onerror = null;
      video.onstalled = null;
      video.removeAttribute("src");
      try {
        if (typeof video.load === "function") {
          video.load();
        }
      } catch {
        // Safe fallback for testing environments (e.g. JSDOM where HTMLMediaElement.load is unimplemented)
      }
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore URL revocation errors during teardown
      }
    };

    // 5. Timeout Guard
    const timeoutMs = options?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    timer = setTimeout(() => {
      if (isSettled) return;
      isSettled = true;
      cleanup();
      const timeoutMsg =
        isHevcDetected && !canBrowserDecodeHevc()
          ? "Video probe timed out. Your browser appears unable to decode HEVC/H.265 media. Please convert the file to standard H.264 MP4 and try again."
          : `Video probe timed out after ${timeoutMs}ms. The file may be corrupt, incomplete, or unreadable. Please ensure the file is a valid H.264 MP4 clip.`;
      reject(new Error(timeoutMsg));
    }, timeoutMs);

    // 6. Metadata Event Handler
    video.onloadedmetadata = () => {
      if (isSettled) return;

      // WebM files recorded in the browser with MediaRecorder have no duration
      // in their header, so the browser reports Infinity until it has scanned
      // the file. Seeking far past the end makes it scan and fire durationchange
      // with the real value. The timeout guard above still covers a stuck seek
      // (B0036: these recordings were rejected as "live stream or corrupt").
      if (video.duration === Infinity) {
        const onDurationKnown = () => {
          if (isSettled) return;
          if (Number.isFinite(video.duration) && video.duration > 0) {
            video.ondurationchange = null;
            video.ontimeupdate = null;
            finishProbe();
          }
        };
        video.ondurationchange = onDurationKnown;
        video.ontimeupdate = onDurationKnown;
        try {
          video.currentTime = 1e101;
        } catch {
          finishProbe();
        }
        return;
      }

      finishProbe();
    };

    const finishProbe = () => {
      if (isSettled) return;
      isSettled = true;

      const duration = video.duration;
      const width = video.videoWidth;
      const height = video.videoHeight;

      // Validate decoded duration
      if (!Number.isFinite(duration) || duration <= 0) {
        cleanup();
        return reject(
          new Error(
            "Unable to determine video duration. The file may be a live stream or corrupt.",
          ),
        );
      }

      // Validate decoded dimensions
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        cleanup();
        return reject(
          new Error(
            "Video contains no valid frame dimensions. The visual track may be missing or unreadable.",
          ),
        );
      }

      // Check browser playback support
      const canPlay = video.canPlayType(effectiveMime);
      const isPlayable = canPlay === "probably" || canPlay === "maybe" || video.readyState >= 1;

      // Detect potential HEVC or unsupported container flags from file name or MIME
      let codecWarning: string | undefined;

      if (isHevcDetected) {
        codecWarning =
          "This video uses HEVC/H.265 compression. Playback is supported in your current browser, but standard H.264 MP4 is recommended for universal cross-browser compatibility.";
      }

      // Inspect audio presence where non-standard browser properties exist
      const anyVid = video as unknown as {
        audioTracks?: { length: number };
        mozHasAudio?: boolean;
        webkitAudioDecodedByteCount?: number;
      };
      let hasAudio: boolean | undefined = undefined;
      if (anyVid.audioTracks && typeof anyVid.audioTracks.length === "number") {
        hasAudio = anyVid.audioTracks.length > 0;
      } else if (typeof anyVid.mozHasAudio === "boolean") {
        hasAudio = anyVid.mozHasAudio;
      }

      const metadata: VideoMetadata = {
        duration: Number(duration.toFixed(3)),
        width,
        height,
        aspectRatio: Number((width / height).toFixed(4)),
        mimeType: effectiveMime,
        isPlayable,
      };

      if (hasAudio !== undefined) {
        metadata.hasAudio = hasAudio;
      }

      if (codecWarning !== undefined) {
        metadata.codecWarning = codecWarning;
      }

      cleanup();
      resolve(metadata);
    };

    // 7. Decode Error Handler
    video.onerror = () => {
      if (isSettled) return;
      isSettled = true;

      const mediaError = video.error;
      const browserSupportsHevc = canBrowserDecodeHevc();
      let message = "Could not decode this video. The file appears to be corrupted or in an unreadable format.";

      if (isHevcDetected && !browserSupportsHevc) {
        message =
          "This video is encoded in HEVC/H.265, which your browser cannot decode. Please export or convert your video to standard H.264 MP4 and try again.";
      } else if (mediaError) {
        // Standard HTML5 MediaError codes: 1 = ABORTED, 2 = NETWORK, 3 = DECODE, 4 = SRC_NOT_SUPPORTED
        switch (mediaError.code) {
          case 4:
            message = !browserSupportsHevc
              ? "Video format or codec is not supported by your browser. If this video was recorded on an iPhone or uses HEVC/H.265, please export or convert it to standard H.264 MP4 and try again."
              : "Could not decode this video. The file appears to be corrupted or in an unreadable format.";
            break;
          case 3:
            message = isHevcDetected
              ? "Video decoding failed. The media data may be corrupt or encoded in an unsupported codec (such as HEVC/H.265). Please convert the clip to standard H.264 MP4 and try again."
              : "Could not decode this video. The file appears to be corrupted or in an unreadable format.";
            break;
          case 2:
            message = "A network error occurred while loading the video.";
            break;
          case 1:
            message = "Video loading was aborted.";
            break;
        }
      } else if (isHevcDetected) {
        message =
          "Could not decode this HEVC/H.265 video. Please convert the file to standard H.264 MP4 and try again.";
      }

      cleanup();
      reject(new Error(message));
    };

    // 8. Bind Source to Begin Decoding
    video.src = objectUrl;
  });
}
