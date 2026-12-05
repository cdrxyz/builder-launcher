/**
 * Pure state helpers and DOM wiring for offline status and sync retry banners.
 */

export function offlineBannerState({ online = true, dirty = false, busy = false, lastError = '', hasSync = false } = {}) {
	if (!online) {
		return {
			visible: true,
			kind: 'offline',
			text: dirty ? 'Offline · changes queued locally' : 'Offline',
			canRetry: false,
		};
	}
	const reason = String(lastError || '').trim();
	if (online && dirty && reason && hasSync) {
		return {
			visible: true,
			kind: 'error',
			text: `Sync paused · ${reason}`,
			canRetry: !busy,
		};
	}
	return {
		visible: false,
		kind: 'none',
		text: '',
		canRetry: false,
	};
}

export function shouldFlushOnReconnect({ wasOnline = true, isOnline = true, dirty = false, busy = false, hasSync = false } = {}) {
	return Boolean(!wasOnline && isOnline && dirty && !busy && hasSync);
}

export function renderOfflineBanner(model, { onRetry, existing } = {}) {
	if (!model?.visible) {
		if (existing && typeof existing.remove === 'function') existing.remove();
		return null;
	}
	const el = existing || document.createElement('div');
	el.id = 'offline-banner';
	el.className = `offline-banner ${model.kind === 'error' ? 'sync-error' : 'offline'}`;
	el.setAttribute('role', 'status');
	el.setAttribute('aria-live', 'polite');
	el.replaceChildren();
	const text = document.createElement('span');
	text.className = 'offline-banner-text';
	text.textContent = model.text;
	el.append(text);
	if (model.canRetry && typeof onRetry === 'function') {
		const retry = document.createElement('button');
		retry.type = 'button';
		retry.className = 'ghost offline-retry';
		retry.textContent = 'Retry sync';
		retry.addEventListener('click', () => onRetry());
		el.append(retry);
	}
	return el;
}

export function bindOfflineListeners(win, { onChange } = {}) {
	if (!win || typeof win.addEventListener !== 'function' || typeof onChange !== 'function') {
		return () => {};
	}
	const onOnline = () => onChange(true);
	const onOffline = () => onChange(false);
	win.addEventListener('online', onOnline);
	win.addEventListener('offline', onOffline);
	return () => {
		win.removeEventListener('online', onOnline);
		win.removeEventListener('offline', onOffline);
	};
}
