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

		// Bottom tab bar and desktop botHeader must NOT render inside mobile chat session
		const mobileSessionChecks = await page.browser.evaluate<{
			hasBottomTabs: boolean;
			hasDesktopHeader: boolean;
			hasVoiceOrMore: boolean;
		}>(`({
			hasBottomTabs: document.querySelector("[data-bots-mobile-tabs]") !== null,
			hasDesktopHeader: document.querySelector("[data-bots-session-header]") !== null,
			hasVoiceOrMore:
				document.querySelector('button[aria-label="Voice"]') !== null ||
				document.querySelector('button[aria-label="More"]') !== null,
		})`);
		assert.equal(mobileSessionChecks.hasBottomTabs, false, "mobile bottom tabs must hide inside chat session");
		assert.equal(mobileSessionChecks.hasDesktopHeader, false, "desktop botHeader must fold into TitleBar on phone");
		assert.equal(mobileSessionChecks.hasVoiceOrMore, true, "Voice control should be reachable in mobile TitleBar");

		// Open Voice Dock on phone, then open BotPanel (all 5 tabs single-line) and press Back:
		// Back must close BotPanel WITHOUT killing the active Voice Dock.
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('button[aria-label="Voice"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-dock]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('button[aria-label="Bot panel"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		const phonePanelChecks = await page.browser.evaluate<{
			tabCount: number;
			maxTabHeight: number;
			dockAlive: boolean;
		}>(`(() => {
			const tabs = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]'));
			const heights = tabs.map((t) => t.getBoundingClientRect().height);
			return {
				tabCount: tabs.length,
				maxTabHeight: heights.length > 0 ? Math.max(...heights) : 0,
				dockAlive: document.querySelector("[data-bots-voice-dock]") !== null,
			};
		})()`);
		assert.equal(phonePanelChecks.tabCount, 5, "BotPanel should show all 5 tabs on phone");
		assert.ok(phonePanelChecks.maxTabHeight <= 44, `tabs should stay single-line, got ${phonePanelChecks.maxTabHeight}px`);
		assert.equal(phonePanelChecks.dockAlive, true, "opening BotPanel drawer on phone must keep Voice Dock alive");

		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") === null`);
		const dockAfterBack = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-voice-dock]") !== null`,
		);
		assert.equal(dockAfterBack, true, "Back closing BotPanel on phone must NOT kill active Voice Dock");
	});

	it("opens non-blocking Voice Dock, BotPanel Voice tab, Voice Picker modal, and dictates via mocked Web Speech", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: DESKTOP }, context);
		await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Voice Bot", shape: "ghost", color: "blue" }, ctx);
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Voice Bot")`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").includes("Voice Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);

		// First verify missing SpeechRecognition fallback in non-blocking Voice Dock
		await page.browser.evaluate<void>(`(() => {
			window.SpeechRecognition = undefined;
			window.webkitSpeechRecognition = undefined;
		})()`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Voice",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-dock]") !== null`);
		const dockChecks = await page.browser.evaluate<{
			hasHeader: boolean;
			fallback: boolean;
		}>(`({
			hasHeader: document.querySelector("[data-bots-session-header]") !== null,
			fallback: (document.querySelector("[data-bots-voice-dock]")?.textContent ?? "").includes("Browser dictation isn't available here"),
		})`);
		assert.equal(dockChecks.hasHeader, true, "Voice Dock must be non-blocking and keep session header visible");
		assert.equal(dockChecks.fallback, true, "should render Electron fallback note");

		// Open BotPanel -> Voice tab while Voice Dock stays alive, open & close Voice Picker carousel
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
		const dockStillAlive = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-voice-dock]") !== null`,
		);
		assert.equal(dockStillAlive, true, "opening BotPanel Voice tab must NOT kill active Voice Dock");

		// Open Voice Picker carousel modal via Change button, verify animated VoiceOrb (no Bloub), and close cleanly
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
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-picker] button[aria-label="Close"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-picker]") === null`);

		// Open Voice Transcript sidebar during an active call and verify it renders live
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-dock] button[aria-label="Voice transcript"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-transcript]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-transcript]')?.closest("aside")?.querySelector('button[aria-label="Close"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-transcript]") === null`);

		// Disable hands-free auto-send so we can inspect the final caption directly
		await page.browser.evaluate<void>(`(() => {
			const cb = document.querySelector('[data-bots-voice-settings] input[type="checkbox"]');
			if (cb && cb.checked) cb.click();
		})()`);

		// End call, install deterministic mock webkitSpeechRecognition, and reopen Voice Dock
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-dock] button[aria-label="End call"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-dock]") === null`);

		await page.browser.evaluate<void>(`(() => {
			class MockSpeechRecognition {
				lang = "vi-VN";
				continuous = false;
				interimResults = true;
				onresult = null;
				onerror = null;
				onend = null;
				start() {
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

		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Voice",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-voice-dock]") !== null`);

		// Start speaking and emit 2 cumulative onresult events to verify zero text duplication
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-dock] button[aria-label="Start speaking"]')?.click();
		})()`);
		await page.browser.wait(`Boolean(window.__mockRec)`);
		await page.browser.evaluate<void>(`(() => {
			const rec = window.__mockRec;
			rec.onresult?.({
				results: {
					length: 1,
					0: { isFinal: true, 0: { transcript: "Xin chao" } },
				},
			});
			rec.onresult?.({
				results: {
					length: 2,
					0: { isFinal: true, 0: { transcript: "Xin chao " } },
					1: { isFinal: true, 0: { transcript: "Jarvis" } },
				},
			});
			rec.onend?.();
		})()`);

		await page.browser.wait(
			`(document.querySelector("[data-bots-voice-caption]")?.textContent ?? "").trim() === "Xin chao Jarvis"`,
		);

		// Verify collapse / expand toggle works cleanly
		await page.browser.evaluate<void>(`(() => {
			document.querySelector('[data-bots-voice-dock] button[aria-label="Minimize call"]')?.click();
		})()`);
		await page.browser.wait(`document.querySelector('[data-bots-voice-dock][data-mode="collapsed"]') !== null`);
	});
});
