import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
    plugins: [react()],
    base: './',
    build: {
        outDir: 'Builds',
        assetsDir: 'Assets',
        minify: 'terser',
        terserOptions: {
            compress: {
                drop_console: true,
                drop_debugger: true,
            },
        },
        rollupOptions: {
            output: {
                manualChunks: {
                    vendor: ['react', 'react-dom'],
                    charts: ['lightweight-charts', 'react-chartjs-2', 'chart.js'],
                    plotly: ['react-plotly.js'],
                    ui: ['@mui/material', '@emotion/react', '@emotion/styled'],
                },
            },
        },
        chunkSizeWarningLimit: 1000,
        sourcemap: true,
        reportCompressedSize: false,
    },
    esbuild: {
        drop: ['console', 'debugger'],
    },
    optimizeDeps: {
        include: ['react', 'react-dom'],
    },
    resolve: {
        alias: [
            {find: '@', replacement: path.resolve(__dirname, '..', 'Apps')},
            // 차트 라이브러리는 개발 모드에서도 배포 빌드 사용: 개발 빌드는 setData 때 봉마다 검사 문구를 만들어
            //   3만 봉 이어 붙이기에 수십 ms가 더 듦 (동작은 같고 검사만 빠짐)
            {
                find: /^lightweight-charts$/,
                replacement: path.resolve(__dirname, '..', 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.production.mjs')
            },
        ]
    },
    server: {
        proxy: {
            "/BackBoard": {
                target: `http://localhost:${process.env.BACKBOARD_PORT || 7777}`,
                changeOrigin: true,
            },
            "/api": {
                target: `http://localhost:${process.env.BACKBOARD_PORT || 7777}`,
                changeOrigin: true,
            },
            "/force-shutdown": {
                target: `http://localhost:${process.env.BACKBOARD_PORT || 7777}`,
                changeOrigin: true,
            },
        },
    },
})
