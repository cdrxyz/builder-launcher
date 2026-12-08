import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 4173);

function resolveChromiumExecutable() {
	if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
		return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
	}
	if (!process.env.CI && fs.existsSync('/usr/bin/chromium')) {
		return '/usr/bin/chromium';
	}
	return undefined;
}

const executablePath = resolveChromiumExecutable();

export default defineConfig({
	testDir: './e2e',
	timeout: 30_000,
	expect: { timeout: 8_000 },
	fullyParallel: false,
	retries: process.env.CI ? 1 : 0,
	reporter: 'list',
	use: {
		baseURL: `http://127.0.0.1:${PORT}`,
		headless: true,
		viewport: { width: 1024, height: 768 },
		launchOptions: executablePath ? { executablePath } : {},
	},
	projects: [
		{
			name: 'desktop',
			use: { viewport: { width: 1024, height: 768 } },
		},
		{
			name: 'mobile',
			use: { viewport: { width: 390, height: 844 } },
		},
	],
	webServer: {
		command: 'node e2e/stub-server.mjs',
		url: `http://127.0.0.1:${PORT}/api/up`,
		reuseExistingServer: !process.env.CI,
		timeout: 15_000,
	},
});
