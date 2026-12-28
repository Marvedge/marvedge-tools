import "@testing-library/jest-dom/vitest";

// Polyfill ES2025 Promise.try for pdfjs-dist in older Node test environments
if (typeof (Promise as unknown as { try?: unknown }).try !== "function") {
  (Promise as unknown as { try: <T>(fn: (...args: unknown[]) => T | PromiseLike<T>, ...args: unknown[]) => Promise<T> }).try =
    function (fn, ...args) {
      return new Promise((resolve) => resolve(fn(...args)));
    };
}

if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}

// Mock unimplemented JSDOM HTMLMediaElement methods for testing
if (typeof HTMLMediaElement !== "undefined") {
  HTMLMediaElement.prototype.load = () => {};
  HTMLMediaElement.prototype.pause = () => {};
  if (!HTMLMediaElement.prototype.play) {
    HTMLMediaElement.prototype.play = async () => {};
  }
}
