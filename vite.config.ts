import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Data lives in the Google Sheet (see src/lib/store.ts). Config comes from .env:
//   VITE_GOOGLE_CLIENT_ID, VITE_SHEET_ID  (public identifiers, not secrets)
export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
});
