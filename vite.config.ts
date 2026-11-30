import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist' },
  test: {
    // tests-local/ holds tests that read the student's real curriculum files; it is git-ignored and each test skips when the files are absent
    include: ['tests/**/*.test.ts', 'tests-local/**/*.test.ts'],
    environment: 'node',
  },
});
