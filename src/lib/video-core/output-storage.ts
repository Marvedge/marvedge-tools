/**
 * Marvedge Micro-SaaS — Incremental GIF Output Storage
 *
 * Streams encoded GIF chunks to Origin Private File System (OPFS) where supported
 * so large GIFs do not accumulate in tab RAM, with a bounded in-memory chunk
 * fallback (capped by the active memory budget) and optional File System Access
 * API handle support.
 */

export type OutputStorageMode = "opfs" | "fsa" | "memory";

export interface OutputStorageWriter {
  readonly mode: OutputStorageMode;
  readonly bytesWritten: number;
  writeChunk(chunk: ArrayBuffer | Uint8Array): Promise<void>;
  finalize(): Promise<Blob>;
  abort(): Promise<void>;
}

export interface OutputStorageOptions {
  /** Optional temporary filename inside OPFS */
  tempFileName?: string;
  /** Maximum permitted bytes for bounded in-memory fallback */
  maxMemoryBytes: number;
  /** Optional user-selected File System Access API handle */
  fsaFileHandle?: FileSystemFileHandle;
  /** Allow OPFS detection when running in supported browsers (default: true) */
  preferOpfs?: boolean;
  /** Estimated output size in bytes to pre-check storage quota */
  estimatedBytes?: number;
}

/**
 * Checks whether Origin Private File System (OPFS) writable streams are supported.
 */
export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function"
  );
}

/**
 * Checks whether File System Access API save picker is available.
 */
export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker === "function"
  );
}

/**
 * Checks if OPFS has sufficient quota headroom for an estimated output.
 */
export async function hasStorageQuotaHeadroom(estimatedBytes?: number): Promise<boolean> {
  if (!estimatedBytes || estimatedBytes <= 0) return true;
  if (typeof navigator === "undefined" || typeof navigator.storage?.estimate !== "function") {
    return true;
  }
  try {
    const est = await navigator.storage.estimate();
    if (typeof est.quota === "number" && typeof est.usage === "number") {
      const remaining = est.quota - est.usage;
      // Require estimated size + 20 MB safety headroom
      return remaining >= estimatedBytes + 20 * 1024 * 1024;
    }
  } catch {
    // Ignore estimation errors and let actual write check disk space
  }
  return true;
}

/**
 * Creates a disk-backed (OPFS / FSA) or bounded in-memory output writer.
 */
export async function createOutputStorage(
  options: OutputStorageOptions,
): Promise<OutputStorageWriter> {
  const {
    tempFileName = `marvedge-gif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.gif`,
    maxMemoryBytes,
    fsaFileHandle,
    preferOpfs = true,
    estimatedBytes,
  } = options;

  // 1. Secondary explicit FSA handle if provided by user
  if (fsaFileHandle && typeof fsaFileHandle.createWritable === "function") {
    try {
      const writable = await fsaFileHandle.createWritable();
      let bytesWritten = 0;
      let closed = false;
      return {
        mode: "fsa",
        get bytesWritten() {
          return bytesWritten;
        },
        async writeChunk(chunk) {
          if (closed) throw new Error("Output storage writer is already closed.");
          const view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
          if (view.byteLength === 0) return;
          const copy = new Uint8Array(view.byteLength);
          copy.set(view);
          await writable.write(copy);
          bytesWritten += view.byteLength;
        },
        async finalize() {
          if (!closed) {
            closed = true;
            await writable.close();
          }
          if (typeof fsaFileHandle.getFile === "function") {
            return await fsaFileHandle.getFile();
          }
          return new Blob([], { type: "image/gif" });
        },
        async abort() {
          if (!closed) {
            closed = true;
            try {
              await writable.abort();
            } catch {
              // Ignore close errors during abort
            }
          }
        },
      };
    } catch {
      // Fall through to OPFS / memory fallback if handle fails
    }
  }

  // 2. Primary: OPFS disk-backed streaming storage
  if (preferOpfs && isOpfsSupported()) {
    const quotaOk = await hasStorageQuotaHeadroom(estimatedBytes);
    if (quotaOk) {
      let root: FileSystemDirectoryHandle | null = null;
      let fileHandle: FileSystemFileHandle | null = null;
      let writable: FileSystemWritableFileStream | null = null;
      try {
        root = await navigator.storage.getDirectory();
        fileHandle = await root.getFileHandle(tempFileName, { create: true });
        if (typeof fileHandle.createWritable === "function") {
          writable = await fileHandle.createWritable();
          let bytesWritten = 0;
          let closed = false;
          const OPFS_FLUSH_THRESHOLD = 512 * 1024; // 512 KB coalesced write buffer
          let pendingChunks: Uint8Array[] = [];
          let pendingBytes = 0;

          const flushPending = async () => {
            if (pendingBytes === 0 || !writable) return;
            const merged = new Uint8Array(pendingBytes);
            let offset = 0;
            for (const c of pendingChunks) {
              merged.set(c, offset);
              offset += c.byteLength;
            }
            pendingChunks = [];
            pendingBytes = 0;
            await writable.write(merged);
          };

          const removeTempFile = async () => {
            try {
              if (root && tempFileName) {
                await root.removeEntry(tempFileName);
              }
            } catch {
              // Best-effort cleanup
            }
          };

          return {
            mode: "opfs",
            get bytesWritten() {
              return bytesWritten;
            },
            async writeChunk(chunk) {
              if (closed || !writable) {
                throw new Error("OPFS output stream is closed.");
              }
              const view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
              if (view.byteLength === 0) return;
              const copy = new Uint8Array(view.byteLength);
              copy.set(view);
              pendingChunks.push(copy);
              pendingBytes += copy.byteLength;
              bytesWritten += copy.byteLength;
              if (pendingBytes >= OPFS_FLUSH_THRESHOLD) {
                await flushPending();
              }
            },
            async finalize() {
              if (!closed && writable) {
                await flushPending();
                closed = true;
                await writable.close();
              }
              if (!fileHandle) {
                throw new Error("OPFS file handle missing during finalization.");
              }
              const opfsFile = await fileHandle.getFile();
              // Re-wrap slice reference with image/gif type and remove directory entry if supported;
              // on OPFS, removing the entry before reading can invalidate lazy File reads on some browsers,
              // so keep it until replaced/cleaned or return the disk-backed File directly.
              return opfsFile.type === "image/gif"
                ? opfsFile
                : new File([opfsFile], tempFileName, { type: "image/gif" });
            },
            async abort() {
              if (!closed && writable) {
                closed = true;
                try {
                  await writable.abort();
                } catch {
                  // Ignore abort error
                }
              }
              await removeTempFile();
            },
          };
        }
      } catch {
        // If OPFS setup fails (e.g., private browsing quota restriction), clean up and fall back
        try {
          if (writable) await writable.abort();
        } catch {
          // Safe cleanup
        }
        try {
          if (root && fileHandle) await root.removeEntry(tempFileName);
        } catch {
          // Safe cleanup
        }
      }
    }
  }

  // 3. Fallback: Bounded in-memory chunk accumulation
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytesWritten = 0;
  let closed = false;

  return {
    mode: "memory",
    get bytesWritten() {
      return bytesWritten;
    },
    async writeChunk(chunk) {
      if (closed) throw new Error("Output storage writer is closed.");
      const view = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      if (view.byteLength === 0) return;
      if (bytesWritten + view.byteLength > maxMemoryBytes) {
        throw new Error(
          `Encoded GIF exceeds safe in-memory fallback ceiling (${Math.round(
            maxMemoryBytes / (1024 * 1024),
          )} MB). Enable OPFS or reduce resolution/FPS/duration.`,
        );
      }
      const copy = new Uint8Array(new ArrayBuffer(view.byteLength));
      copy.set(view);
      chunks.push(copy);
      bytesWritten += view.byteLength;
    },
    async finalize() {
      closed = true;
      const blob = new Blob(chunks, { type: "image/gif" });
      chunks.length = 0;
      return blob;
    },
    async abort() {
      closed = true;
      chunks.length = 0;
      bytesWritten = 0;
    },
  };
}
