import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner as machineOwner,
	person as invitedPerson,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { BotCreator, BotMemory, BotMemoryNotes, BotsApp } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOTS_HOME = `/?app=${BotsApp}`;

let page: OpenedPage | undefined;

async function asOwner<T>(p: OpenedPage, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await p.server.client(p.as, context)).root(fn, context);
}

afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

describe("work.bots Chromium E2E", () => {
	it("renders Home with starter templates, no workspace error, and live-updates when a bot is created", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: DESKTOP }, context);
		await page.open(BOTS_HOME);

		await page.browser.wait(`(document.body.textContent ?? "").includes("Bếp Nhà")`);
		const bodyText = await page.browser.evaluate<string>(`document.body.textContent ?? ""`);
		assert.equal(bodyText.includes("You aren't in this workspace."), false);

		const created = await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot(
				{ name: "Scout Alpha", role: "Research scout", shape: "octopus", color: "turquoise", expression: "curious" },
				ctx,
			);
		});
		assert.ok(created.session.length > 0);

		await page.browser.wait(`(document.body.textContent ?? "").includes("Scout Alpha")`);
	});

	it("opens a bot with Welcome Card + single header, edits Persona & consumer Memory notes + legacy .pi/MEMORY.md in 3-tab Bot Panel", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: DESKTOP }, context);
		const created = await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot(
				{
					name: "Jarvis E2E",
					role: "Chief of Staff",
					persona: "Initial persona",
					shape: "ghost",
					color: "blue",
					expression: "curious",
				},
				ctx,
			);
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Jarvis E2E")`);

		// Click Jarvis E2E in sidebar
		const clickedBot = await page.browser.evaluate<boolean>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button, nav button, button")).find((b) =>
				(b.textContent ?? "").includes("Jarvis E2E"),
			);
			if (!btn) return false;
			btn.click();
			return true;
		})()`);
		assert.equal(clickedBot, true, "should find and click Jarvis E2E in sidebar");

		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		// Empty bot shows warm Welcome Card with 3 starter chips
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);
		const starterCount = await page.browser.evaluate<number>(
			`document.querySelectorAll("[data-bots-welcome] button").length`,
		);
		assert.equal(starterCount, 3, "empty bot Welcome Card should offer 3 starter chips");

		// Verify coding double-header is hidden if present
		const doubleHeaderHidden = await page.browser.evaluate<boolean>(`(() => {
			const el = document.querySelector("[data-coding-session-header]");
			return el === null || getComputedStyle(el).display === "none";
		})()`);
		assert.equal(doubleHeaderHidden, true, "coding session header must be hidden inside Bots view");

		// Verify sidebar ⋯ popover opens and closes on outside click
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('button[aria-label="Bot actions"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector('[role="menu"]') !== null`);
		await page.browser.click("[data-bots-session-header]");
		await page.browser.wait(`document.querySelector('[role="menu"]') === null`);

		// Open 3-tab Bot Panel ("Bot info")
		const clickedPanel = await page.browser.evaluate<boolean>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			if (!btn) return false;
			btn.click();
			return true;
		})()`);
		assert.equal(clickedPanel, true, "should click Bot info toggle");
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);

		// Verify Desktop BotPanel tabs never clip vertically or shrink, and compact native ModelPicker replaces Fast/Smart cards
		const desktopPanelLayout = await page.browser.evaluate<{
			tabBarHeight: number;
			tabBarClipped: boolean;
			tabCount: number;
			minTabHeight: number;
			maxTabHeight: number;
			anyTabOverflow: boolean;
			hasModelPicker: boolean;
			modelPickerHeight: number;
			hasLegacyToggle: boolean;
		}>(`(() => {
			const tabBar = document.querySelector('[data-bots-panel] [role="tablist"]');
			const tabs = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]'));
			const heights = tabs.map((t) => t.getBoundingClientRect().height);
			const modelEl = document.querySelector("[data-bots-model-picker]");
			return {
				tabBarHeight: tabBar ? tabBar.getBoundingClientRect().height : 0,
				tabBarClipped: tabBar ? tabBar.scrollHeight > tabBar.clientHeight + 1 : true,
				tabCount: tabs.length,
				minTabHeight: heights.length > 0 ? Math.min(...heights) : 0,
				maxTabHeight: heights.length > 0 ? Math.max(...heights) : 0,
				anyTabOverflow: tabs.some(
					(t) => t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1,
				),
				hasModelPicker: modelEl !== null,
				modelPickerHeight: modelEl ? modelEl.getBoundingClientRect().height : 0,
				hasLegacyToggle: document.querySelector("[data-bots-intelligence-toggle]") !== null,
			};
		})()`);
		assert.equal(desktopPanelLayout.tabCount, 3, "Desktop BotPanel should show 3 tabs");
		assert.ok(desktopPanelLayout.tabBarHeight >= 30, `Desktop tab bar must not squish, got ${desktopPanelLayout.tabBarHeight}px`);
		assert.equal(desktopPanelLayout.tabBarClipped, false, "Desktop tab bar must not clip vertically");
		assert.ok(
			desktopPanelLayout.minTabHeight >= 26 && desktopPanelLayout.maxTabHeight <= 44,
			`Desktop tabs must be 26..44px tall, got min=${desktopPanelLayout.minTabHeight} max=${desktopPanelLayout.maxTabHeight}`,
		);
		assert.equal(desktopPanelLayout.anyTabOverflow, false, "Desktop tabs must not overflow/clip text");
		assert.equal(desktopPanelLayout.hasModelPicker, true, "BotPanel should render compact native ModelPicker");
		assert.ok(
			desktopPanelLayout.modelPickerHeight > 0 && desktopPanelLayout.modelPickerHeight <= 110,
			`Model picker field must stay compact, got ${desktopPanelLayout.modelPickerHeight}px`,
		);
		assert.equal(desktopPanelLayout.hasLegacyToggle, false, "Bloated Fast/Smart toggle must be removed");

		// Persona textarea sits directly inside Identity tab; edit & save
		await page.browser.wait(`document.querySelector("[data-bots-panel] textarea") !== null`);
		await page.browser.type("[data-bots-panel] textarea", " + updated");
		await page.browser.evaluate<void>(`(() => {
			const btns = Array.from(document.querySelectorAll("[data-bots-panel] button")).filter((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btns.at(-1)?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Saved")`);

		// Switch to Memory tab -> add structured consumer memory note -> verify live chip & server persistence -> delete chip
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Memory",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-memory-tab]") !== null`);
		await page.browser.type('[data-bots-memory-tab] input[type="text"], [data-bots-memory-tab] input:not([type])', "No spicy food");
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-memory-tab] button")).find((b) =>
				(b.textContent ?? "").trim() === "Add",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-memory-tab]")?.textContent ?? "").includes("No spicy food")`);

		const notesOnServer = await asOwner(page, async (ctx) => {
			const bm = await ctx.get(BotMemoryNotes, { session: created.session as SessionId });
			return (await bm.promptBundle({}, ctx)).botNotes;
		});
		assert.equal(notesOnServer.length, 1);
		assert.equal(notesOnServer[0]!.text, "No spicy food");

		// Expand developer-mode legacy .pi/MEMORY.md and verify it still saves cleanly
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-memory-tab] button")).find((b) =>
				(b.textContent ?? "").includes(".pi/MEMORY.md"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-memory-tab] textarea") !== null`);
		await page.browser.type("[data-bots-memory-tab] textarea", "Remember concise replies.");
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-memory-tab] button")).find((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-memory-tab]")?.textContent ?? "").includes("Saved")`);

		const readBack = await asOwner(page, async (ctx) => {
			const mem = await ctx.get(BotMemory, {});
			return mem.read({ session: created.session as SessionId }, ctx);
		});
		assert.equal(readBack.available, true);
		if (readBack.available) {
			assert.equal(readBack.content, "Remember concise replies.");
		}
	});

	it("navigates to Reports view cleanly from the sidebar", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: DESKTOP }, context);
		await page.open(BOTS_HOME);

		await page.browser.wait(`Array.from(document.querySelectorAll("button")).some((b) => (b.textContent ?? "").trim().startsWith("Reports"))`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim().startsWith("Reports"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(
			`(document.body.textContent ?? "").includes("Finished bot answers and automation runs will appear here.")`,
		);
	});

	it("renders Contacts-first Home, bottom tabs, sheet Drawer Back-close, and 3-tab BotPanel on PHONE", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: PHONE }, context);
		await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Mobile Bot", shape: "cloud", color: "purple" }, ctx);
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-home]") !== null`);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-tabs]") !== null`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Mobile Bot")`);

		// Open sheet-backed drawer and verify history.back() closes it
		await page.browser.wait(`document.querySelector('button[aria-label="Open sidebar"]') !== null`);
		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") !== null`);
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") === null`);

		// Tap Mobile Bot directly from Contacts-first Home
		const clicked = await page.browser.evaluate<boolean>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-mobile-home] button")).find((b) =>
				(b.textContent ?? "").includes("Mobile Bot"),
			);
			if (!btn) return false;
			btn.click();
			return true;
		})()`);
		assert.equal(clicked, true);
		await page.browser.wait(`document.querySelector("[data-bots-session-active]") !== null`);

		await page.browser.wait(`document.querySelector("[data-voice-controls]") !== null`);
		const mobileSessionChecks = await page.browser.evaluate<{
			hasBottomTabs: boolean;
			hasDesktopHeader: boolean;
			hasObsoleteDock: boolean;
			hasDictateBtn: boolean;
			hasOrbBtn: boolean;
		}>(`({
			hasBottomTabs: document.querySelector("[data-bots-mobile-tabs]") !== null,
			hasDesktopHeader: document.querySelector("[data-bots-session-header]") !== null,
			hasObsoleteDock: document.querySelector("[data-bots-voice-dock]") !== null,
			hasDictateBtn: document.querySelector("[data-voice-controls] [data-voice-dictate]") !== null,
			hasOrbBtn: document.querySelector("[data-voice-controls] [data-voice-orb-btn]") !== null,
		})`);
		assert.equal(mobileSessionChecks.hasBottomTabs, false, "mobile bottom tabs must hide inside chat session");
		assert.equal(mobileSessionChecks.hasDesktopHeader, false, "desktop botHeader must fold into TitleBar on phone");
		assert.equal(mobileSessionChecks.hasObsoleteDock, false, "legacy BotVoiceDock must be removed");
		assert.equal(mobileSessionChecks.hasDictateBtn, true, "composer dictate button must be visible on phone");
		assert.equal(mobileSessionChecks.hasOrbBtn, true, "composer realtime voice orb must be visible on phone");

		// Open BotPanel (3 clean consumer tabs, single-line) and press Back to close it cleanly.
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('button[aria-label="Bot info"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		const phonePanelChecks = await page.browser.evaluate<{
			tabCount: number;
			tabBarHeight: number;
			tabBarClipped: boolean;
			minTabHeight: number;
			maxTabHeight: number;
		}>(`(() => {
			const tabBar = document.querySelector('[data-bots-panel] [role="tablist"]');
			const tabs = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]'));
			const heights = tabs.map((t) => t.getBoundingClientRect().height);
			return {
				tabCount: tabs.length,
				tabBarHeight: tabBar ? tabBar.getBoundingClientRect().height : 0,
				tabBarClipped: tabBar ? tabBar.scrollHeight > tabBar.clientHeight + 1 : true,
				minTabHeight: heights.length > 0 ? Math.min(...heights) : 0,
				maxTabHeight: heights.length > 0 ? Math.max(...heights) : 0,
			};
		})()`);
		assert.equal(phonePanelChecks.tabCount, 3, "BotPanel should show 3 clean consumer tabs on phone");
		assert.ok(phonePanelChecks.tabBarHeight >= 30, `Phone tab bar must not squish, got ${phonePanelChecks.tabBarHeight}px`);
		assert.equal(phonePanelChecks.tabBarClipped, false, "Phone tab bar must not clip vertically");
		assert.ok(
			phonePanelChecks.minTabHeight >= 26 && phonePanelChecks.maxTabHeight <= 44,
			`Phone tabs should stay single-line and unclipped, got min=${phonePanelChecks.minTabHeight}px max=${phonePanelChecks.maxTabHeight}px`,
		);

		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") === null`);
	});

	it("renders composer voice controls beside Send, hides Orb on start screen, dictates into composer, and toggles Realtime Mute/Orb", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: DESKTOP }, context);
		await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Voice Bot", shape: "ghost", color: "blue" }, ctx);
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Voice Bot")`);

		// On start/home screen (where.session === undefined): Dictate renders, Realtime Orb stays hidden
		await page.browser.wait(`document.querySelector("[data-voice-controls] [data-voice-dictate]") !== null`);
		const startScreenHasOrb = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-voice-controls] [data-voice-orb-btn]") !== null`,
		);
		assert.equal(startScreenHasOrb, false, "new-session start screen must hide Realtime Voice Orb");

		// Open Voice Bot session
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").includes("Voice Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		await page.browser.wait(`document.querySelector("[data-voice-controls] [data-voice-orb-btn]") !== null`);

		const idleChecks = await page.browser.evaluate<{
			hasLegacyVoiceBtn: boolean;
			hasBelowLine: boolean;
		}>(`({
			hasLegacyVoiceBtn: Array.from(document.querySelectorAll("[data-bots-session-header] button")).some(
				(b) => (b.textContent ?? "").trim() === "Voice",
			),
			hasBelowLine: document.querySelector("[data-voice-below]") !== null,
		})`);
		assert.equal(idleChecks.hasLegacyVoiceBtn, false, "header must not render duplicate legacy Voice button");
		assert.equal(idleChecks.hasBelowLine, false, "below voice status line must render null when idle");

		// Missing SpeechRecognition fallback shows compact error right under composer in slot: "below"
		await page.browser.evaluate<void>(`(() => {
			window.SpeechRecognition = undefined;
			window.webkitSpeechRecognition = undefined;
		})()`);
		await page.browser.click("[data-voice-controls] [data-voice-orb-btn]");
		await page.browser.wait(`document.querySelector('[data-voice-below="error"]') !== null`);
		const fallbackError = await page.browser.evaluate<string>(
			`document.querySelector('[data-voice-below="error"]')?.textContent ?? ""`,
		);
		assert.ok(fallbackError.includes("Browser dictation isn't available here"), `unexpected error: ${fallbackError}`);
		await page.browser.click('[data-voice-below="error"] button[aria-label="Dismiss"]');
		await page.browser.wait(`document.querySelector("[data-voice-below]") === null`);

		// BotPanel -> Identity tab holds Voice settings cleanly without obsolete checkboxes, and opens Voice Picker modal with VoiceOrb
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").includes("Bot info"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-settings]") !== null`);
		const checkboxCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-bots-voice-settings] input[type="checkbox"]').length`,
		);
		assert.equal(checkboxCount, 0, "obsolete handsFree/autoRead checkboxes must be removed");

		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-voice-settings] button")).find((b) =>
				(b.textContent ?? "").trim() === "Change",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-picker]") !== null`);
		const orbPresent = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-voice-picker] [data-bots-voice-orb]") !== null`,
		);
		assert.equal(orbPresent, true, "Voice Picker modal should render animated color VoiceOrb");
		await page.browser.click('[data-bots-voice-picker] button[aria-label="Close"]');
		await page.browser.wait(`document.querySelector("[data-bots-voice-picker]") === null`);

		// Install deterministic mock webkitSpeechRecognition
		await page.browser.evaluate<void>(`(() => {
			window.__mockRecCount = 0;
			class MockSpeechRecognition {
				lang = "vi-VN";
				continuous = false;
				interimResults = true;
				onresult = null;
				onerror = null;
				onend = null;
				start() {
					window.__mockRecCount += 1;
					window.__mockRec = this;
				}
				stop() {
					this.onend?.();
				}
				abort() {}
			}
			window.SpeechRecognition = undefined;
			window.webkitSpeechRecognition = MockSpeechRecognition;
		})()`);

		// 1. Dictate-to-composer: shows live interim caption in slot: "below" and inserts final text into composer
		await page.browser.click("[data-voice-controls] [data-voice-dictate]");
		await page.browser.wait(`Boolean(window.__mockRec)`);
		await page.browser.evaluate<void>(`(() => {
			const rec = window.__mockRec;
			rec.onresult?.({
				results: { length: 1, 0: { isFinal: false, 0: { transcript: "Xin chao" } } },
			});
		})()`);
		await page.browser.wait(`(document.querySelector("[data-voice-caption]")?.textContent ?? "").includes("Xin chao")`);
		await page.browser.evaluate<void>(`(() => {
			const rec = window.__mockRec;
			rec.onresult?.({
				results: {
					length: 2,
					0: { isFinal: true, 0: { transcript: "Xin chao " } },
					1: { isFinal: true, 0: { transcript: "Jarvis" } },
				},
			});
			rec.onend?.();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-composer-field]")?.textContent ?? "").includes("Xin chao Jarvis")`);
		await page.browser.wait(`document.querySelector("[data-voice-below]") === null`);

		// 2. Realtime Orb: activates single minimalist Active Voice Strip + switches left Mic to Mute
		await page.browser.click("[data-voice-controls] [data-voice-orb-btn]");
		await page.browser.wait(`document.querySelector('[data-voice-orb-btn="on"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-voice-strip]') !== null`);
		await page.browser.wait(`document.querySelector('[data-voice-mute="off"]') !== null`);

		const clutterCount = await page.browser.evaluate<number>(
			`document.querySelectorAll('[data-voice-fullstage], [data-voice-speed], [data-voice-ptt-btn], [data-voice-diagnostics], [data-voice-device], [data-voice-expand]').length`,
		);
		assert.equal(clutterCount, 0, "minimalist active voice strip must omit modal/speed/PTT/diagnostics/device chrome");

		await page.browser.click('[data-voice-controls] [data-voice-mute="off"]');
		await page.browser.wait(`document.querySelector('[data-voice-mute="on"]') !== null`);
		await page.browser.wait(`(document.querySelector('[data-voice-strip] [data-voice-caption]')?.textContent ?? "").includes("Mic muted")`);

		// Dedicated red End button in Active Voice Strip stops cleanly with zero auto-restart
		await page.browser.click('[data-voice-strip] [data-voice-end]');
		await page.browser.wait(`document.querySelector('[data-voice-orb-btn="off"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-voice-strip]') === null`);
		const countAfterStop = await page.browser.evaluate<number>(`window.__mockRecCount`);
		await new Promise((r) => setTimeout(r, 350));
		const countLater = await page.browser.evaluate<number>(`window.__mockRecCount`);
		assert.equal(countLater, countAfterStop, "stopping Realtime Voice must never auto-restart listening");

		// Clicking active Orb stops symmetrically in 1 tap (Option B)
		await page.browser.click('[data-voice-controls] [data-voice-orb-btn="off"]');
		await page.browser.wait(`document.querySelector('[data-voice-orb-btn="on"]') !== null`);
		await page.browser.click('[data-voice-controls] [data-voice-orb-btn="on"]');
		await page.browser.wait(`document.querySelector('[data-voice-orb-btn="off"]') !== null`);
		await page.browser.wait(`document.querySelector('[data-voice-strip]') === null`);
	});

	it("renders clean Consumer Mode for an invited non-Pi-root spouse with isolated Space, Welcome Card, Memory chips, and Share button", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					// Owner creates a private dev bot in Pi that Wife must NEVER see
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						await creator.createBot({ name: "Husband Secret Ops", role: "Dev only" }, r);
					}, ctx);
					// Create Wife's private Space via owner (the real UI way) and unset owner's explicit row ("Use inherited")
					const wifeSpace = await server.host.root(async (r) => {
						const things = await r.get(Things, {});
						return (
							await makeWorkspace(
								things,
								Project,
								{
									workspace: pi,
									name: "Vợ",
									input: { folder: "/tmp", private: true },
									by: { kind: "person", person: owner.person },
								},
								r,
							)
						).workspace;
					}, ctx);
					const wife = await invitedPerson(server, { name: "Vợ", in: [wifeSpace], role: "admin" }, ctx);
					await (await server.client(owner, ctx)).root(async (r) => {
						const ws = await r.get(Workspace, { workspace: wifeSpace });
						await withTicks(ws, "share")!.unsetRole({ party: { kind: "person", person: owner.person } }, r);
					}, ctx);
					// Wife creates her own consumer bot inside Vợ
					await (await server.client(wife, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						await creator.createBot(
							{ name: "Bếp Riêng Của Vợ", role: "Thực đơn mỗi ngày", targetWorkspace: wifeSpace, isolateBrain: true },
							r,
						);
					}, ctx);
					return wife;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Bếp Riêng Của Vợ")`);

		const homeChecks = await page.browser.evaluate<{
			seesOwnBot: boolean;
			seesHusbandBot: boolean;
			seesSwitchToCoding: boolean;
			seesChangeFolder: boolean;
			seesDeniedError: boolean;
		}>(`({
			seesOwnBot: (document.body.textContent ?? "").includes("Bếp Riêng Của Vợ"),
			seesHusbandBot: (document.body.textContent ?? "").includes("Husband Secret Ops"),
			seesSwitchToCoding: document.querySelector('a[aria-label="Switch to Coding"]') !== null,
			seesChangeFolder: (document.body.textContent ?? "").includes("Change folder"),
			seesDeniedError: (document.body.textContent ?? "").includes("You aren't in this workspace."),
		})`);

		assert.equal(homeChecks.seesOwnBot, true, "Wife should see her own bot inside Vợ space");
		assert.equal(homeChecks.seesHusbandBot, false, "Wife must NEVER see Husband's private bot");
		assert.equal(homeChecks.seesSwitchToCoding, false, "Consumer mode must hide Switch to Coding");
		assert.equal(homeChecks.seesChangeFolder, false, "Consumer mode must hide developer StartComposer Change folder");
		assert.equal(homeChecks.seesDeniedError, false, "Wife must never hit a workspace denied error");

		// Open Bếp Riêng Của Vợ -> verify Welcome Card -> open Bot info -> Share & More hides dev chrome and shows Share button
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Bếp Riêng Của Vợ"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);

		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);

		// Switch to Share & More tab
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").includes("Share"),
			);
			tab?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Share this bot")`);
		const panelText = await page.browser.evaluate<string>(`document.querySelector("[data-bots-panel]")?.textContent ?? ""`);
		assert.equal(panelText.includes("Open in Coding"), false, "Consumer mode must hide Open in Coding");
		assert.equal(panelText.includes("Save workflow as skill"), false, "Consumer mode must hide Save workflow as skill");
	});

	it("shows directly-shared single bots to a guest with zero Space roles, opens them as Bots, hides New bot, and keeps Settings reachable", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					// Owner creates one bot in Pi and shares ONLY that single session directly with a guest (zero Space roles).
					const sharedBot = await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						return creator.createBot({ name: "Shared Family Bot", role: "Helper for everyone" }, r);
					}, ctx);
					return invitedPerson(server, { name: "Guest", in: [sharedBot.session], role: "viewer" }, ctx);
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Shared Family Bot")`);

		const guestHomeChecks = await page.browser.evaluate<{
			seesBotInSidebar: boolean;
			hasNewBotBtn: boolean;
			hasSettingsBtn: boolean;
		}>(`({
			seesBotInSidebar: Array.from(document.querySelectorAll("aside button")).some((b) =>
				(b.textContent ?? "").includes("Shared Family Bot"),
			),
			hasNewBotBtn: document.querySelector('button[aria-label="New bot"]') !== null,
			hasSettingsBtn: document.querySelector('button[aria-label="Settings"]') !== null,
		})`);
		assert.equal(guestHomeChecks.seesBotInSidebar, true, "Directly-shared bot must appear in sidebar");
		assert.equal(guestHomeChecks.hasNewBotBtn, false, "Guest with 0 writable spaces must not see failing New bot CTA");
		assert.equal(guestHomeChecks.hasSettingsBtn, true, "Guest must still reach Settings");

		// Open the directly-shared bot and confirm it opens as a Bot (with Bot info, NOT Turn into bot), and viewer Memory tab is read-only
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Shared Family Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		const botViewChecks = await page.browser.evaluate<{
			hasBotInfo: boolean;
			hasPromote: boolean;
		}>(`({
			hasBotInfo: Array.from(document.querySelectorAll("button")).some((b) => (b.textContent ?? "").trim() === "Bot info"),
			hasPromote: (document.body.textContent ?? "").includes("Turn into bot"),
		})`);
		assert.equal(botViewChecks.hasBotInfo, true, "Directly-shared bot must open with Bot info panel button");
		assert.equal(botViewChecks.hasPromote, false, "Directly-shared bot must NOT show Turn into bot");

		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Bot info");
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Memory",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-memory-tab]") !== null`);
		const viewerHasAddInput = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-memory-tab] form") !== null`,
		);
		assert.equal(viewerHasAddInput, false, "Read-only viewer must not see memory Add form");
	});

	it("lets users pick models in BotFormSheet and BotPanel, syncs with Composer after an active turn, and handles overlapping picks cleanly", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let providerId: Awaited<ReturnType<typeof testModelProvider>> | undefined;
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					providerId = await testModelProvider(
						server,
						{ workspace: pi, by: owner, name: "Gateway", script: ["Hello from Faux!"] },
						ctx,
					);
					return owner;
				},
			},
			context,
		);
		assert.ok(providerId !== undefined, "test model provider should be registered");

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector('button[aria-label="New bot"]') !== null`);

		// 1. Open New Bot form -> pick reasoning model `faux-thinking` directly in BotFormSheet -> create bot
		await page.browser.click('button[aria-label="New bot"]');
		await page.browser.wait(`document.querySelector("[data-bots-form-model]") !== null`);
		await page.browser.click("[data-bots-form-model] button");
		await page.browser.wait(
			`Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).some((el) => (el.textContent ?? "").includes("faux-thinking"))`,
		);
		await page.browser.evaluate<void>(`(() => {
			const opt = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).find((el) =>
				(el.textContent ?? "").includes("faux-thinking"),
			);
			opt?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-form-model]")?.textContent ?? "").includes("faux-thinking")`,
		);

		// Enter bot name and create
		await page.browser.evaluate<void>(`(() => {
			const input = document.querySelector('input[placeholder*="Kitchen Chef"], input[placeholder*="Bếp Nhà"]');
			if (input) input.focus();
		})()`);
		await page.browser.type('input[placeholder*="Kitchen Chef"], input[placeholder*="Bếp Nhà"]', "Model Bot");
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Create bot",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		await page.browser.wait(`(document.querySelector("[data-bots-session-header]")?.textContent ?? "").includes("Model Bot")`);

		// 2. Send a message so the worker runs a turn and populates worker-reported `conversations[main].model`
		await page.browser.click("[data-bots-welcome] button");
		await page.browser.wait(`(document.body.textContent ?? "").includes("Hello from Faux!")`);

		// 3. Open BotPanel -> verify both Model (faux-thinking) & Thinking triggers render inside 21rem panel with zero overflow
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-model-picker]") !== null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-model-picker]")?.textContent ?? "").includes("faux-thinking")`,
		);

		const twoTriggerLayout = await page.browser.evaluate<{
			buttonCount: number;
			pickerWidth: number;
			panelWidth: number;
			overflowsPanel: boolean;
		}>(`(() => {
			const panel = document.querySelector("[data-bots-panel]");
			const picker = document.querySelector("[data-bots-model-picker]");
			const buttons = picker ? Array.from(picker.querySelectorAll("button")) : [];
			const panelRect = panel?.getBoundingClientRect();
			const pickerRect = picker?.getBoundingClientRect();
			return {
				buttonCount: buttons.length,
				pickerWidth: pickerRect?.width ?? 0,
				panelWidth: panelRect?.width ?? 0,
				overflowsPanel:
					panelRect !== undefined && pickerRect !== undefined ? pickerRect.right > panelRect.right + 1 : true,
			};
		})()`);
		assert.equal(twoTriggerLayout.buttonCount, 2, "Reasoning model should render both Model and Thinking triggers");
		assert.equal(twoTriggerLayout.overflowsPanel, false, "Two-trigger ModelPicker must stay inside BotPanel width");

		// 4. Switch Thinking level (`medium` -> `high`) in BotPanel and verify both BotPanel and Composer sync
		await page.browser.evaluate<void>(`(() => {
			const btns = Array.from(document.querySelectorAll("[data-bots-model-picker] button"));
			btns[1]?.click();
		})()`);
		await page.browser.wait(
			`Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).some((el) => (el.textContent ?? "").trim().toLowerCase() === "high")`,
		);
		await page.browser.evaluate<void>(`(() => {
			const opt = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).find(
				(el) => (el.textContent ?? "").trim().toLowerCase() === "high",
			);
			opt?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-model-picker]")?.textContent ?? "").toLowerCase().includes("high")`,
		);

		// 5. Switch Model (`faux-thinking` -> `faux-1`) in BotPanel after an active turn (proves `settings`, not stale `conversations`)
		await page.browser.evaluate<void>(`(() => {
			const btns = Array.from(document.querySelectorAll("[data-bots-model-picker] button"));
			btns[0]?.click();
		})()`);
		await page.browser.wait(
			`Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).some((el) => (el.textContent ?? "").includes("faux-1"))`,
		);
		await page.browser.evaluate<void>(`(() => {
			const opt = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], button')).find((el) =>
				(el.textContent ?? "").includes("faux-1"),
			);
			opt?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-model-picker]")?.textContent ?? "").includes("faux-1")`,
		);

		// Verify Composer footer also synced to `faux-1`
		await page.browser.wait(`(() => {
			const panel = document.querySelector("[data-bots-panel]");
			const nonPanelButtons = Array.from(document.querySelectorAll("button")).filter((b) => !panel?.contains(b));
			return nonPanelButtons.some((b) => (b.textContent ?? "").includes("faux-1"));
		})()`);

		// 6. Externally switch model back via AgentKind.setModel (simulating Composer / another tab) -> BotPanel must sync immediately
		const sessionId = await page.browser.evaluate<string>(`(() => {
			const matches = location.pathname.match(/[0-9a-f-]{36}/g);
			return matches && matches.length > 0 ? matches[matches.length - 1] : "";
		})()`);
		assert.ok(sessionId.length > 0, "URL should include bot session id");

		await asOwner(page, async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: sessionId as SessionId, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (l) => l.rows.length > 0, within("agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, {
				workspace: sessionId as SessionId,
				thing: idOf(AgentKind, row!)!,
			});
			const main = (await until(agent.main, (k) => k !== null, within("main", ctx)))!;
			await withTicks(agent, "configure")!.setModel(
				{
					conversation: main,
					model: { provider: providerId!, model: ids.model("faux-thinking"), thinking: "low" },
				},
				ctx,
			);
		});

		await page.browser.wait(
			`(document.querySelector("[data-bots-model-picker]")?.textContent ?? "").includes("faux-thinking")`,
		);
		await page.browser.wait(
			`(document.querySelector("[data-bots-model-picker]")?.textContent ?? "").toLowerCase().includes("low")`,
		);
	});
});
