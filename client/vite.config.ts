import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API calls go to the server started with `npm run dev -w server` (port 3000).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
