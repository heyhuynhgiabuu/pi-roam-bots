import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type Ctx, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner as machineOwner,
	PHONE,
} from "@earendil-works/pi-roam/v1/testing";
import { BotCreator, BotMemory, BotsApp } from "../contract.ts";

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

		await page.browser.wait(`(document.body.textContent ?? "").includes("Jarvis")`);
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

	it("opens a bot with single header, edits Persona & .pi/MEMORY.md in Bot Panel, and persists to disk", async () => {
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

		// Open Bot Panel
		const clickedPanel = await page.browser.evaluate<boolean>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot panel",
			);
			if (!btn) return false;
			btn.click();
			return true;
		})()`);
		assert.equal(clickedPanel, true, "should click Bot panel toggle");
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);

		// Switch to Persona tab, edit & save
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Persona",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel] textarea") !== null`);
		await page.browser.type("[data-bots-panel] textarea", " + updated");
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-panel] button")).find((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Saved")`);

		// Switch to Memory tab, write & save .pi/MEMORY.md
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Memory",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel] textarea") !== null`);
		await page.browser.type("[data-bots-panel] textarea", "Remember concise replies.");
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-panel] button")).find((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Saved")`);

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

	it("renders Contacts-first Home, bottom tabs, sheet Drawer Back-close, and compact TitleBar on PHONE", async () => {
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

		// Bottom tab bar, desktop botHeader, and obsolete Voice Dock must NOT render inside mobile chat session;
		// both composer voice buttons (Dictate + Orb) must sit visible beside Send without spilling into More.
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

		// Open BotPanel (all 5 tabs single-line) and press Back to close it cleanly.
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('button[aria-label="Bot panel"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		const phonePanelChecks = await page.browser.evaluate<{
			tabCount: number;
			maxTabHeight: number;
		}>(`(() => {
			const tabs = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]'));
			const heights = tabs.map((t) => t.getBoundingClientRect().height);
			return {
				tabCount: tabs.length,
				maxTabHeight: heights.length > 0 ? Math.max(...heights) : 0,
			};
		})()`);
		assert.equal(phonePanelChecks.tabCount, 5, "BotPanel should show all 5 tabs on phone");
		assert.ok(phonePanelChecks.maxTabHeight <= 44, `tabs should stay single-line, got ${phonePanelChecks.maxTabHeight}px`);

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

		// Header must NOT have legacy Voice button, and no below line renders when idle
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

		// BotPanel -> Voice tab renders cleanly without obsolete checkboxes, and opens Voice Picker modal with VoiceOrb
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").includes("Bot panel"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Voice",
			);
			tab?.click();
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

		// 2. Realtime Orb: activates single minimalist Active Voice Strip + switches left Mic to Mute,
		// keeps chat unobstructed (zero modal/speed/PTT/diagnostics/device chrome), and stops cleanly via End or Orb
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
});
