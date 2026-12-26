import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type PathRow, Pi, type RequestId, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BotsApp } from "../contract.ts";
import {
	AUTOMATIONS,
	botsRoute,
	HOME,
	REPORTS,
	resolveBotsScreen,
	SETTINGS,
	shouldNavigateHomeForRoute,
	WORK,
} from "../web/route.ts";

const PI_ID = "00000000-0000-7000-8000-000000000001" as WorkspaceId;
const SESSION_ID = "00000000-0000-7000-8000-000000000002" as WorkspaceId;
const THING_ID = "00000000-0000-7000-8000-000000000003" as ThingId;

const SESSION_PATH: readonly PathRow[] = [
	{ workspace: PI_ID, kind: Pi.name, name: "Pi", present: true, opensWith: null },
	{
		workspace: SESSION_ID,
		kind: SessionWorkspace.name,
		name: "Jarvis",
		present: true,
		opensWith: { kind: "app", app: BotsApp },
	},
];

describe("resolveBotsScreen", () => {
	it("shows Home when at app home with empty path", () => {
		const resolved = resolveBotsScreen({ root: null, path: [], focus: null, routeValue: HOME });
		assert.equal(resolved.activeSession, undefined);
		assert.deepEqual(resolved.screen, { kind: "home" });
		assert.equal(shouldNavigateHomeForRoute(null, []), false);
	});

	it("opens BotSessionView when a bot session is the app root (opensWith=BotsApp, focus=null)", () => {
		const resolved = resolveBotsScreen({
			root: SESSION_ID,
			path: SESSION_PATH,
			focus: null,
			routeValue: HOME,
		});
		assert.equal(resolved.activeSession, SESSION_ID);
		assert.equal(resolved.activeSessionName, "Jarvis");
		assert.deepEqual(resolved.screen, { kind: "session", session: SESSION_ID });
		assert.equal(shouldNavigateHomeForRoute(null, SESSION_PATH), true);
	});

	it("opens bot Settings at app root and Global Settings at Home when route is ~settings", () => {
		const atBot = resolveBotsScreen({
			root: SESSION_ID,
			path: SESSION_PATH,
			focus: null,
			routeValue: SETTINGS,
		});
		assert.equal(atBot.activeSession, SESSION_ID);
		assert.deepEqual(atBot.screen, {
			kind: "settings",
			target: { kind: "workspace", workspace: SESSION_ID },
		});

		const atHome = resolveBotsScreen({
			root: null,
			path: [],
			focus: null,
			routeValue: SETTINGS,
		});
		assert.equal(atHome.activeSession, undefined);
		assert.deepEqual(atHome.screen, { kind: "global-settings" });
	});

	it("opens BotSessionView for an Other chat session where focus is workspace", () => {
		const resolved = resolveBotsScreen({
			root: null,
			path: SESSION_PATH,
			focus: { kind: "workspace", workspace: SESSION_ID },
			routeValue: HOME,
		});
		assert.equal(resolved.activeSession, SESSION_ID);
		assert.deepEqual(resolved.screen, { kind: "session", session: SESSION_ID });
	});

	it("opens HostedView for a thing target inside a session", () => {
		const target = { kind: "thing" as const, workspace: SESSION_ID, thing: THING_ID };
		const resolved = resolveBotsScreen({
			root: SESSION_ID,
			path: SESSION_PATH,
			focus: target,
			routeValue: HOME,
		});
		assert.deepEqual(resolved.screen, { kind: "thing", target });
	});

	it("routes global screens (reports, work, automations) and round-trips botsRoute", () => {
		const reqId = "req-1" as RequestId;
		assert.deepEqual(resolveBotsScreen({ root: null, path: [], focus: null, routeValue: REPORTS }).screen, {
			kind: "reports",
		});
		assert.deepEqual(
			resolveBotsScreen({ root: null, path: [], focus: null, routeValue: { kind: "work", request: reqId } }).screen,
			{ kind: "work", request: reqId },
		);
		assert.deepEqual(resolveBotsScreen({ root: null, path: [], focus: null, routeValue: WORK }).screen, {
			kind: "work",
			request: undefined,
		});
		assert.deepEqual(resolveBotsScreen({ root: null, path: [], focus: null, routeValue: AUTOMATIONS }).screen, {
			kind: "automations",
		});

		for (const val of [HOME, REPORTS, WORK, { kind: "work" as const, request: reqId }, AUTOMATIONS, SETTINGS]) {
			const formatted = botsRoute.format(val);
			assert.deepEqual(botsRoute.parse(formatted)?.value, val);
		}
	});
});
