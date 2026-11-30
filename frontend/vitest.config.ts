import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Do not load frontend/.env in tests: Vite inlines its VITE_* values at build time (vi.stubEnv
  // cannot override them), so results would differ between machines with and without that file.
  envDir: false,
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/setup.ts'],
    restoreMocks: true,
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/main.tsx'],
    },
  },
});
