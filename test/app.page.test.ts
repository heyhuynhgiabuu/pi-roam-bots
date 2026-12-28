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
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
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

	it("opens a bot with decoupled voice bridge, renames bot, edits Persona & Memory v2 inline, and shows Memory Saved Toast + Undo", async () => {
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

		// Verify decoupled work.voice phase bridge reacts to global state + CustomEvent without work.voice installed
		await page.browser.evaluate<void>(`(() => {
			globalThis.__piWorkVoiceState = { getPhase: (s) => (s === ${JSON.stringify(created.session)} ? "listening" : undefined) };
			window.dispatchEvent(new Event("work.voice:phase"));
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") === null`);

		await page.browser.evaluate<void>(`(() => {
			globalThis.__piWorkVoiceState = { getPhase: () => "idle" };
			window.dispatchEvent(new Event("work.voice:phase"));
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);

		// Verify developerMode ComposerFooterView preserves location button
		await page.browser.wait(`document.querySelector("[data-sessions-location]") !== null`);

		// Verify coding double-header is hidden if present
		const doubleHeaderHidden = await page.browser.evaluate<boolean>(`(() => {
			const el = document.querySelector("[data-coding-session-header]");
			return el === null || getComputedStyle(el).display === "none";
		})()`);
		assert.equal(doubleHeaderHidden, true, "coding session header must be hidden inside Bots view");

		// Quiet Memory Saved Toast + 1-tap Undo when a new note arrives AFTER initial load (simulating bot remember tool)
		await asOwner(page, async (ctx) => {
			const bm = await ctx.get(BotMemoryNotes, { session: created.session as SessionId });
			await bm.add({ text: "Prefers black coffee" }, ctx);
		});
		await page.browser.wait(`document.querySelector("[data-bots-memory-toast]") !== null`);
		const toastText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-memory-toast]")?.textContent ?? ""`,
		);
		assert.ok(toastText.includes("Prefers black coffee"), `unexpected toast text: ${toastText}`);

		// Click Undo in toast -> note is forgotten on server and toast disappears
		await page.browser.click("[data-bots-memory-toast-undo]");
		await page.browser.wait(`document.querySelector("[data-bots-memory-toast]") === null`);
		const notesAfterUndo = await asOwner(page, async (ctx) => {
			const bm = await ctx.get(BotMemoryNotes, { session: created.session as SessionId });
			return (await bm.promptBundle({}, ctx)).botNotes;
		});
		assert.equal(notesAfterUndo.length, 0, "Undo in memory toast should remove the newly remembered note");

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

		// Verify Desktop BotPanel tabs, top-level ModelPicker (developerMode), and absent SessionVoiceSettings fallback
		const desktopPanelLayout = await page.browser.evaluate<{
			tabBarHeight: number;
			tabBarClipped: boolean;
			tabCount: number;
			minTabHeight: number;
			maxTabHeight: number;
			anyTabOverflow: boolean;
			hasModelPicker: boolean;
			modelPickerHeight: number;
			hasVoiceSettings: boolean;
			hasRenameInput: boolean;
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
				hasVoiceSettings: document.querySelector("[data-bots-voice-settings]") !== null,
				hasRenameInput: document.querySelector("[data-bots-rename-input]") !== null,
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
		assert.equal(desktopPanelLayout.hasModelPicker, true, "developerMode BotPanel should show top-level ModelPicker");
		assert.ok(
			desktopPanelLayout.modelPickerHeight > 0 && desktopPanelLayout.modelPickerHeight <= 110,
			`Model picker field must stay compact, got ${desktopPanelLayout.modelPickerHeight}px`,
		);
		assert.equal(desktopPanelLayout.hasVoiceSettings, false, "without work.voice, BotPanel omits SessionVoiceSettings cleanly");
		assert.equal(desktopPanelLayout.hasRenameInput, true, "editable user should see Bot Rename input in Identity tab");

		// Bot Rename validation: empty name shows error; valid rename updates header & sidebar
		await page.browser.evaluate<void>(`(() => {
			const input = document.querySelector("[data-bots-rename-input]");
			if (input) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "   ");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
			const btns = Array.from(document.querySelectorAll("[data-bots-panel] button")).filter((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btns[0]?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Enter a name for the bot.")`,
		);

		await page.browser.evaluate<void>(`(() => {
			const input = document.querySelector("[data-bots-rename-input]");
			if (input) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "Jarvis Renamed");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
			const btns = Array.from(document.querySelectorAll("[data-bots-panel] button")).filter((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btns[0]?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-session-header]")?.textContent ?? "").includes("Jarvis Renamed")`,
		);

		// Persona textarea sits directly inside Identity tab in developerMode; edit & save
		await page.browser.wait(`document.querySelector("[data-bots-panel] textarea") !== null`);
		await page.browser.type("[data-bots-panel] textarea", " + updated");
		await page.browser.evaluate<void>(`(() => {
			const btns = Array.from(document.querySelectorAll("[data-bots-panel] button")).filter((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			btns.at(-1)?.click();
		})()`);
		await page.browser.wait(`(document.querySelector("[data-bots-panel]")?.textContent ?? "").includes("Saved")`);

		// Switch to Memory tab -> add structured note -> inline edit note -> verify server update
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Memory",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-memory-tab]") !== null`);
		await page.browser.type(
			'[data-bots-memory-tab] input[type="text"], [data-bots-memory-tab] input:not([type])',
			"No spicy food",
		);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-memory-tab] button")).find((b) =>
				(b.textContent ?? "").trim() === "Add",
			);
			btn?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-memory-tab]")?.textContent ?? "").includes("No spicy food")`,
		);

		// Click memory chip to edit inline -> update text -> Save
		await page.browser.click("[data-bots-memory-edit]");
		await page.browser.wait(`document.querySelector("[data-bots-memory-edit-input]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const input = document.querySelector("[data-bots-memory-edit-input]");
			if (input) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "Mild spice only for kids");
				input.dispatchEvent(new Event("input", { bubbles: true }));
			}
			const saveBtn = Array.from(document.querySelectorAll("[data-bots-memory-tab] form button")).find((b) =>
				(b.textContent ?? "").trim() === "Save",
			);
			saveBtn?.click();
		})()`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-memory-tab]")?.textContent ?? "").includes("Mild spice only for kids")`,
		);

		const notesOnServer = await asOwner(page, async (ctx) => {
			const bm = await ctx.get(BotMemoryNotes, { session: created.session as SessionId });
			return (await bm.promptBundle({}, ctx)).botNotes;
		});
		assert.equal(notesOnServer.length, 1);
		assert.equal(notesOnServer[0]!.text, "Mild spice only for kids");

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

		await page.browser.wait(
			`Array.from(document.querySelectorAll("button")).some((b) => (b.textContent ?? "").trim().startsWith("Reports"))`,
		);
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

	it("renders Contacts-first Home, bottom tabs, sheet Drawer Back-close, full developerMode SessionStrip, and 3-tab BotPanel on PHONE", async () => {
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
		await page.browser.wait(`document.querySelector('[data-bots-strip-mode="full"]') !== null`);

		const mobileSessionChecks = await page.browser.evaluate<{
			hasBottomTabs: boolean;
			hasDesktopHeader: boolean;
			hasFullStripAdd: boolean;
		}>(`({
			hasBottomTabs: document.querySelector("[data-bots-mobile-tabs]") !== null,
			hasDesktopHeader: document.querySelector("[data-bots-session-header]") !== null,
			hasFullStripAdd: document.querySelector("[data-coding-add]") !== null,
		})`);
		assert.equal(mobileSessionChecks.hasBottomTabs, false, "mobile bottom tabs must hide inside chat session");
		assert.equal(mobileSessionChecks.hasDesktopHeader, false, "desktop botHeader must fold into TitleBar on phone");
		assert.equal(mobileSessionChecks.hasFullStripAdd, true, "developerMode PHONE session must preserve full SessionStrip +");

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

		// Open a dev `part` pane in developerMode, then switch to Consumer Mode:
		// the active `part` tab MUST stay visible & closable so the user is never stranded away from Chat.
		await page.browser.click("[data-coding-add]");
		await page.browser.wait(`document.querySelector("[data-coding-add-item]") !== null`);
		await page.browser.click("[data-coding-add-item]");
		await page.browser.wait(`document.querySelector("[data-coding-chip-close]") !== null`);

		await page.browser.evaluate<void>(`(() => {
			localStorage.setItem("work.bots.devMode", "0");
			window.dispatchEvent(new CustomEvent("work.bots.devMode.change"));
		})()`);
		await page.browser.wait(`document.querySelector('[data-bots-strip-mode="consumer"]') !== null`);
		const strandedChecks = await page.browser.evaluate<{
			hasCloseBtn: boolean;
			hasAddBtn: boolean;
			chipCount: number;
		}>(`({
			hasCloseBtn: document.querySelector("[data-coding-chip-close]") !== null,
			hasAddBtn: document.querySelector("[data-coding-add]") !== null,
			chipCount: document.querySelectorAll("[data-coding-chip]").length,
		})`);
		assert.equal(strandedChecks.hasCloseBtn, true, "Active part tab must stay closable in Consumer Mode");
		assert.equal(strandedChecks.hasAddBtn, false, "Consumer Mode must still hide dev + when no widget/doc exists");
		assert.equal(strandedChecks.chipCount, 2, "Strip must keep Chat + the active shown part tab");

		// Close the active part tab -> returns to Chat and strip disappears cleanly (null)
		await page.browser.click("[data-coding-chip-close]");
		await page.browser.wait(`document.querySelector("[data-coding-strip]") === null`);
	});

	it("preserves CodingApp PHONE top-padding reset (0px), full SessionStrip +, and ComposerFooter location/figures", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: PHONE }, context);
		const created = await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Coding Parity Session" }, ctx);
		});
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);

		await page.open(`/w/${pi}/${created.session}?app=${CodingApp}`);
		await page.browser.wait(`document.querySelector('[data-bots-strip-mode="full"]') !== null`);
		await page.browser.wait(`document.querySelector("[data-sessions-location]") !== null`);

		const codingChecks = await page.browser.evaluate<{
			framePaddingTop: string;
			hasAddBtn: boolean;
			hasLocation: boolean;
			hasFigures: boolean;
		}>(`(() => {
			const frame = document.querySelector("[data-coding-session]");
			const footer = document.querySelector("[data-composer-footer]");
			return {
				framePaddingTop: frame ? getComputedStyle(frame).paddingTop : "",
				hasAddBtn: document.querySelector("[data-coding-add]") !== null,
				hasLocation: document.querySelector("[data-sessions-location]") !== null,
				hasFigures: (footer?.textContent ?? "").includes("$0.00"),
			};
		})()`);
		assert.equal(codingChecks.framePaddingTop, "0px", "CodingApp phone frame must keep 0px top padding above strip");
		assert.equal(codingChecks.hasAddBtn, true, "CodingApp phone strip must keep + button");
		assert.equal(codingChecks.hasLocation, true, "CodingApp ComposerFooter must keep location button");
		assert.equal(codingChecks.hasFigures, true, "CodingApp ComposerFooter must keep token/cost figures");
	});

	it("hides dev SessionStripView entries when empty, shows only widgets/docs when present, and hides ComposerFooter location/figures in Consumer Mode on PHONE", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let wifeBotSession: SessionId | undefined;
		let wifePersonId: Awaited<ReturnType<typeof invitedPerson>>["person"] | undefined;
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: PHONE,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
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
					wifePersonId = wife.person;
					const created = await (await server.client(wife, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						return creator.createBot(
							{ name: "Bếp Phone", role: "Nấu ăn ngon", targetWorkspace: wifeSpace, isolateBrain: true },
							r,
						);
					}, ctx);
					wifeBotSession = created.session;
					return wife;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Bếp Phone")`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-mobile-home] button")).find((b) =>
				(b.textContent ?? "").includes("Bếp Phone"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-active]") !== null`);
		await page.browser.wait(`document.querySelector("[data-composer-field]") !== null`);

		const consumerPhoneChecks = await page.browser.evaluate<{
			hasCodingStrip: boolean;
			hasCodingAdd: boolean;
			hasLocationBtn: boolean;
		}>(`({
			hasCodingStrip: document.querySelector("[data-coding-strip]") !== null,
			hasCodingAdd: document.querySelector("[data-coding-add]") !== null,
			hasLocationBtn: document.querySelector("[data-sessions-location]") !== null,
		})`);
		assert.equal(consumerPhoneChecks.hasCodingStrip, false, "Consumer Mode PHONE session with no widget/doc must return null strip");
		assert.equal(consumerPhoneChecks.hasCodingAdd, false, "Consumer Mode PHONE must hide dev Terminals/Files/New + button");
		assert.equal(consumerPhoneChecks.hasLocationBtn, false, "Consumer Mode ComposerFooter must hide technical location button");

		// Create an interactive HTML widget in Wife's bot session -> Consumer strip appears with ONLY the widget choice (zero dev entries/New...)
		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			await makeThing(
				things,
				WidgetKind,
				{
					workspace: wifeBotSession!,
					name: "Đi chợ tuần này",
					input: { html: "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><h1>Shopping</h1>" },
					by: { kind: "person", person: wifePersonId! },
				},
				ctx,
			);
		}, context);

		await page.browser.wait(`document.querySelector('[data-bots-strip-mode="consumer"] [data-coding-add]') !== null`);
		await page.browser.click('[data-bots-strip-mode="consumer"] [data-coding-add]');
		await page.browser.wait(`document.querySelector("[data-coding-add-menu]") !== null`);

		const widgetMenuChecks = await page.browser.evaluate<{
			thingNames: string[];
			devItemCount: number;
			hasNewThing: boolean;
		}>(`({
			thingNames: Array.from(document.querySelectorAll("[data-coding-add-thing]")).map((el) => (el.textContent ?? "").trim()),
			devItemCount: document.querySelectorAll("[data-coding-add-item]").length,
			hasNewThing: document.querySelector("[data-coding-add-new]") !== null,
		})`);
		assert.equal(
			widgetMenuChecks.thingNames.some((n) => n.includes("Đi chợ tuần này")),
			true,
			`Consumer strip + should show interactive widget, got: ${JSON.stringify(widgetMenuChecks.thingNames)}`,
		);
		assert.equal(widgetMenuChecks.devItemCount, 0, "Consumer strip + must hide Terminals/Debug/Changes/Files entries");
		assert.equal(widgetMenuChecks.hasNewThing, false, "Consumer strip + must hide New... developer maker");
	});

	it("renders Space grouping, zero-dev ComposerFooter, collapsed Advanced BotPanel, and Share button in Consumer Mode", async () => {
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
					// Create Wife's private Space (`Vợ`) and shared Family Space (`Gia đình`)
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
					const familySpace = await server.host.root(async (r) => {
						const things = await r.get(Things, {});
						return (
							await makeWorkspace(
								things,
								Project,
								{
									workspace: pi,
									name: "Gia đình",
									input: { folder: "/tmp", private: true },
									by: { kind: "person", person: owner.person },
								},
								r,
							)
						).workspace;
					}, ctx);
					const directSharedBot = await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						return creator.createBot({ name: "Husband Direct Share", role: "Shared from Pi root" }, r);
					}, ctx);
					const wife = await invitedPerson(
						server,
						{ name: "Vợ", in: [wifeSpace, familySpace, directSharedBot.session], role: "admin" },
						ctx,
					);
					await (await server.client(owner, ctx)).root(async (r) => {
						const ws = await r.get(Workspace, { workspace: wifeSpace });
						await withTicks(ws, "share")!.unsetRole({ party: { kind: "person", person: owner.person } }, r);
					}, ctx);
					await (await server.client(wife, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						await creator.createBot(
							{ name: "Bếp Riêng Của Vợ", role: "Thực đơn mỗi ngày", targetWorkspace: wifeSpace, isolateBrain: true },
							r,
						);
						await creator.createBot(
							{ name: "Trợ Lý Gia Đình", role: "Việc nhà chung", targetWorkspace: familySpace, isolateBrain: true },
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
		await page.browser.wait(`(document.body.textContent ?? "").includes("Trợ Lý Gia Đình")`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Husband Direct Share")`);

		const homeChecks = await page.browser.evaluate<{
			seesOwnBot: boolean;
			seesHusbandBot: boolean;
			seesDirectShareInSharedGroup: boolean;
			seesSwitchToCoding: boolean;
			seesChangeFolder: boolean;
			seesDeniedError: boolean;
			sidebarGroups: string[];
			hasRedundantSpacePrefix: boolean;
		}>(`(() => {
			const sidebarGroups = Array.from(document.querySelectorAll("aside [data-bots-space-group]")).map(
				(el) => el.getAttribute("data-bots-space-group") ?? "",
			);
			const familyGroupText =
				document.querySelector('aside [data-bots-space-group="Gia đình"]')?.textContent ?? "";
			const sharedGroupText =
				document.querySelector('aside [data-bots-space-group="Shared"]')?.textContent ?? "";
			return {
				seesOwnBot: (document.body.textContent ?? "").includes("Bếp Riêng Của Vợ"),
				seesHusbandBot: (document.body.textContent ?? "").includes("Husband Secret Ops"),
				seesDirectShareInSharedGroup: sharedGroupText.includes("Husband Direct Share"),
				seesSwitchToCoding: document.querySelector('a[aria-label="Switch to Coding"]') !== null,
				seesChangeFolder: (document.body.textContent ?? "").includes("Change folder"),
				seesDeniedError: (document.body.textContent ?? "").includes("You aren't in this workspace."),
				sidebarGroups,
				hasRedundantSpacePrefix: familyGroupText.includes("Gia đình ·"),
			};
		})()`);

		assert.equal(homeChecks.seesOwnBot, true, "Wife should see her own bot inside Vợ space");
		assert.equal(homeChecks.seesHusbandBot, false, "Wife must NEVER see Husband's private bot");
		assert.equal(
			homeChecks.seesDirectShareInSharedGroup,
			true,
			"Directly-shared Pi-root bot must appear under Shared group for non-root members, never My bots",
		);
		assert.equal(homeChecks.seesSwitchToCoding, false, "Consumer mode must hide Switch to Coding");
		assert.equal(homeChecks.seesChangeFolder, false, "Consumer mode must hide developer StartComposer Change folder");
		assert.equal(homeChecks.seesDeniedError, false, "Wife must never hit a workspace denied error");
		assert.deepEqual(
			homeChecks.sidebarGroups,
			["Gia đình", "Vợ", "Shared"],
			"Non-root sidebar must sort own Spaces first and place directly-shared Pi-root bots under Shared (never My bots)",
		);
		assert.equal(homeChecks.hasRedundantSpacePrefix, false, "Grouped bot rows must omit redundant 'Gia đình ·' prefix");

		// Open Bếp Riêng Của Vợ -> verify Welcome Card & Consumer ComposerFooter hides location/figures
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Bếp Riêng Của Vợ"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);
		await page.browser.wait(`document.querySelector("[data-composer-field]") !== null`);

		const consumerFooterHasLocation = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-sessions-location]") !== null`,
		);
		assert.equal(consumerFooterHasLocation, false, "Consumer Mode must hide technical location button in ComposerFooter");

		// Open Bot info -> Identity tab tucks ModelPicker & Persona inside collapsed Advanced options disclosure
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);

		const collapsedAdvancedChecks = await page.browser.evaluate<{
			hasAdvancedToggle: boolean;
			hasPersonaTextarea: boolean;
			hasModelPicker: boolean;
		}>(`({
			hasAdvancedToggle: document.querySelector("[data-bots-advanced-toggle]") !== null,
			hasPersonaTextarea: document.querySelector("[data-bots-panel] textarea") !== null,
			hasModelPicker: document.querySelector("[data-bots-model-picker]") !== null,
		})`);
		assert.equal(collapsedAdvancedChecks.hasAdvancedToggle, true, "Consumer Mode BotPanel should show Advanced options toggle");
		assert.equal(collapsedAdvancedChecks.hasPersonaTextarea, false, "Persona textarea should be tucked inside collapsed Advanced options");
		assert.equal(collapsedAdvancedChecks.hasModelPicker, false, "ModelPicker should be tucked inside collapsed Advanced options");

		// Expanding Advanced options reveals Persona textarea cleanly
		await page.browser.click("[data-bots-advanced-toggle]");
		await page.browser.wait(`document.querySelector("[data-bots-panel] textarea") !== null`);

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
