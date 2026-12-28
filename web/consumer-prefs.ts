import { useCallback, useEffect, useState } from "react";

const DEV_MODE_KEY = "work.bots.devMode";
const DEV_MODE_EVENT = "work.bots.devMode.change";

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
