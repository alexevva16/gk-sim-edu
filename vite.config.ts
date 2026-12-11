import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: './', // căi relative: site-ul poate fi găzduit static în orice subdosar
  plugins: [react()],
})
