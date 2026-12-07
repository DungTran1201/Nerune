// Ensure Web Storage (`localStorage` / `sessionStorage`) is always available in jsdom
// tests, including on Node 25/26+ where built-in experimental WebStorage getters
// return `undefined` without `--localstorage-file`.
function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function ensureStorage(name: "localStorage" | "sessionStorage"): void {
  let target: Storage | undefined;
  if (typeof window !== "undefined") {
    try {
      target = window[name];
    } catch {
      // Opaque jsdom origins throw SecurityError when reading window.localStorage
    }
  }
  if (!target) {
    target = createMemoryStorage();
  }

  try {
    if (typeof globalThis[name] === "undefined") {
      Object.defineProperty(globalThis, name, {
        value: target,
        configurable: true,
        writable: true,
      });
    }
  } catch {
    // Ignore non-configurable global Storage descriptors
  }
}

ensureStorage("localStorage");
ensureStorage("sessionStorage");
