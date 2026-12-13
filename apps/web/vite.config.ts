import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({ envPrefix: ['VITE_', 'NEXT_PUBLIC_'], plugins: [react()], server: { proxy: { '/api': 'http://localhost:4000', '/socket.io': { target: 'http://localhost:4000', ws: true } } } })
