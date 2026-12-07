// Global Vitest setup, loaded via `test.setupFiles` in vite.config.ts.
import '@testing-library/jest-dom/vitest'

// IndexedDB is absent in jsdom; fake-indexeddb/auto installs a global shim so
// Dexie-backed code under src/data can be exercised in unit tests.
import 'fake-indexeddb/auto'
