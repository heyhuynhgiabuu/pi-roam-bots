import {
	type PathRow,
	type RequestId,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { RouteShape, SettingsTarget, Target, ViewRoute } from "@earendil-works/pi-roam/v1/web";

export type BotsRouteValue =
	| { readonly kind: "home" }
	| { readonly kind: "reports" }
	| { readonly kind: "work"; readonly request?: RequestId }
	| { readonly kind: "automations" }
	| { readonly kind: "settings" };

export type BotsRoute = ViewRoute<BotsRouteValue>;

export const HOME: BotsRouteValue = { kind: "home" };
export const REPORTS: BotsRouteValue = { kind: "reports" };
export const WORK: BotsRouteValue = { kind: "work" };
export const AUTOMATIONS: BotsRouteValue = { kind: "automations" };
export const SETTINGS: BotsRouteValue = { kind: "settings" };

export const botsRoute: RouteShape<BotsRouteValue> = {
	parse: (segments) => {
		const [first, second] = segments;
		switch (first) {
			case undefined:
				return { value: HOME, inner: [] };
			case "~reports":
				return segments.length === 1 ? { value: REPORTS, inner: [] } : undefined;
			case "~work":
				if (segments.length === 1) return { value: WORK, inner: [] };
				if (segments.length === 2 && second) return { value: { kind: "work", request: second as RequestId }, inner: [] };
				return undefined;
			case "~automations":
				return segments.length === 1 ? { value: AUTOMATIONS, inner: [] } : undefined;
			case "~settings":
				return segments.length === 1 ? { value: SETTINGS, inner: [] } : undefined;
			default:
				return { value: HOME, inner: segments };
		}
	},
	format: (value) => {
		switch (value.kind) {
			case "home":
				return [];
			case "reports":
				return ["~reports"];
			case "work":
				return value.request === undefined ? ["~work"] : ["~work", value.request];
			case "automations":
				return ["~automations"];
			case "settings":
				return ["~settings"];
		}
	},
};

export type BotsScreen =
	| { readonly kind: "home" }
	| { readonly kind: "session"; readonly session: SessionId }
	| { readonly kind: "thing"; readonly target: Extract<Target, { readonly kind: "thing" }> }
	| { readonly kind: "settings"; readonly target: SettingsTarget }
	| { readonly kind: "global-settings" }
	| { readonly kind: "reports" }
	| { readonly kind: "work"; readonly request: RequestId | undefined }
	| { readonly kind: "automations" };

export type ResolvedBotsRoute = {
	readonly activeSession: SessionId | undefined;
	readonly activeSessionName: string;
	readonly screen: BotsScreen;
};

/**
 * Resolves what `BotsAppView` displays from Pi Roam's `AppProps`.
 * A bot session whose `opensWith` is `BotsApp` lands as the app's own root (`root === session`, `focus === null`).
 */
export function resolveBotsScreen({
	root,
	path,
	focus,
	routeValue,
}: {
	readonly root: WorkspaceId | null;
	readonly path: readonly PathRow[];
	readonly focus: Target | null;
	readonly routeValue: BotsRouteValue;
}): ResolvedBotsRoute {
	const lastRow = path.at(-1);
	const isSessionAtRoot = lastRow?.kind === SessionWorkspace.name && focus === null && lastRow.workspace === root;
	const isSessionFocused = focus?.kind === "workspace" && lastRow?.kind === SessionWorkspace.name;
	const activeSession = isSessionFocused || isSessionAtRoot ? sessionOf(lastRow.workspace) : undefined;
	const activeSessionName = lastRow?.name ?? "Chat";

	const settingsTarget: SettingsTarget | undefined =
		focus !== null && (focus.kind === "workspace" || focus.kind === "thing")
			? focus
			: activeSession !== undefined
				? { kind: "workspace", workspace: activeSession }
				: undefined;

	let screen: BotsScreen;
	if (routeValue.kind === "settings") {
		screen = settingsTarget !== undefined ? { kind: "settings", target: settingsTarget } : { kind: "global-settings" };
	} else if (focus?.kind === "thing") {
		screen = { kind: "thing", target: focus };
	} else if (activeSession !== undefined) {
		screen = { kind: "session", session: activeSession };
	} else if (routeValue.kind === "reports") {
		screen = { kind: "reports" };
	} else if (routeValue.kind === "work") {
		screen = { kind: "work", request: routeValue.request };
	} else if (routeValue.kind === "automations") {
		screen = { kind: "automations" };
	} else {
		screen = { kind: "home" };
	}

	return { activeSession, activeSessionName, screen };
}

/** True when leaving a workspace path (including a bot session at app root where `focus === null`) back to Home routes. */
export function shouldNavigateHomeForRoute(focus: Target | null, path: readonly PathRow[]): boolean {
	return focus !== null || path.length > 0;
}
