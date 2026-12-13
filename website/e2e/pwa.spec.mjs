import { expect, test } from '@playwright/test';

function attachErrorGuards(page) {
	const errors = [];
	page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
	page.on('console', (msg) => {
		if (msg.type() === 'error') {
			const text = msg.text();
			// Expected 401 from /api/auth/me in anonymous mode is not an app error
			if (/status of 401/.test(text)) return;
			errors.push(`console.error: ${text}`);
		}
	});
	return errors;
}

async function seedEmptyDoc(page) {
	await page.addInitScript(() => {
		const key = 'builder-launcher-web-snapshot';
		if (!localStorage.getItem(key)) {
			localStorage.setItem(
				key,
				JSON.stringify({
					version: 1,
					exportedAt: Date.now(),
					items: [],
					deletedIds: [],
					deletedChatIds: [],
					deletedWatchAt: {},
					deletedZoneIds: [],
					watchlist: [],
					podcasts: { shows: [], episodes: [], progress: [], deletedShowAt: {} },
					reads: { articles: [], progress: [], deletedIds: [], deletedAt: {} },
					videos: {
						videos: [],
						progress: [],
						deletedIds: [],
						deletedAt: {},
						channels: [],
						deletedChannelIds: [],
						deletedChannelsAt: {},
					},
					habits: [],
					habitMarks: [],
					deletedHabitIds: [],
					settings: {},
				}),
			);
		}
	});
}

test('boots cleanly, renders Home, creates/completes a task, and creates a note with Markdown preview', async ({ page }) => {
	const errors = attachErrorGuards(page);
	await seedEmptyDoc(page);
	await page.goto('/');

	// Home renders with clock and command bar
	await expect(page.locator('.home')).toBeVisible();
	await expect(page.locator('.clock')).toBeVisible();
	const cmdInput = page.locator('.command-input');
	await expect(cmdInput).toBeVisible();

	// Create a task from Home (default prompt is '-')
	await cmdInput.fill('Build workbench');
	await cmdInput.press('Enter');
	await expect(page.locator('.home-todos')).toContainText('Build workbench');

	// Navigate to Tasks and complete the task
	await page.getByRole('button', { name: '… more tasks >' }).click();
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('tasks');
	await page.getByRole('button', { name: 'complete task' }).first().click();
	await expect(page.locator('.row.done')).toContainText('Build workbench');

	// Create a note via '+' mode and verify Markdown preview
	await cmdInput.fill('+Shop Plan');
	await cmdInput.press('Enter');
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('note');
	const editor = page.locator('.note-editor textarea');
	await expect(editor).toBeVisible();
	await editor.fill('# Shop Plan\n\n- **cut** oak boards\n- sand joints');

	await page.getByRole('button', { name: 'view' }).click();
	const preview = page.locator('.note-preview');
	await expect(preview).toBeVisible();
	await expect(preview.locator('h1')).toHaveText('Shop Plan');
	await expect(preview.locator('strong')).toHaveText('cut');

	expect(errors).toEqual([]);
});

test('videos flow: YouTube search, NewPipe player, CC track, SponsorBlock skip, channel subscribe/feed, and floating mini-player outside #app', async ({ page }) => {
	const errors = attachErrorGuards(page);
	await seedEmptyDoc(page);
	await page.goto('/');

	// Open /videos via command bar
	const cmdInput = page.locator('.command-input');
	await cmdInput.fill('/videos');
	await cmdInput.press('Enter');
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('videos');

	// Search YouTube
	await cmdInput.fill('joinery');
	await cmdInput.press('Enter');
	const hitRow = page.locator('.video-search-row').first();
	await expect(hitRow).toContainText('Workshop Joinery Guide');

	// Click search hit -> player opens with quality, speed, chapters, CC toggle, Subscribe
	await hitRow.click();
	await expect(page.locator('.video-player')).toBeVisible();
	await expect(page.locator('#video-quality')).toBeVisible();
	await expect(page.locator('#video-speed')).toBeVisible();
	await expect(page.locator('.video-chapter')).toHaveCount(2);
	await expect(page.locator('#video-cc-btn')).toBeVisible();
	await expect(page.locator('#video-caption-lang')).toBeVisible();
	await expect(page.locator('#video-subscribe-btn')).toHaveText('Subscribe');

	// Toggle CC -> attaches <track kind="subtitles" src="/api/videos/captions?...">
	await page.locator('#video-cc-btn').click();
	await expect(page.locator('#video-cc-btn')).toHaveAttribute('aria-pressed', 'true');
	const track = page.locator('video.video-frame track[data-bl-caption="true"]');
	await expect(track).toHaveCount(1);
	await expect(track).toHaveAttribute('kind', 'subtitles');
	await expect(track).toHaveAttribute('src', /\/api\/videos\/captions\?url=/);

	// Verify SponsorBlock auto-skip seeks past sponsor segment (0.25s -> 1.8s)
	await page.waitForFunction(() => {
		const v = document.querySelector('video.video-frame');
		return v && v.readyState >= 1;
	});
	await page.evaluate(() => {
		const v = document.querySelector('video.video-frame');
		v.currentTime = 0.5;
		v.dispatchEvent(new Event('timeupdate'));
	});
	await page.waitForFunction(() => {
		const v = document.querySelector('video.video-frame');
		return v && v.currentTime >= 1.7;
	});

	// Click Subscribe -> becomes Subscribed
	await page.locator('#video-subscribe-btn').click();
	await expect(page.locator('#video-subscribe-btn')).toHaveText('Subscribed');

	// Navigate back to Videos -> subscribed channel & channel feed appear
	await page.locator('header.app-bar > button').first().click();
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('videos');
	await expect(page.locator('#video-channels')).toContainText('Cedar Woodshop');
	await expect(page.locator('#video-channel-feed')).toContainText('Dovetail Jig Build');

	// Unsubscribe via × and re-subscribe by pasting a YouTube channel handle URL
	await page.locator('#video-channels button[aria-label="unsubscribe channel"]').first().click();
	await expect(page.locator('#video-channels')).toHaveCount(0);
	await cmdInput.fill('https://www.youtube.com/@cedarwoodshop');
	await cmdInput.press('Enter');
	await expect(page.locator('#video-channels')).toContainText('Cedar Woodshop');
	await expect(page.locator('#video-channel-feed')).toContainText('Dovetail Jig Build');

	// Navigate to Tasks -> persistent draggable #floating-video mounts outside #app on document.body
	await cmdInput.fill('/tasks');
	await cmdInput.press('Enter');
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('tasks');
	const floating = page.locator('#floating-video');
	await expect(floating).toBeVisible();
	const outsideApp = await page.evaluate(() => {
		const el = document.getElementById('floating-video');
		const app = document.getElementById('app');
		return Boolean(el && el.parentElement === document.body && app && !app.contains(el) && el.querySelector('video.video-frame'));
	});
	expect(outsideApp).toBe(true);

	expect(errors).toEqual([]);
});

test('offline banner appears when offline and clears when back online', async ({ page, context }) => {
	const errors = attachErrorGuards(page);
	await seedEmptyDoc(page);
	await page.goto('/');
	await expect(page.locator('.home')).toBeVisible();
	await expect(page.locator('#offline-banner')).toHaveCount(0);

	await context.setOffline(true);
	await expect(page.locator('#offline-banner')).toBeVisible();
	await expect(page.locator('#offline-banner')).toContainText('Offline');

	await context.setOffline(false);
	await expect(page.locator('#offline-banner')).toHaveCount(0);

	expect(errors).toEqual([]);
});

test('Hermes settings show separate Web UI/API URLs, probe succeeds, and ? chat shows Open in Hermes link', async ({ page }) => {
	const errors = attachErrorGuards(page);
	await seedEmptyDoc(page);
	await page.goto('/');

	// Open Settings via gear button
	await page.getByRole('button', { name: 'settings' }).click();
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('settings');

	// Verify SponsorBlock checkbox toggle in Videos settings card
	const sbCheckbox = page.locator('#settings-sponsorblock');
	await expect(sbCheckbox).toBeVisible();
	await expect(sbCheckbox).toBeChecked();
	await sbCheckbox.uncheck();
	await expect(sbCheckbox).not.toBeChecked();
	await sbCheckbox.check();
	await expect(sbCheckbox).toBeChecked();

	// Switch AI provider to HERMES
	const aiForm = page.locator('#settings-ai-form');
	await aiForm.locator('select[name="provider"]').selectOption('HERMES');

	const webInput = aiForm.locator('input[name="hermesWebUrl"]');
	const apiInput = aiForm.locator('input[name="hermesBaseUrl"]');
	await expect(webInput).toBeVisible();
	await expect(apiInput).toBeVisible();

	// Enter Web UI URL with :9119 and verify auto-derived :8642 hint
	await webInput.fill('https://hermes.example.com:9119');
	await expect(page.locator('#hermes-derived-hint')).toContainText('https://hermes.example.com:8642');

	// Click Test Hermes access -> hits POST /api/ai/hermes/probe and displays success status
	await page.locator('#hermes-probe-btn').click();
	await expect(page.locator('#hermes-probe-status')).toBeVisible();
	await expect(page.locator('#hermes-probe-status')).toContainText('Hermes Web UI reachable.');

	// Open searchable provider-grouped model picker, filter by typing, and pick Claude Opus 4
	await page.locator('#hermes-model-trigger').click();
	await expect(page.locator('#hermes-model-dropdown')).toBeVisible();
	await expect(page.locator('.hermes-model-group-label')).toContainText(['Anthropic', 'OpenAI']);
	await page.locator('#hermes-model-search').fill('opus');
	await page.locator('.hermes-model-option', { hasText: 'Claude Opus 4' }).click();
	await expect(page.locator('#hermes-model-trigger')).toContainText('Claude Opus 4 (Anthropic)');

	// Save AI settings
	await aiForm.getByRole('button', { name: 'save AI' }).click();

	// Open ? chat via /ai and verify Open in Hermes link with ?q=...
	const cmdInput = page.locator('.command-input');
	await cmdInput.fill('/ai');
	await cmdInput.press('Enter');
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('chat');

	const hermesLink = page.locator('#hermes-open-link');
	await expect(hermesLink).toBeVisible();
	await expect(hermesLink).toHaveText('Open in Hermes');
	await expect(hermesLink).toHaveAttribute('target', '_blank');
	await expect(hermesLink).toHaveAttribute('rel', 'noopener noreferrer');

	// Typing a question updates the href live with ?q=...
	await cmdInput.fill('check server health');
	await expect(hermesLink).toHaveAttribute('href', /https:\/\/hermes\.example\.com:9119\/\?q=check\+server\+health/);

	expect(errors).toEqual([]);
});

test('Minimal OS theme switches cleanly and renders Peek widget with 24 activity dots on Home', async ({ page }) => {
	const errors = attachErrorGuards(page);
	await seedEmptyDoc(page);
	await page.goto('/');

	await page.getByRole('button', { name: 'settings' }).click();
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('settings');

	// Switch to Minimal OS (plain)
	await page.getByRole('button', { name: 'plain', exact: true }).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'plain');

	// Return to Home via accessible Back button
	await page.getByRole('button', { name: 'Back', exact: true }).click();
	await expect(page.locator('.home')).toBeVisible();
	await expect(page.locator('.minimal-peek')).toBeVisible();
	await expect(page.locator('.minimal-peek-date')).toBeVisible();
	await expect(page.locator('.minimal-peek-time')).toBeVisible();
	await expect(page.locator('.minimal-peek .minimal-dot')).toHaveCount(24);

	expect(errors).toEqual([]);
});

test('accessibility: Back button aria-label, no nested buttons in Podcasts, and slider scrubber ARIA', async ({ page }) => {
	const errors = attachErrorGuards(page);
	await page.addInitScript(() => {
		const key = 'builder-launcher-web-snapshot';
		localStorage.setItem(
			key,
			JSON.stringify({
				version: 1,
				exportedAt: Date.now(),
				items: [],
				deletedIds: [],
				deletedChatIds: [],
				deletedWatchAt: {},
				deletedZoneIds: [],
				watchlist: [],
				podcasts: {
					shows: [
						{
							feedUrl: 'https://example.com/feed.xml',
							title: 'Builder Cast',
							author: 'Cedar Labs',
							subscribedAt: Date.now(),
							lastCheckedAt: Date.now(),
							episodeOrder: 'NEWEST',
						},
					],
					episodes: [
						{
							id: 'ep-a11y-1',
							showId: 'https://example.com/feed.xml',
							title: 'Accessible Audio Episode',
							pubDate: Date.now(),
							durationMs: 600_000,
							enclosureUrl: `${location.origin}/api/videos/stream`,
							description: '0:30 Intro',
						},
					],
					progress: [],
					deletedShowAt: {},
				},
				reads: { articles: [], progress: [], deletedIds: [], deletedAt: {} },
				videos: {
					videos: [],
					progress: [],
					deletedIds: [],
					deletedAt: {},
					channels: [],
					deletedChannelIds: [],
					deletedChannelsAt: {},
				},
				habits: [],
				habitMarks: [],
				deletedHabitIds: [],
				settings: {},
			}),
		);
	});
	await page.goto('/');

	const cmdInput = page.locator('.command-input');
	await expect(cmdInput).toHaveAttribute('aria-label', 'Command input');
	await expect(page.locator('.prompt-glyph')).toHaveAttribute('aria-label', 'Command mode');

	// Navigate to Podcasts
	await cmdInput.fill('/podcasts');
	await cmdInput.press('Enter');
	await expect(page.locator('header.app-bar .screen-title')).toHaveText('podcasts');
	await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /Accessible Audio Episode/ })).toBeVisible();

	// Zero nested <button> elements anywhere on Podcasts screen
	const nestedCount = await page.evaluate(() => document.querySelectorAll('button button').length);
	expect(nestedCount).toBe(0);

	// Open episode and verify scrubber ARIA + skip button labels
	await page.getByRole('button', { name: /Accessible Audio Episode/ }).click();
	const scrub = page.locator('#play-scrub');
	await expect(scrub).toHaveAttribute('role', 'slider');
	await expect(scrub).toHaveAttribute('tabindex', '0');
	await expect(page.getByRole('button', { name: 'Back 15 seconds' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Forward 15 seconds' })).toBeVisible();

	expect(errors).toEqual([]);
});
