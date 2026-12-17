export default {
    baseRef: 'origin/main', // default
    outputDir: '.ui-changes-report', // default
    install: ['npm', 'ci'], // run in a new baseline worktree
    installKeyPaths: ['package-lock.json'], // the baseline keeps its install while these are unchanged
    // viewports: ['tablet', 'desktop'], // Omit to capture all three devices.
    contextOptions: { locale: 'en-GB' }, // Playwright browser context options for every capture
    apps: {
        web: {
            afterUrl: () => 'http://127.0.0.1:5173',
            startBefore: async ({ baseline, freePort, startServer }) => {
                const port = await freePort()
                return startServer({
                    command: 'npm',
                    args: ['run', 'dev', '--', '--port', `${port}`, '--strictPort'],
                    cwd: await baseline(),
                    env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:3000' },
                    url: `http://127.0.0.1:${port}/`,
                })
            },
            // Optional: when the API admits only the after app's origin.
            corsBridge: () => ({ apiOrigins: ['http://127.0.0.1:3000'], allowedOrigin: 'http://127.0.0.1:5173' }),
            // Optional: runs once per fresh browser context on the app's root, before the first flow.
            prepare: async ({ page }) => {},
        },
    },
}
