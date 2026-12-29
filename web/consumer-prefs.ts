import { useCallback, useEffect, useState } from "react";

const DEV_MODE_KEY = "work.bots.devMode";
const DEV_MODE_EVENT = "work.bots.devMode.change";

export type ChatTextSize = 14 | 15 | 16 | 18;
export const CHAT_TEXT_SIZES: readonly ChatTextSize[] = [14, 15, 16, 18];
export const DEFAULT_CHAT_TEXT_SIZE: ChatTextSize = 16;
export const CHAT_TEXT_SIZE_STORAGE_KEY = "work.bots.chatTextSize";
export const CHAT_TEXT_SIZE_EVENT = "work.bots.chatTextSize.change";

let inMemoryChatTextSize: ChatTextSize | undefined;

export function resetInMemoryChatTextSizeForTests(): void {
	inMemoryChatTextSize = undefined;
}

export function parseChatTextSize(raw: unknown): ChatTextSize {
	if (raw === 14 || raw === "14") return 14;
	if (raw === 15 || raw === "15") return 15;
	if (raw === 16 || raw === "16") return 16;
	if (raw === 18 || raw === "18") return 18;
	return DEFAULT_CHAT_TEXT_SIZE;
}

export function readChatTextSize(...args: [storage?: Pick<Storage, "getItem"> | undefined]): ChatTextSize {
	if (args.length > 0) {
		const [storage] = args;
		try {
			if (storage === undefined) return DEFAULT_CHAT_TEXT_SIZE;
			return parseChatTextSize(storage.getItem(CHAT_TEXT_SIZE_STORAGE_KEY));
		} catch {
			return DEFAULT_CHAT_TEXT_SIZE;
		}
	}
	if (inMemoryChatTextSize !== undefined) return inMemoryChatTextSize;
	try {
		const raw = globalThis.localStorage?.getItem(CHAT_TEXT_SIZE_STORAGE_KEY);
		if (raw !== null && raw !== undefined) {
			return parseChatTextSize(raw);
		}
	} catch {
		// Ignore when localStorage getter or getItem throws.
	}
	return DEFAULT_CHAT_TEXT_SIZE;
}

export function resolveChatTextSizeEvent(event: Event): ChatTextSize {
	if (
		typeof CustomEvent !== "undefined" &&
		event instanceof CustomEvent &&
		event.detail !== null &&
		event.detail !== undefined
	) {
		return parseChatTextSize(event.detail);
	}
	return readChatTextSize();
}

export function persistChatTextSize(size: ChatTextSize): ChatTextSize {
	const next = parseChatTextSize(size);
	try {
		const store = globalThis.localStorage;
		if (store) {
			store.setItem(CHAT_TEXT_SIZE_STORAGE_KEY, String(next));
			inMemoryChatTextSize = undefined;
		} else {
			inMemoryChatTextSize = next;
		}
	} catch {
		// Keep in-memory fallback when localStorage is unavailable or setItem throws (private mode / quota).
		inMemoryChatTextSize = next;
	}
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent<ChatTextSize>(CHAT_TEXT_SIZE_EVENT, { detail: next }));
	}
	return next;
}

export function useChatTextSize(): {
	readonly chatTextSize: ChatTextSize;
	readonly setChatTextSize: (size: ChatTextSize) => void;
} {
	const [chatTextSize, setState] = useState<ChatTextSize>(() => readChatTextSize());

	useEffect(() => {
		const onEvent = (event: Event) => setState(resolveChatTextSizeEvent(event));
		const onStorage = (event: StorageEvent) => {
			if (event.key === null || event.key === CHAT_TEXT_SIZE_STORAGE_KEY) {
				inMemoryChatTextSize = undefined;
				setState(readChatTextSize());
			}
		};
		window.addEventListener(CHAT_TEXT_SIZE_EVENT, onEvent);
		window.addEventListener("storage", onStorage);
		return () => {
			window.removeEventListener(CHAT_TEXT_SIZE_EVENT, onEvent);
			window.removeEventListener("storage", onStorage);
		};
	}, []);

	const setChatTextSize = useCallback((size: ChatTextSize) => {
		setState(persistChatTextSize(size));
	}, []);

	return { chatTextSize, setChatTextSize };
}

function readDevModeOverride(): boolean | undefined {
	try {
		const raw = localStorage.getItem(DEV_MODE_KEY);
		if (raw === "1") return true;
		if (raw === "0") return false;
		return undefined;
	} catch {
		return undefined;
	}
}

/**
 * Consumer mode is ALWAYS active when the user has no Pi-root role (e.g. invited household member).
 * For Pi-root admins, developer chrome defaults to ON unless they switch to Consumer Mode in Settings.
 */
export function useDeveloperMode(hasPiRoot: boolean): {
	readonly developerMode: boolean;
	readonly canToggle: boolean;
	readonly setDeveloperMode: (enabled: boolean) => void;
} {
	const [override, setOverride] = useState<boolean | undefined>(() => readDevModeOverride());

	useEffect(() => {
		const sync = () => setOverride(readDevModeOverride());
		window.addEventListener(DEV_MODE_EVENT, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(DEV_MODE_EVENT, sync);
			window.removeEventListener("storage", sync);
		};
	}, []);

	const setDeveloperMode = useCallback((enabled: boolean) => {
		try {
			localStorage.setItem(DEV_MODE_KEY, enabled ? "1" : "0");
		} catch {
			// Ignore private-mode storage errors.
		}
		setOverride(enabled);
		if (typeof window !== "undefined") {
			window.dispatchEvent(new CustomEvent(DEV_MODE_EVENT));
		}
	}, []);

	return {
		developerMode: hasPiRoot ? (override ?? true) : false,
		canToggle: hasPiRoot,
		setDeveloperMode,
	};
}
