import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, describe, it } from "node:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	defineSummary,
	EpochMs,
	idOf,
	int,
	LocaleChoice,
	MyMarks,
	obj,
	opt,
	type PiRoamPrincipal,
	plugin,
	type SessionId,
	sessionOf,
	str,
	ThingsList,
	until,
	uuidv7,
	viewer,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { SessionSearch } from "@earendil-works/pi-roam/v1/search";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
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
import { BOT_TEMPLATES } from "../bot-templates.ts";
import { AUTOMATION_KIND, BotCreator, BotMemory, BotMemoryNotes, BotsApp, REMEMBER_TOOL_NAME } from "../contract.ts";
import { DAILY_MINUTES } from "../routine-schedule.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOTS_HOME = `/?app=${BotsApp}`;

let page: OpenedPage | undefined;
const tempDirs: string[] = [];

const STUB_AUTO_PLUGIN = plugin("badlogic.automation");
const STUB_AUTO_MESSAGES = STUB_AUTO_PLUGIN.messages({
	en: { kindTitle: "Schedule", tickRead: "Read" },
	vi: { kindTitle: "Lịch", tickRead: "Xem" },
});
const StubScheduleSummary = defineSummary({
	version: 1,
	schema: obj({ rank: int(), nextAt: int() }),
	fields: ["rank", "nextAt"],
});
const StubScheduleKind = STUB_AUTO_PLUGIN.thing("schedule", {
	version: 1,
	make: { atLeast: viewer },
	input: obj({ task: str(), every: int(), first: opt(EpochMs) }),
	state: {
		task: str(),
		timing: obj({ every: int(), first: opt(EpochMs) }),
		wakes: int(),
	},
	methods: {},
	ticks: {
		read: {
			label: STUB_AUTO_MESSAGES.message("tickRead"),
			gives: ["task", "timing", "wakes"],
			atLeast: viewer,
		},
	},
	summary: StubScheduleSummary,
});

function createStubAutomationPlugin(): string {
	const parentDir = mkdtempSync(join(tmpdir(), "stub-auto-root-"));
	tempDirs.push(parentDir);
	symlinkSync(join(ROOT, "node_modules"), join(parentDir, "node_modules"), "dir");
	const dir = join(parentDir, "stub-auto");
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "plugin.json"),
		JSON.stringify({
			name: "badlogic.automation",
			version: "0.1.0",
			title: "Automation Stub",
			description: "Stub automation schedule plugin for tests.",
			requires: ["pi.things", "pi.sessions"],
		}),
	);
	writeFileSync(
		join(dir, "plugin.ts"),
		`import { plugin } from "@earendil-works/pi-roam/v1";\nexport const autoPlugin = plugin("badlogic.automation");\n`,
	);
	writeFileSync(
		join(dir, "messages.ts"),
		`import { autoPlugin } from "./plugin.ts";\nexport const messages = autoPlugin.messages({ en: { kindTitle: "Schedule", tickRead: "Read" }, vi: { kindTitle: "Lịch", tickRead: "Xem" } });\n`,
	);
	writeFileSync(
		join(dir, "contract.ts"),
		`import { defineSummary, EpochMs, int, obj, opt, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { autoPlugin } from "./plugin.ts";

export const ScheduleSummary = defineSummary({
	version: 1,
	schema: obj({ rank: int(), nextAt: int() }),
	fields: ["rank", "nextAt"],
});

export const ScheduleKind = autoPlugin.thing("schedule", {
	version: 1,
	make: { atLeast: viewer },
	input: obj({ task: str(), every: int(), first: opt(EpochMs) }),
	state: {
		task: str(),
		timing: obj({ every: int(), first: opt(EpochMs) }),
		wakes: int(),
	},
	methods: {},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["task", "timing", "wakes"],
			atLeast: viewer,
		},
	},
	summary: ScheduleSummary,
});
`,
	);
	writeFileSync(
		join(dir, "server.ts"),
		`import { constant, defineFacet, EpochMs, int, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { setRowFacts, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ScheduleKind } from "./contract.ts";
import { autoPlugin } from "./plugin.ts";

const ScheduleValue = autoPlugin.thingValue(ScheduleKind, "value", {
	version: 1,
	schema: obj({ task: str(), every: int(), first: opt(EpochMs) }),
	empty: { task: "", every: 0 },
});

export default defineFacet((host) => {
	thingServer(host, ScheduleKind, {
		values: [ScheduleValue],
		making: async ({ thing, input }, ctx) => {
			await ScheduleValue.start(
				thing,
				{ task: input.task, every: input.every, ...(input.first === undefined ? {} : { first: input.first }) },
				ctx,
			);
		},
		made: async ({ thing }, ctx) => {
			await setRowFacts(
				await ctx.get(Things, {}),
				ScheduleKind,
				{ row: thing, summary: { rank: 0, nextAt: Date.now() + 60_000 } },
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const val = ScheduleValue.at(self, thing);
			return {
				task: () => self.derive([val.value], ([v]) => v.task),
				timing: () =>
					self.derive([val.value], ([v]) => ({
						every: v.every,
						...(v.first === undefined ? {} : { first: v.first }),
					})),
				wakes: () => constant(0),
			};
		},
	});
});
`,
	);
	writeFileSync(
		join(dir, "web.tsx"),
		`import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, thingPage, type ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import { ScheduleKind } from "./contract.ts";
import { messages } from "./messages.ts";

const READ = ["task", "timing", "wakes"] as const;

function ScheduleSettings({ held }: ThingSettingsProps<typeof ScheduleKind, typeof READ>) {
	return (
		<div data-stub-schedule-settings="">
			<div>{held.data.task}</div>
			<div>{\`every:\${held.data.timing.every}\`}</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, ScheduleKind, {
		title: messages.message("kindTitle"),
		icon: CalendarMonthIcon,
		views: [],
		settings: { component: ScheduleSettings, read: READ },
	});
});
`,
	);
	return dir;
}

function createStubSharedPhoneBarPlugin(): string {
	const parentDir = mkdtempSync(join(tmpdir(), "stub-phonebar-root-"));
	tempDirs.push(parentDir);
	symlinkSync(join(ROOT, "node_modules"), join(parentDir, "node_modules"), "dir");
	const dir = join(parentDir, "stub-phonebar");
	mkdirSync(dir, { recursive: true });
	writeFileSync(
		join(dir, "plugin.json"),
		JSON.stringify({
			name: "stub.phonebar",
			version: "0.1.0",
			title: "Shared Phone Bar Stub",
			description: "Stub plugin contributing HostPhoneRail for Radius shared phone bar tests.",
			requires: ["pi.chrome"],
		}),
	);
	writeFileSync(
		join(dir, "web.tsx"),
		`import { defineFacet } from "@earendil-works/pi-roam/v1";
import { HostPhoneRail } from "@earendil-works/pi-roam/v1/web/chrome";

export default defineFacet((_host, self) => {
	self.contribute(HostPhoneRail, 8);
	if (typeof document !== "undefined") {
		const style = document.documentElement.style;
		style.setProperty("--safe-area-inset-top", "44px");
		style.setProperty("--safe-area-inset-right", "0px");
		style.setProperty("--safe-area-inset-bottom", "34px");
		style.setProperty("--safe-area-inset-left", "0px");
		style.setProperty("--titlebar-area-x", "48px");
		style.setProperty("--titlebar-area-y", "0px");
		style.setProperty("--titlebar-area-width", "calc(100vw - 96px)");
		style.setProperty("--titlebar-area-height", "44px");
	}
});
`,
	);
	return dir;
}

async function asOwner<T>(p: OpenedPage, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await p.server.client(p.as, context)).root(fn, context);
}

afterEach(async () => {
	await page?.close(context);
	page = undefined;
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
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

		// Standalone phone regression: no shared phone bar, work.bots.menu mounts in title-bar items slot, drawer inset: 0
		await page.browser.wait(`document.querySelector('button[aria-label="Open sidebar"]') !== null`);
		const standaloneChecks = await page.browser.evaluate<{
			hasSharedPhoneBar: boolean;
			menuInItemsSlot: boolean;
		}>(`({
			hasSharedPhoneBar: document.querySelector("[data-shared-phone-bar]") !== null,
			menuInItemsSlot: document.querySelector('[data-title-bar-slot="items"] button[aria-label="Open sidebar"]') !== null,
		})`);
		assert.equal(standaloneChecks.hasSharedPhoneBar, false, "standalone phone must not mount [data-shared-phone-bar]");
		assert.equal(standaloneChecks.menuInItemsSlot, true, "standalone phone must mount work.bots.menu inside items slot");

		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") !== null`);
		const standaloneDrawerTop = await page.browser.evaluate<number>(
			`document.querySelector("[data-bots-drawer]")?.parentElement?.getBoundingClientRect().top ?? -1`,
		);
		assert.equal(standaloneDrawerTop, 0, "standalone drawer viewport must start at top: 0");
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

	it("declutters BotFormSheet in Consumer Mode behind collapsed toggles while preserving template persona on submit", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: DESKTOP,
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
					return invitedPerson(server, { name: "Vợ", in: [wifeSpace], role: "admin" }, ctx);
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector('button[aria-label="New bot"]') !== null`);
		await page.browser.click('button[aria-label="New bot"]');
		await page.browser.wait(`document.querySelector("[data-bots-toggle-look]") !== null`);

		const initialForm = await page.browser.evaluate<{
			hasLookToggle: boolean;
			hasPersonalityToggle: boolean;
			hasTextarea: boolean;
			hasShapeChips: boolean;
		}>(`({
			hasLookToggle: document.querySelector("[data-bots-toggle-look]") !== null,
			hasPersonalityToggle: document.querySelector("[data-bots-toggle-personality]") !== null,
			hasTextarea: document.querySelector("textarea") !== null,
			hasShapeChips: (document.body.textContent ?? "").includes("Expression"),
		})`);
		assert.equal(initialForm.hasLookToggle, true);
		assert.equal(initialForm.hasPersonalityToggle, true);
		assert.equal(initialForm.hasTextarea, false, "Consumer create form must collapse persona textarea by default");
		assert.equal(initialForm.hasShapeChips, false, "Consumer create form must collapse AvatarPicker by default");

		// Pick template chip "Bếp Nhà" and click Create bot in 1 tap without expanding toggles
		await page.browser.evaluate<void>(`(() => {
			const chip = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bếp Nhà",
			);
			chip?.click();
		})()`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Create bot",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-session-header]")?.textContent ?? "").includes("Bếp Nhà")`,
		);

		const createdSession = await page.browser.evaluate<string>(`(() => {
			const matches = location.pathname.match(/[0-9a-f-]{36}/g);
			return matches && matches.length > 0 ? matches[matches.length - 1] : "";
		})()`);
		assert.ok(createdSession.length > 0);

		const savedPersona = await asOwner(page, async (ctx) => {
			const list = await ctx.get(ThingsList, {
				workspace: createdSession as SessionId,
				kind: InstructionsKind.name,
				from: "",
			});
			const own = (await until(list.list, (l) => l.rows.some((r) => r.from === null), within("inst", ctx))).rows.findLast(
				(r) => r.from === null,
			)!;
			const inst = await ctx.get(InstructionsKind.contract, {
				workspace: createdSession as SessionId,
				thing: idOf(InstructionsKind, own)!,
			});
			return until(withTicks(inst, "read")!.text, (v) => v.length > 0, within("inst text", ctx));
		});
		const expectedPersona = BOT_TEMPLATES.find((t) => t.id === "kitchen-chef")!.persona;
		assert.equal(savedPersona, expectedPersona, "Collapsed template creation must preserve full template persona");
	});

	it("surfaces AllArtifacts in Reports Library, BotPanel Library, and HostedView sticky Back bar (including DirectSessionRootCollector)", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: DESKTOP,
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
					const directBot = await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						return creator.createBot({ name: "Shared Planner", role: "Family schedule" }, r);
					}, ctx);
					const wife = await invitedPerson(
						server,
						{ name: "Vợ", in: [wifeSpace, directBot.session], role: "editor" },
						ctx,
					);

					// Own bot with a Widget and Document
					const wifeBot = await (await server.client(wife, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						return creator.createBot({ name: "Bếp Nhà Vợ", targetWorkspace: wifeSpace }, r);
					}, ctx);
					await server.host.root(async (r) => {
						const things = await r.get(Things, {});
						await makeThing(
							things,
							WidgetKind,
							{
								workspace: wifeBot.session,
								name: "Đi chợ cuối tuần",
								input: { html: "<!doctype html><h1>Groceries</h1>" },
								by: { kind: "person", person: wife.person },
							},
							r,
						);
						await makeThing(
							things,
							DocumentKind,
							{
								workspace: wifeBot.session,
								name: "Thực đơn tuần",
								input: { markdown: "# Weekly Menu" },
								by: { kind: "person", person: wife.person },
							},
							r,
						);
						// Directly-shared bot widget (must be collected by DirectSessionRootCollector!)
						await makeThing(
							things,
							WidgetKind,
							{
								workspace: directBot.session,
								name: "Shared Checklist",
								input: { html: "<!doctype html><h1>Checklist</h1>" },
								by: { kind: "person", person: owner.person },
							},
							r,
						);
						// Plain non-bot Coding session widget in Wife's space (must NEVER leak into Library!)
						const codingWs = await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: wifeSpace,
								name: "Wife Coding Session",
								input: {},
								by: { kind: "person", person: wife.person },
							},
							r,
						);
						await makeThing(
							things,
							WidgetKind,
							{
								workspace: codingWs.workspace,
								name: "Coding Internal Widget",
								input: { html: "<!doctype html><h1>Dev</h1>" },
								by: { kind: "person", person: wife.person },
							},
							r,
						);
					}, ctx);
					return wife;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Bếp Nhà Vợ")`);
		// Home stays ultra-clean (NO artifacts strip on Home)
		const homeHasLibrary = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-library]") !== null`,
		);
		assert.equal(homeHasLibrary, false, "Home must stay contacts-only without an artifacts strip");

		// Open Reports -> Boards & Docs Library shows bot widgets/docs + DirectSessionRootCollector widget, excludes Coding widget
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim().startsWith("Reports"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-library]") !== null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-library]")?.textContent ?? "").includes("Shared Checklist")`,
		);

		const libraryText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-library]")?.textContent ?? ""`,
		);
		assert.ok(libraryText.includes("Đi chợ cuối tuần"));
		assert.ok(libraryText.includes("Thực đơn tuần"));
		assert.ok(libraryText.includes("Shared Checklist"));
		assert.equal(libraryText.includes("Coding Internal Widget"), false, "Coding session artifacts must never leak into Consumer Library");

		// Click "Shared Checklist" -> opens HostedView with sticky Back bar naming "Shared Planner"
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-library] button")).find((b) =>
				(b.textContent ?? "").includes("Shared Checklist"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-thing-header]") !== null`);
		const backText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-thing-header]")?.textContent ?? ""`,
		);
		assert.ok(backText.includes("Shared Planner"), `Sticky header must name parent bot, got: ${backText}`);
		assert.ok(backText.includes("Shared Checklist"), `Sticky header must show artifact title, got: ${backText}`);

		// Click Back -> returns directly to Shared Planner session
		await page.browser.click("[data-bots-thing-back]");
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		const sessionHeader = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-session-header]")?.textContent ?? ""`,
		);
		assert.ok(sessionHeader.includes("Shared Planner"));

		// Open BotPanel -> Share & More -> Boards & docs lists "Shared Checklist"
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").includes("Share"),
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel-artifacts]") !== null`);
		const panelLibText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-panel-artifacts]")?.textContent ?? ""`,
		);
		assert.ok(panelLibText.includes("Shared Checklist"));
	});

	it("renders Reports Library, Search trigger, BotPanel artifacts, and HostedView Back bar cleanly on PHONE", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage({ plugins: [ROOT], as: machineOwner, viewport: PHONE }, context);
		const created = await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Phone Chef", role: "Meals" }, ctx);
		});
		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const owner = await machineOwner(page!.server, ctx);
			await makeThing(
				things,
				DocumentKind,
				{
					workspace: created.session,
					name: "Mobile Meal Plan",
					input: { markdown: "# Plan" },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
		}, context);

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-home]") !== null`);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-home] [data-bots-search-trigger]") !== null`);

		// Navigate to Reports via bottom tab -> open Mobile Meal Plan -> verify sticky Back bar on PHONE
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-mobile-tabs] button")).find((b) =>
				(b.textContent ?? "").includes("Reports"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-library]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-library] button")).find((b) =>
				(b.textContent ?? "").includes("Mobile Meal Plan"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-thing-header]") !== null`);
		const headerText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-thing-header]")?.textContent ?? ""`,
		);
		assert.ok(headerText.includes("Phone Chef"));
		assert.ok(headerText.includes("Mobile Meal Plan"));

		await page.browser.click("[data-bots-thing-back]");
		await page.browser.wait(`document.querySelector("[data-bots-session-active]") !== null`);
	});

	it("searches bots locally and message hits via SessionSearch while excluding Coding sessions in Consumer Mode", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let botSession: SessionId | undefined;
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					const botProvider = await testModelProvider(
						server,
						{
							workspace: pi,
							by: owner,
							script: ["Canh chua cá lóc rất ngon!"],
						},
						ctx,
					);
					const codingProvider = await testModelProvider(
						server,
						{
							workspace: pi,
							by: owner,
							script: ["Canh chua coding secret"],
						},
						ctx,
					);
					const botModel = { provider: botProvider, model: ids.model("faux-1"), thinking: "off" } as const;
					const codingModel = { provider: codingProvider, model: ids.model("faux-1"), thinking: "off" } as const;
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						const bot = await creator.createBot(
							{ name: "Bếp Tìm Kiếm", role: "Gợi ý món ngon", model: botModel },
							r,
						);
						botSession = bot.session;
						await creator.createBot({ name: "Empty Helper", role: "Trợ lý trống" }, r);
					}, ctx);

					// Also create a plain Coding session with a matching phrase
					const codingSession = await server.host.root(async (r) => {
						const things = await r.get(Things, {});
						const made = await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: pi,
								name: "Secret Coding Session",
								input: { model: codingModel },
								by: { kind: "person", person: owner.person },
							},
							r,
						);
						return sessionOf(made.workspace);
					}, ctx);

					const sendAndWait = async (sess: SessionId, prompt: string, expectedReply: string) => {
						const { AgentConversation } = await import("@earendil-works/pi-roam/v1/sessions");
						const { uuidv7 } = await import("@earendil-works/pi-roam/v1");
						await (await server.client(owner, ctx)).root(async (r) => {
							const tl = await r.get(ThingsList, { workspace: sess, kind: AgentKind.name, from: "" });
							const [row] = (await until(tl.list, (l) => l.rows.length > 0, within("agent", r))).rows;
							const agent = await r.get(AgentKind.contract, { workspace: sess, thing: idOf(AgentKind, row!)! });
							const main = (await until(agent.main, (k) => k !== null, within("main", r)))!;
							const feed = await r.get(AgentConversation, { session: sess, conversation: main });
							await withTicks(feed, "send")!.submit({ parts: [prompt], whenBusy: "steer", requestId: uuidv7() }, r);
							await until(
								withTicks(feed, "read")!.view,
								(v) => JSON.stringify(v).includes(expectedReply),
								within("reply", r),
							);
						}, ctx);
					};
					await sendAndWait(botSession!, "Hôm nay ăn gì?", "Canh chua cá lóc rất ngon!");
					await sendAndWait(codingSession, "Coding test", "Canh chua coding secret");
					// Wait for pi.search background indexer to commit both transcripts before opening UI.
					await (await server.client(owner, ctx)).root(async (r) => {
						const ss = await r.get(SessionSearch, {});
						for (let attempt = 0; attempt < 40; attempt++) {
							const hits = await ss.search({ query: "Canh chua", limit: 20 }, r);
							const hitSessions = new Set(hits.map((h) => h.session));
							if (hitSessions.has(botSession!) && hitSessions.has(codingSession)) return;
							await new Promise((resolve) => setTimeout(resolve, 100));
						}
						throw new Error("Timed out waiting for SessionSearch to index both sessions");
					}, ctx);
					return owner;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.evaluate<void>(`(() => {
			localStorage.setItem("work.bots.devMode", "0");
			window.dispatchEvent(new CustomEvent("work.bots.devMode.change"));
		})()`);
		await page.browser.wait(`document.querySelector('button[aria-label="New bot"]') !== null`);
		await page.browser.wait(`document.querySelector("[data-bots-search-trigger]") !== null`);
		await page.browser.click("[data-bots-search-trigger]");
		await page.browser.wait(`document.querySelector("[data-bots-search-sheet]") !== null`);

		// 1. Instant local match over bots (works even for empty bot by role)
		await page.browser.type("[data-bots-search-input]", "Trợ lý trống");
		await page.browser.wait(
			`(document.querySelector("[data-bots-search-sheet]")?.textContent ?? "").includes("Empty Helper")`,
		);

		// 2. Debounced SessionSearch query -> shows bot hit and excludes Coding session in Consumer Mode
		await page.browser.evaluate<void>(`(() => {
			const input = document.querySelector("[data-bots-search-input]");
			if (input instanceof HTMLInputElement) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				input.focus();
			}
		})()`);
		await page.browser.type("[data-bots-search-input]", "Canh chua");
		await page.browser.wait(`document.querySelector("[data-bots-search-hit]") !== null`);
		const searchText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-search-sheet]")?.textContent ?? ""`,
		);
		assert.ok(searchText.includes("Canh chua cá lóc"), `Expected bot snippet, got: ${searchText}`);
		assert.equal(searchText.includes("Secret Coding Session"), false, "Consumer search must exclude Coding sessions");

		// Click message hit -> closes search sheet and opens Bếp Tìm Kiếm
		await page.browser.click(`[data-bots-search-hit="${botSession}"]`);
		await page.browser.wait(`document.querySelector("[data-bots-search-sheet]") === null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-session-header]")?.textContent ?? "").includes("Bếp Tìm Kiếm")`,
		);
	});

	it("renders localized remember toolCard in live transcript without raw tool name or rejected secret text", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		const rejectedSecret = "sk-proj1234567890abcdef123456";
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					const provider = await testModelProvider(
						server,
						{
							workspace: pi,
							by: owner,
							script: [
								callAnswer(REMEMBER_TOOL_NAME, { text: "Thích trà sữa ít đường" }),
								callAnswer(REMEMBER_TOOL_NAME, { text: rejectedSecret }),
								"All noted!",
							],
						},
						ctx,
					);
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						await creator.createBot({
							name: "Tool Card Bot",
							model: { provider, model: ids.model("faux-1"), thinking: "off" },
						}, r);
					}, ctx);
					return owner;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Tool Card Bot")`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Tool Card Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);
		await page.browser.click("[data-bots-welcome] button");
		await page.browser.wait(`(document.body.textContent ?? "").includes("All noted!")`);

		// Run summary shows localized "Remembered 2 notes" and never raw tool name or secret
		await page.browser.wait(`(document.body.textContent ?? "").includes("Remembered")`);
		const transcriptBeforeExpand = await page.browser.evaluate<string>(`document.body.textContent ?? ""`);
		assert.equal(transcriptBeforeExpand.includes(REMEMBER_TOOL_NAME), false);
		assert.equal(transcriptBeforeExpand.includes(rejectedSecret), false);

		// Expand steps view -> shows safe note + fixed safe blocked message, NEVER raw rejectedSecret or JSON input
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").includes("Remembered"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Thích trà sữa ít đường")`);
		const expandedText = await page.browser.evaluate<string>(`document.body.textContent ?? ""`);
		assert.ok(expandedText.includes("Not saved (sensitive or invalid)"));
		assert.equal(expandedText.includes(REMEMBER_TOOL_NAME), false);
		assert.equal(expandedText.includes(rejectedSecret), false);
	});

	it("hides automations when badlogic.automation is absent, renders truthful BotCapabilities, and supports RememberRoutineButton", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let botSession: SessionId | undefined;
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: DESKTOP,
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					const provider = await testModelProvider(
						server,
						{
							workspace: pi,
							by: owner,
							script: ["Noted your routine!"],
						},
						ctx,
					);
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						const created = await creator.createBot(
							{
								name: "Capability Bot",
								role: "Household",
								model: { provider, model: ids.model("faux-1"), thinking: "off" },
							},
							r,
						);
						botSession = created.session;
					}, ctx);
					return owner;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Capability Bot")`);

		// Even in developerMode, Automations nav in Sidebar MUST be hidden when badlogic.automation is not installed
		const sidebarHasAuto = await page.browser.evaluate<boolean>(
			`(document.querySelector("aside")?.textContent ?? "").includes("Automations")`,
		);
		assert.equal(sidebarHasAuto, false, "Automations nav must stay hidden when badlogic.automation is absent");

		// Open Capability Bot -> Bot info -> Share & More
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Capability Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").includes("Share"),
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-capabilities]") !== null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-cap-privacy]")?.textContent ?? "").includes("Private")`,
		);

		// Trap 1 fixed: [data-bots-add-routine] must NOT render without badlogic.automation
		const hasAddRoutine = await page.browser.evaluate<boolean>(
			`document.querySelector("[data-bots-add-routine]") !== null`,
		);
		assert.equal(hasAddRoutine, false, "[data-bots-add-routine] must not render without badlogic.automation");

		const caps = await page.browser.evaluate<{ env: string; privacy: string; artifacts: string }>(`({
			env: document.querySelector("[data-bots-cap-env]")?.textContent ?? "",
			privacy: document.querySelector("[data-bots-cap-privacy]")?.textContent ?? "",
			artifacts: document.querySelector("[data-bots-cap-artifacts]")?.textContent ?? "",
		})`);
		assert.equal(caps.env, "This device");
		assert.equal(caps.privacy, "Private · uses your profile");
		assert.equal(caps.artifacts, "None yet");

		// Add a Document -> artifact count updates live
		await page.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const owner = await machineOwner(page!.server, ctx);
			await makeThing(
				things,
				DocumentKind,
				{
					workspace: botSession!,
					name: "Family Grocery Note",
					input: { markdown: "# Groceries" },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
		}, context);
		await page.browser.wait(
			`(document.querySelector("[data-bots-cap-artifacts]")?.textContent ?? "") === "1 saved"`,
		);

		// Switch to Consumer Mode and open Memory tab -> RememberRoutineButton appears and sends non-dev prompt
		await page.browser.evaluate<void>(`(() => {
			localStorage.setItem("work.bots.devMode", "0");
			window.dispatchEvent(new CustomEvent("work.bots.devMode.change"));
		})()`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").includes("Memory"),
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-remember-routine]") !== null`);
		await page.browser.wait(
			`document.querySelector("[data-bots-remember-routine]")?.hasAttribute("disabled") === false`,
		);
		await page.browser.click("[data-bots-remember-routine]");
		await page.browser.wait(`(document.body.textContent ?? "").includes("Noted your routine!")`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-memory-tab]")?.textContent ?? "").includes("Asked bot to remember this preference.")`,
		);
		const transcriptText = await page.browser.evaluate<string>(`document.body.textContent ?? ""`);
		assert.equal(transcriptText.includes(".pi/skills"), false);
		assert.equal(transcriptText.includes("SKILL.md"), false);
	});

	it("creates, views in-context, and auto-closes schedules when stub badlogic.automation.schedule plugin is installed", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		const stubDir = createStubAutomationPlugin();
		let botSession: SessionId | undefined;
		page = await openPage(
			{
				plugins: [ROOT, stubDir],
				viewport: DESKTOP,
				ownServer: "stub badlogic.automation plugin",
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						const created = await creator.createBot({ name: "Routine Bot", role: "Daily helper" }, r);
						botSession = created.session;
					}, ctx);
					return owner;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.evaluate<void>(`(() => {
			localStorage.setItem("work.bots.devMode", "0");
			window.dispatchEvent(new CustomEvent("work.bots.devMode.change"));
		})()`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Routine Bot")`);
		await page.browser.wait(`(document.querySelector("aside")?.textContent ?? "").includes("Automations")`);

		// Open Routine Bot -> Bot info -> Share & More -> [data-bots-add-routine] is visible
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("aside button")).find((b) =>
				(b.textContent ?? "").includes("Routine Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-header]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("button")).find((b) =>
				(b.textContent ?? "").trim() === "Bot info",
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").includes("Share"),
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-add-routine]") !== null`);

		// Click + Tạo lịch nhắc -> pick dinner-ideas preset -> submit
		await page.browser.click("[data-bots-add-routine]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-sheet]") !== null`);
		await page.browser.click('[data-bots-routine-preset="dinner-ideas"]');
		await page.browser.click("[data-bots-routine-submit]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-sheet]") === null`);

		// Verify created schedule Thing on server has exact { task, every, first }
		const verified = await asOwner(page, async (ctx) => {
			const list = await ctx.get(ThingsList, {
				workspace: botSession!,
				kind: AUTOMATION_KIND,
				from: "",
			});
			const rows = (await until(list.list, (l) => l.rows.length > 0, within("schedule row", ctx))).rows;
			const row = rows[0]!;
			const schedId = idOf(StubScheduleKind, row)!;
			const sched = await ctx.get(StubScheduleKind.contract, { workspace: botSession!, thing: schedId });
			const read = withTicks(sched, "read")!;
			const task = await until(read.task, (v) => v.length > 0, within("sched task", ctx));
			const timing = await until(read.timing, () => true, within("sched timing", ctx));
			return { thing: row.thing, task, timing };
		});
		assert.ok(verified.task.includes("dinner"), `expected preset dinner task, got: ${verified.task}`);
		assert.equal(verified.timing.every, DAILY_MINUTES);
		assert.equal(typeof verified.timing.first, "number");
		assert.ok((verified.timing.first ?? 0) > Date.now() - 60_000);

		// Click created schedule row -> [data-bots-routine-detail] opens in-context without raw <SettingsUp> escape links
		await page.browser.wait(`document.querySelector("[data-bots-automation-row]") !== null`);
		await page.browser.click("[data-bots-automation-row]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-detail]") !== null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-routine-detail]")?.textContent ?? "").includes("every:1440")`,
		);

		// Delete via in-sheet UI button -> removes schedule, closes sheet, and stays on BotSessionView (NOT ~settings!)
		await page.browser.click("[data-bots-routine-delete]");
		await page.browser.click("[data-bots-routine-delete-confirm]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-detail]") === null`);
		await page.browser.wait(`document.querySelector("[data-bots-automation-row]") === null`);
		const afterUiDelete = await page.browser.evaluate<{ readonly path: string; readonly hasHeader: boolean }>(
			`({ path: window.location.pathname, hasHeader: document.querySelector("[data-bots-session-header]") !== null })`,
		);
		assert.equal(afterUiDelete.hasHeader, true, "UI delete must keep user on BotSessionView");
		assert.equal(afterUiDelete.path.includes("~settings"), false, "UI delete must NOT hijack to ~settings");

		// Also verify external server deletion auto-closes an open detail sheet cleanly
		await page.browser.click("[data-bots-add-routine]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-sheet]") !== null`);
		await page.browser.click('[data-bots-routine-preset="morning-brief"]');
		await page.browser.click("[data-bots-routine-submit]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-sheet]") === null`);
		await page.browser.wait(`document.querySelector("[data-bots-automation-row]") !== null`);
		const secondThingId = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-automation-row]")?.getAttribute("data-bots-automation-row") ?? ""`,
		);
		await page.browser.click("[data-bots-automation-row]");
		await page.browser.wait(`document.querySelector("[data-bots-routine-detail]") !== null`);
		await asOwner(page, async (ctx) => {
			const ws = await ctx.get(Workspace, { workspace: botSession! });
			await withTicks(ws, "move")!.removeThing({ thing: secondThingId as never }, ctx);
		});
		await page.browser.wait(`document.querySelector("[data-bots-routine-detail]") === null`);
	});

	it("applies consumer chatTextSize (14/15/16/18px) across Settings, transcript, and composer and toggles sidebar unread-only filter on PHONE", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: PHONE,
				ownServer: "chatTextSize + unreadOnly PHONE",
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					const provider = await testModelProvider(
						server,
						{
							workspace: pi,
							by: owner,
							script: ["Here is a crisp reply with 18px text!"],
						},
						ctx,
					);
					const space = await server.host.root(async (r) => {
						const things = await r.get(Things, {});
						return (
							await makeWorkspace(
								things,
								Project,
								{
									workspace: pi,
									name: "Gia Đình",
									input: { folder: "/tmp", private: true },
									by: { kind: "person", person: owner.person },
								},
								r,
							)
						).workspace;
					}, ctx);
					const wife = await invitedPerson(server, { name: "Vợ", in: [space], role: "admin" }, ctx);
					await (await server.client(wife, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						await creator.createBot(
							{
								name: "Bếp Radius",
								role: "Trợ lý nấu ăn",
								targetWorkspace: space,
								isolateBrain: true,
								model: { provider, model: ids.model("faux-1"), thinking: "off" },
							},
							r,
						);
					}, ctx);
					return wife;
				},
			},
			context,
		);

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector('[data-chat-text-size="16"]') !== null`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Bếp Radius")`);

		// Open mobile drawer -> test unread-only filter empty state + 1-click "Show all" reset + zero overflow
		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(
			`Math.abs(document.querySelector("[data-bots-drawer]")?.getBoundingClientRect().left ?? 999) < 1`,
		);
		await page.browser.wait(`document.querySelector("[data-bots-unread-toggle]") !== null`);
		const drawerOverflow = await page.browser.evaluate<boolean>(`(() => {
			const aside = document.querySelector("[data-bots-drawer] aside");
			return aside ? aside.scrollWidth > aside.clientWidth + 1 : true;
		})()`);
		assert.equal(drawerOverflow, false, "mobile drawer must not overflow horizontally on 390px iPhone");

		await page.browser.click("[data-bots-unread-toggle]");
		await page.browser.wait(`document.querySelector("[data-bots-unread-empty]") !== null`);
		await page.browser.click("[data-bots-unread-reset]");
		await page.browser.wait(`document.querySelector("[data-bots-unread-empty]") === null`);
		await page.browser.wait(`(document.querySelector("[data-bots-drawer]")?.textContent ?? "").includes("Bếp Radius")`);

		// Close drawer, open Account -> My profile -> Consumer user sees chatTextSize segmented control (NOT hidden behind devMode)
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") === null`);
		await page.browser.click("[data-account]");
		await page.browser.wait(
			`(() => { const r = document.querySelector('[data-me-section="bots-profile"]')?.getBoundingClientRect(); return r !== undefined && r.width > 0 && Math.abs(r.left) < 40; })()`,
		);
		await page.browser.click('[data-me-section="bots-profile"]');
		await page.browser.wait(
			`(() => { const p = document.querySelector('[data-me-shown="bots-profile"]'); const o = document.querySelector('[data-bots-chat-text-size-option="18"]'); if (!p || !o) return false; const r = o.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.left < 240 && p.getAnimations({ subtree: true }).every((a) => a.playState !== "running"); })()`,
		);
		const optionCount = await page.browser.evaluate<number>(
			`document.querySelectorAll("[data-bots-chat-text-size-option]").length`,
		);
		assert.equal(optionCount, 4);

		await page.browser.click('[data-bots-chat-text-size-option="18"]');
		await page.browser.wait(`document.querySelector('[data-chat-text-size="18"]') !== null`);
		const storedSize = await page.browser.evaluate<string | null>(
			`localStorage.getItem("work.bots.chatTextSize")`,
		);
		assert.equal(storedSize, "18");

		// Close Account modal & open Bếp Radius chat -> verify composer and transcript message scale to 18px
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-chat-text-size-setting]") === null`);
		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(
			`Math.abs(document.querySelector("[data-bots-drawer]")?.getBoundingClientRect().left ?? 999) < 1`,
		);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-drawer] button")).find((b) =>
				(b.textContent ?? "").includes("Bếp Radius"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-session-active]") !== null`);
		await page.browser.wait(`document.querySelector('[data-composer-field] [role="textbox"]') !== null`);

		// Send a prompt via composer and wait for assistant reply
		await page.browser.click('[data-composer-field] [role="textbox"]');
		await page.browser.type('[data-composer-field] [role="textbox"]', "Gợi ý bữa tối nhé");
		await page.browser.click("[data-composer-send]");
		await page.browser.wait(`document.querySelector('[data-transcript-user] p') !== null`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Here is a crisp reply with 18px text!")`);

		const fontSizes = await page.browser.evaluate<{
			composer: string;
			userBubbleText: string;
			answerProse: string;
			sidebarTitle: string;
		}>(`(() => {
			const textbox = document.querySelector('[data-composer-field] [role="textbox"]');
			const userMsg = document.querySelector('[data-transcript-user] p');
			const answer = document.querySelector('[data-transcript-markdown] [data-text-context="prose"], [data-transcript-markdown]');
			const title = document.querySelector("[data-bots-session-active] h1, header span");
			return {
				composer: textbox ? getComputedStyle(textbox).fontSize : "",
				userBubbleText: userMsg ? getComputedStyle(userMsg).fontSize : "",
				answerProse: answer ? getComputedStyle(answer).fontSize : "",
				sidebarTitle: title ? getComputedStyle(title).fontSize : "",
			};
		})()`);
		assert.equal(fontSizes.composer, "18px", `composer textbox should scale to 18px, got ${fontSizes.composer}`);
		assert.equal(fontSizes.userBubbleText, "18px", `user message should scale to 18px, got ${fontSizes.userBubbleText}`);
		assert.equal(fontSizes.answerProse, "18px", `assistant answer should scale to 18px, got ${fontSizes.answerProse}`);
		assert.notEqual(fontSizes.sidebarTitle, "18px", "app header/chrome must not scale to 18px");

		// Switch to 14px on PHONE -> transcript scales to 14px while coarse-pointer composer stays floored at 16px (zero iOS Safari auto-zoom)
		await page.browser.click("[data-account]");
		await page.browser.wait(
			`(() => { const r = document.querySelector('[data-me-section="bots-profile"]')?.getBoundingClientRect(); return r !== undefined && r.width > 0 && Math.abs(r.left) < 40; })()`,
		);
		await page.browser.click('[data-me-section="bots-profile"]');
		await page.browser.wait(
			`(() => { const p = document.querySelector('[data-me-shown="bots-profile"]'); const o = document.querySelector('[data-bots-chat-text-size-option="14"]'); if (!p || !o) return false; const r = o.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.left < 60 && p.getAnimations({ subtree: true }).every((a) => a.playState !== "running"); })()`,
		);
		await page.browser.click('[data-bots-chat-text-size-option="14"]');
		await page.browser.wait(`document.querySelector('[data-chat-text-size="14"]') !== null`);
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-chat-text-size-setting]") === null`);

		const fontSizes14 = await page.browser.evaluate<{
			composer: string;
			userBubbleText: string;
			answerProse: string;
		}>(`(() => {
			const textbox = document.querySelector('[data-composer-field] [role="textbox"]');
			const userMsg = document.querySelector('[data-transcript-user] p');
			const answer = document.querySelector('[data-transcript-markdown] [data-text-context="prose"], [data-transcript-markdown]');
			return {
				composer: textbox ? getComputedStyle(textbox).fontSize : "",
				userBubbleText: userMsg ? getComputedStyle(userMsg).fontSize : "",
				answerProse: answer ? getComputedStyle(answer).fontSize : "",
			};
		})()`);
		assert.equal(fontSizes14.userBubbleText, "14px", `user message should scale to 14px, got ${fontSizes14.userBubbleText}`);
		assert.equal(fontSizes14.answerProse, "14px", `assistant answer should scale to 14px, got ${fontSizes14.answerProse}`);
		assert.equal(fontSizes14.composer, "16px", `coarse-pointer composer must stay floored at 16px, got ${fontSizes14.composer}`);
	});

	it("integrates with Radius shared phone bar (HostPhoneRail), belowBar drawer, 1-tap PhoneMenu Bots profile, and 85vw drawer cap", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		const stubDir = createStubSharedPhoneBarPlugin();
		page = await openPage(
			{
				plugins: [ROOT, stubDir],
				viewport: PHONE,
				ownServer: "stub shared phone bar",
				as: machineOwner,
			},
			context,
		);
		await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			return creator.createBot({ name: "Radius Bot", role: "Helper" }, ctx);
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector("[data-shared-phone-bar]") !== null`);
		await page.browser.wait(`document.querySelector('[data-shared-phone-bar] button[aria-label="Open sidebar"]') !== null`);

		const sharedBarChecks = await page.browser.evaluate<{
			menuInItemsSlot: boolean;
			railLeftStyle: string;
			railButtonLeft: number;
		}>(`(() => {
			const bar = document.querySelector("[data-shared-phone-bar]");
			const btn = bar?.querySelector('button[aria-label="Open sidebar"]');
			const railWrap = btn?.parentElement;
			return {
				menuInItemsSlot: document.querySelector('[data-title-bar-slot="items"] button[aria-label="Open sidebar"]') !== null,
				railLeftStyle: railWrap?.style.left ?? "",
				railButtonLeft: btn?.getBoundingClientRect().left ?? -1,
			};
		})()`);
		assert.equal(sharedBarChecks.menuInItemsSlot, false, "shared phone bar must NOT mount work.bots.menu in items slot");
		assert.equal(sharedBarChecks.railLeftStyle, "8px", "rail button wrapper should align to HostPhoneRail left = 8px");
		assert.ok(sharedBarChecks.railButtonLeft >= 0 && sharedBarChecks.railButtonLeft <= 20);

		// Open drawer from shared phone bar rail button -> verify belowBar top offset & 85vw width cap even at enlarged font size
		await page.browser.click('[data-shared-phone-bar] button[aria-label="Open sidebar"]');
		await page.browser.wait(
			`Math.abs(document.querySelector("[data-bots-drawer]")?.getBoundingClientRect().left ?? 999) < 1`,
		);
		const drawerChecks = await page.browser.evaluate<{
			viewportTop: number;
			backdropTop: number;
			drawerWidth: number;
			viewportWidth: number;
			enlargedDrawerWidth: number;
			sidebarOverflow: boolean;
			popupPaddingTop: string;
			popupPaddingRight: string;
			popupPaddingBottom: string;
			popupBorderTop: string;
			landscapeLeftPadding: string;
			landscapeAsideFlushRight: boolean;
			landscapeAsideFlushBottom: boolean;
			landscapeFootSingleRow: boolean;
		}>(`(() => {
			const popup = document.querySelector("[data-bots-drawer]");
			const viewport = popup?.parentElement;
			const backdrop = viewport?.previousElementSibling;
			const aside = popup?.querySelector("aside");
			const vw = window.innerWidth;
			const cs = popup ? getComputedStyle(popup) : null;
			const normalWidth = popup?.getBoundingClientRect().width ?? 0;
			const viewportTop = viewport?.getBoundingClientRect().top ?? -1;
			const backdropTop = backdrop?.getBoundingClientRect().top ?? -1;
			const prevFont = document.documentElement.style.fontSize;
			document.documentElement.style.fontSize = "24px";
			const enlargedWidth = popup?.getBoundingClientRect().width ?? 0;
			const sidebarOverflow = aside ? aside.scrollWidth > aside.clientWidth + 1 : true;
			document.documentElement.style.fontSize = prevFont;
			const prevLeft = document.documentElement.style.getPropertyValue("--safe-area-inset-left");
			document.documentElement.style.setProperty("--safe-area-inset-left", "44px");
			const landscapeLeftPadding = popup ? getComputedStyle(popup).paddingLeft : "";
			const lPopupRect = popup?.getBoundingClientRect();
			const lAsideRect = aside?.getBoundingClientRect();
			const footBtns = aside?.lastElementChild
				? Array.from(aside.lastElementChild.querySelectorAll("a, button"))
				: [];
			const footTops = footBtns.map((b) => b.getBoundingClientRect().top);
			const landscapeFootSingleRow =
				footTops.length > 0 && Math.max(...footTops) - Math.min(...footTops) <= 4;
			document.documentElement.style.setProperty("--safe-area-inset-left", prevLeft || "0px");
			return {
				viewportTop,
				backdropTop,
				drawerWidth: normalWidth,
				viewportWidth: vw,
				enlargedDrawerWidth: enlargedWidth,
				sidebarOverflow,
				popupPaddingTop: cs?.paddingTop ?? "",
				popupPaddingRight: cs?.paddingRight ?? "",
				popupPaddingBottom: cs?.paddingBottom ?? "",
				popupBorderTop: cs?.borderTopWidth ?? "",
				landscapeLeftPadding,
				landscapeAsideFlushRight:
					lPopupRect !== undefined &&
					lAsideRect !== undefined &&
					Math.abs(lAsideRect.right - lPopupRect.right) <= 1,
				landscapeAsideFlushBottom:
					lPopupRect !== undefined &&
					lAsideRect !== undefined &&
					Math.abs(lAsideRect.bottom - lPopupRect.bottom) <= 1,
				landscapeFootSingleRow,
			};
		})()`);
		assert.equal(drawerChecks.viewportTop, 44, "belowBar drawerViewport must start below --safe-area-inset-top (44px)");
		assert.equal(drawerChecks.backdropTop, 44, "belowBar drawerBackdrop must start below --safe-area-inset-top (44px)");
		assert.equal(drawerChecks.popupPaddingTop, "0px", "belowBar drawerPanel must reset Elanor Drawer.Popup top padding");
		assert.equal(drawerChecks.popupPaddingRight, "0px", "drawerPanel must reset Elanor Drawer.Popup right padding");
		assert.equal(drawerChecks.popupPaddingBottom, "0px", "drawerPanel must reset Elanor Drawer.Popup bottom padding to avoid double safe-area inset");
		assert.equal(drawerChecks.popupBorderTop, "0px", "drawerPanel must reset Elanor Drawer.Popup border");
		assert.equal(drawerChecks.landscapeLeftPadding, "44px", "drawerPanel must apply physical padding-left from --safe-area-inset-left");
		assert.equal(drawerChecks.landscapeAsideFlushRight, true, "aside must sit flush to drawerPanel right edge");
		assert.equal(drawerChecks.landscapeAsideFlushBottom, true, "aside must sit flush to drawerPanel bottom edge");
		assert.equal(drawerChecks.landscapeFootSingleRow, true, "sidebar footer controls must stay on one row with 44px left notch inset");
		assert.ok(
			drawerChecks.drawerWidth <= drawerChecks.viewportWidth * 0.85 + 0.5,
			`drawer width ${drawerChecks.drawerWidth} must stay <= 85vw (${drawerChecks.viewportWidth * 0.85})`,
		);
		assert.ok(
			drawerChecks.enlargedDrawerWidth <= drawerChecks.viewportWidth * 0.85 + 0.5,
			`enlarged-font drawer width ${drawerChecks.enlargedDrawerWidth} must stay <= 85vw (${drawerChecks.viewportWidth * 0.85})`,
		);
		assert.equal(drawerChecks.sidebarOverflow, false, "sidebar inside drawer must not overflow horizontally at enlarged font");

		// Close drawer -> open PhoneMenu -> tap [data-bots-phone-profile] inside <li> -> reaches My profile + Chat text size in 1 tap
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") === null`);
		await page.browser.click("[data-phone-menu]");
		await page.browser.wait(`document.querySelector("[data-phone-navigation] [data-bots-phone-profile]") !== null`);
		const profileRowHtml = await page.browser.evaluate<{ inLi: boolean; directUnderUl: boolean }>(`(() => {
			const el = document.querySelector("[data-phone-navigation] [data-bots-phone-profile]");
			const li = el?.closest("li");
			return { inLi: li !== null, directUnderUl: li?.parentElement?.tagName === "UL" };
		})()`);
		assert.equal(profileRowHtml.inLi, true, "shared phone menu Bots profile entry must render inside <li>");
		assert.equal(profileRowHtml.directUnderUl, true, "ChoiceRow must not be double-wrapped in nested <li><li>");

		await page.browser.click("[data-bots-phone-profile]");
		await page.browser.wait(`document.querySelector('[data-me-shown="bots-profile"]') !== null`);
		await page.browser.wait(`document.querySelector("[data-phone-navigation]") === null`);
		await page.browser.wait(
			`(() => { const p = document.querySelector('[data-me-shown="bots-profile"]'); const o = document.querySelector('[data-bots-chat-text-size-option="18"]'); if (!p || !o) return false; const r = o.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && p.getAnimations({ subtree: true }).every((a) => a.playState !== "running"); })()`,
		);
		await page.browser.click('[data-bots-chat-text-size-option="18"]');
		await page.browser.wait(`document.querySelector('[data-chat-text-size="18"]') !== null`);
	});

	it("syncs mobile BotsHome unread-only filter with BotsSidebar and avoids overflow at 390x844 and 320x568 including 99+ and Vietnamese labels", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let unreadBotSession: SessionId | undefined;
		page = await openPage(
			{
				plugins: [ROOT, TEST_MODEL_PROVIDER],
				viewport: PHONE,
				ownServer: "mobile home unread sync",
				as: async (server, ctx) => {
					const owner = await machineOwner(server, ctx);
					const pi = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
					const provider = await testModelProvider(
						server,
						{ workspace: pi, by: owner, script: ["Unread reply ready!"] },
						ctx,
					);
					await (await server.client(owner, ctx)).root(async (r) => {
						const creator = await r.get(BotCreator, {});
						const unreadBot = await creator.createBot(
							{
								name: "Unread Helper",
								role: "Has new reply",
								model: { provider, model: ids.model("faux-1"), thinking: "off" },
							},
							r,
						);
						unreadBotSession = unreadBot.session;
						await creator.createBot({ name: "Quiet Helper", role: "No unread" }, r);

						// Mark readAt=1 before bot replies so answeredAt > readAt > 0 -> unread status
						const marks = await r.get(MyMarks, {});
						await marks.set(
							{ workspace: unreadBot.session, row: unreadBot.session as never, mark: "pi.sessions.read-at", value: 1 },
							r,
						);
						const tl = await r.get(ThingsList, { workspace: unreadBot.session, kind: AgentKind.name, from: "" });
						const [row] = (await until(tl.list, (l) => l.rows.length > 0, within("agent", r))).rows;
						const agent = await r.get(AgentKind.contract, {
							workspace: unreadBot.session,
							thing: idOf(AgentKind, row!)!,
						});
						const main = (await until(agent.main, (k) => k !== null, within("main", r)))!;
						const feed = await r.get(AgentConversation, { session: unreadBot.session, conversation: main });
						await withTicks(feed, "send")!.submit(
							{ parts: ["Ping"], whenBusy: "steer", requestId: uuidv7() },
							r,
						);
						await until(
							withTicks(feed, "read")!.view,
							(v) => JSON.stringify(v).includes("Unread reply ready!"),
							within("reply", r),
						);
					}, ctx);
					return owner;
				},
			},
			context,
		);
		assert.ok(unreadBotSession !== undefined);

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-home]") !== null`);
		await page.browser.wait(`document.querySelector("[data-bots-home-unread-toggle]") !== null`);
		await page.browser.wait(`(document.querySelector("[data-bots-home-unread-count]")?.textContent ?? "") === "1"`);

		// 1. Toggle unread-only on BotsHome -> hides Quiet Helper, keeps Unread Helper, syncs pressed state to BotsSidebar
		await page.browser.click("[data-bots-home-unread-toggle]");
		await page.browser.wait(
			`!(document.querySelector("[data-bots-mobile-home]")?.textContent ?? "").includes("Quiet Helper")`,
		);
		const homeFilteredText = await page.browser.evaluate<string>(
			`document.querySelector("[data-bots-mobile-home]")?.textContent ?? ""`,
		);
		assert.ok(homeFilteredText.includes("Unread Helper"));

		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") !== null`);
		const sidebarPressed = await page.browser.evaluate<string | null>(
			`document.querySelector("[data-bots-drawer] [data-bots-unread-toggle]")?.getAttribute("aria-pressed") ?? null`,
		);
		assert.equal(sidebarPressed, "true", "BotsSidebar unread toggle must sync when toggled on BotsHome");

		// Un-toggle inside BotsSidebar -> BotsHome restores Quiet Helper when drawer closes
		await page.browser.click("[data-bots-drawer] [data-bots-unread-toggle]");
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") === null`);
		await page.browser.wait(
			`(document.querySelector("[data-bots-mobile-home]")?.textContent ?? "").includes("Quiet Helper")`,
		);

		// 2. Mark Unread Helper read -> toggling unread-only on BotsHome shows clean empty state + reset (no templates)
		await asOwner(page, async (ctx) => {
			const marks = await ctx.get(MyMarks, {});
			await marks.set(
				{
					workspace: unreadBotSession!,
					row: unreadBotSession! as never,
					mark: "pi.sessions.read-at",
					value: Date.now() + 60_000,
				},
				ctx,
			);
		});
		await page.browser.wait(`document.querySelector("[data-bots-home-unread-count]") === null`);
		await page.browser.click("[data-bots-home-unread-toggle]");
		await page.browser.wait(`document.querySelector("[data-bots-home-unread-empty]") !== null`);
		const emptyStateChecks = await page.browser.evaluate<{
			hasReset: boolean;
			showsTemplates: boolean;
			overflow390: boolean;
		}>(`({
			hasReset: document.querySelector("[data-bots-home-unread-reset]") !== null,
			showsTemplates: (document.querySelector("[data-bots-mobile-home]")?.textContent ?? "").includes("Pick a ready-made bot"),
			overflow390: document.documentElement.scrollWidth > window.innerWidth + 1,
		})`);
		assert.equal(emptyStateChecks.hasReset, true);
		assert.equal(emptyStateChecks.showsTemplates, false, "unread-empty state must not show starter templates");
		assert.equal(emptyStateChecks.overflow390, false, "390x844 mobile home must have zero horizontal overflow");

		await page.browser.click("[data-bots-home-unread-reset]");
		await page.browser.wait(`document.querySelector("[data-bots-home-unread-empty]") === null`);

		// 3. Switch to Vietnamese ("Tạo bot mới") and resize to 320x568 with simulated "99+" count -> zero horizontal overflow
		await asOwner(page, async (ctx) => {
			const lc = await ctx.get(LocaleChoice, {});
			await lc.choose("vi", ctx);
		});
		await page.browser.wait(`(document.querySelector("[data-bots-mobile-home]")?.textContent ?? "").includes("Tạo bot mới")`);
		await page.browser.size({ width: 320, height: 568, phone: true });
		await page.browser.wait(`window.innerWidth === 320`);

		const overflow320 = await page.browser.evaluate<{
			docOverflow: boolean;
			homeOverflow: boolean;
			badge99Overflow: boolean;
		}>(`(() => {
			const home = document.querySelector("[data-bots-mobile-home]");
			const btn = document.querySelector("[data-bots-home-unread-toggle]");
			const badge = document.createElement("span");
			badge.textContent = "99+";
			btn?.appendChild(badge);
			const badge99Overflow =
				document.documentElement.scrollWidth > window.innerWidth + 1 ||
				(home ? home.scrollWidth > home.clientWidth + 1 : true);
			badge.remove();
			return {
				docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
				homeOverflow: home ? home.scrollWidth > home.clientWidth + 1 : true,
				badge99Overflow,
			};
		})()`);
		assert.equal(overflow320.docOverflow, false, "320x568 document must not overflow horizontally");
		assert.equal(overflow320.homeOverflow, false, "320x568 mobileHome with 'Tạo bot mới' must not overflow horizontally");
		assert.equal(overflow320.badge99Overflow, false, "320x568 mobileHomeHead with 'Tạo bot mới' + '99+' must not overflow");
	});

	it("passes iOS Safari coarse-pointer audit (16px MeModalRoute input, >=44px touch targets, zero overflow at 320x568)", async () => {
		assert.equal(BROWSER_SKIP, false, `Chromium browser tests must run: ${BROWSER_SKIP}`);
		let botSession: SessionId | undefined;
		page = await openPage(
			{
				plugins: [ROOT],
				viewport: { width: 320, height: 568, phone: true },
				ownServer: "ios coarse pointer 320px audit",
				as: machineOwner,
			},
			context,
		);
		await asOwner(page, async (ctx) => {
			const creator = await ctx.get(BotCreator, {});
			const created = await creator.createBot({ name: "Coarse Bot", role: "Touch target check" }, ctx);
			botSession = created.session;
		});

		await page.open(BOTS_HOME);
		await page.browser.wait(`document.querySelector("[data-bots-mobile-home]") !== null`);
		await page.browser.wait(`(document.body.textContent ?? "").includes("Coarse Bot")`);

		const coarseActive = await page.browser.evaluate<boolean>(`window.matchMedia("(pointer: coarse)").matches`);
		assert.equal(coarseActive, true, "touch viewport must match (pointer: coarse)");

		// 1. Check quickChatToggle & unreadResetBtn height >= 44px on coarse pointer
		await page.browser.wait(`document.querySelector('button[aria-expanded]') !== null`);
		await page.browser.click("[data-bots-home-unread-toggle]");
		await page.browser.wait(`document.querySelector("[data-bots-home-unread-reset]") !== null`);
		const homeTouchMetrics = await page.browser.evaluate<{
			unreadToggleHeight: number;
			unreadResetHeight: number;
			quickChatHeight: number;
		}>(`(() => {
			const unreadToggle = document.querySelector("[data-bots-home-unread-toggle]");
			const unreadReset = document.querySelector("[data-bots-home-unread-reset]");
			const quickChat = Array.from(document.querySelectorAll("[data-bots-mobile-home] button")).find((b) =>
				(b.textContent ?? "").includes("Quick chat"),
			);
			return {
				unreadToggleHeight: unreadToggle?.getBoundingClientRect().height ?? 0,
				unreadResetHeight: unreadReset?.getBoundingClientRect().height ?? 0,
				quickChatHeight: quickChat?.getBoundingClientRect().height ?? 0,
			};
		})()`);
		assert.ok(homeTouchMetrics.unreadToggleHeight >= 44, `unreadToggle must be >= 44px, got ${homeTouchMetrics.unreadToggleHeight}`);
		assert.ok(homeTouchMetrics.unreadResetHeight >= 44, `unreadResetBtn must be >= 44px, got ${homeTouchMetrics.unreadResetHeight}`);
		assert.ok(homeTouchMetrics.quickChatHeight >= 44, `quickChatToggle must be >= 44px, got ${homeTouchMetrics.quickChatHeight}`);
		await page.browser.click("[data-bots-home-unread-reset]");

		// 2. Check drawer width + zero overflow + rowMenuItem >= 44px at 320x568
		await page.browser.click('button[aria-label="Open sidebar"]');
		await page.browser.wait(
			`Math.abs(document.querySelector("[data-bots-drawer]")?.getBoundingClientRect().left ?? 999) < 1`,
		);
		await page.browser.click('[data-bots-drawer] button[aria-label="Bot actions"]');
		await page.browser.wait(`document.querySelector('[data-bots-drawer] [role="menu"]') !== null`);
		const drawerCoarseChecks = await page.browser.evaluate<{
			drawerOverflow: boolean;
			rowMenuItemHeight: number;
			minNavRowHeight: number;
			botRowHeight: number;
			popupPaddingRight: string;
			popupPaddingBottom: string;
		}>(`(() => {
			const panel = document.querySelector("[data-bots-drawer]");
			const cs = panel ? getComputedStyle(panel) : null;
			const item = document.querySelector('[data-bots-drawer] [role="menuitem"]');
			const navBtns = Array.from(document.querySelectorAll('[data-bots-drawer] nav button'));
			const botBtn = Array.from(document.querySelectorAll('[data-bots-drawer] button')).find((b) =>
				(b.textContent ?? "").includes("Coarse Bot"),
			);
			return {
				drawerOverflow: panel ? panel.scrollWidth > panel.clientWidth + 1 : true,
				rowMenuItemHeight: item?.getBoundingClientRect().height ?? 0,
				minNavRowHeight: navBtns.length > 0 ? Math.min(...navBtns.map((b) => b.getBoundingClientRect().height)) : 0,
				botRowHeight: botBtn?.getBoundingClientRect().height ?? 0,
				popupPaddingRight: cs?.paddingRight ?? "",
				popupPaddingBottom: cs?.paddingBottom ?? "",
			};
		})()`);
		assert.equal(drawerCoarseChecks.drawerOverflow, false, "drawerPanel must not overflow at 320x568");
		assert.equal(drawerCoarseChecks.popupPaddingRight, "0px", "standalone drawerPanel must reset Elanor right padding");
		assert.equal(drawerCoarseChecks.popupPaddingBottom, "0px", "standalone drawerPanel must reset Elanor bottom padding");
		assert.ok(drawerCoarseChecks.rowMenuItemHeight >= 44, `rowMenuItem must be >= 44px, got ${drawerCoarseChecks.rowMenuItemHeight}`);
		assert.ok(drawerCoarseChecks.minNavRowHeight >= 44, `drawer nav rows must be >= 44px on coarse pointer, got ${drawerCoarseChecks.minNavRowHeight}`);
		assert.ok(drawerCoarseChecks.botRowHeight >= 44, `drawer botRowTrigger must be >= 44px on coarse pointer, got ${drawerCoarseChecks.botRowHeight}`);
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector("[data-bots-drawer]") === null`);

		// 3. Check MeModalRoute (.profileSettingsPane input) computed font-size >= 16px on coarse pointer
		await page.browser.click("[data-account]");
		await page.browser.wait(
			`(() => { const r = document.querySelector('[data-me-section="bots-profile"]')?.getBoundingClientRect(); return r !== undefined && r.width > 0 && Math.abs(r.left) < 40; })()`,
		);
		await page.browser.click('[data-me-section="bots-profile"]');
		await page.browser.wait(
			`(() => { const p = document.querySelector('[data-me-shown="bots-profile"]'); const i = p?.querySelector("input"); return !!p && !!i && i.getBoundingClientRect().width > 0 && p.getAnimations({ subtree: true }).every((a) => a.playState !== "running"); })()`,
		);
		const profileInputFontSize = await page.browser.evaluate<number>(
			`parseFloat(getComputedStyle(document.querySelector('[data-me-shown="bots-profile"] [data-bots-profile-settings] input')).fontSize)`,
		);
		assert.ok(profileInputFontSize >= 16, `MeModalRoute .profileSettingsPane input must be >= 16px, got ${profileInputFontSize}px`);
		await page.browser.evaluate<void>(`history.back()`);
		await page.browser.wait(`document.querySelector('[data-me-shown="bots-profile"]') === null`);

		// 4. Open Coarse Bot -> check welcomeChip >= 44px, memoryToast at 320px (Undo/Close >= 44px & zero overflow), and BotPanel tabs/chips at 320px
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-mobile-home] button")).find((b) =>
				(b.textContent ?? "").includes("Coarse Bot"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-welcome]") !== null`);
		const welcomeChipHeight = await page.browser.evaluate<number>(
			`document.querySelector("[data-bots-welcome] button")?.getBoundingClientRect().height ?? 0`,
		);
		assert.ok(welcomeChipHeight >= 44, `welcomeChip must be >= 44px, got ${welcomeChipHeight}`);

		await asOwner(page, async (ctx) => {
			const bm = await ctx.get(BotMemoryNotes, { session: botSession! });
			await bm.add({ text: "A very long memory note that should truncate cleanly in the 320px toast" }, ctx);
		});
		await page.browser.wait(`document.querySelector("[data-bots-memory-toast]") !== null`);
		const toastChecks = await page.browser.evaluate<{
			undoHeight: number;
			closeHeight: number;
			toastRight: number;
			viewportWidth: number;
			toastOverflow: boolean;
		}>(`(() => {
			const toast = document.querySelector("[data-bots-memory-toast]");
			const undo = document.querySelector("[data-bots-memory-toast-undo]");
			const close = toast?.querySelector('button[aria-label="Close"]');
			return {
				undoHeight: undo?.getBoundingClientRect().height ?? 0,
				closeHeight: close?.getBoundingClientRect().height ?? 0,
				toastRight: toast?.getBoundingClientRect().right ?? 999,
				viewportWidth: window.innerWidth,
				toastOverflow: toast ? toast.scrollWidth > toast.clientWidth + 1 : true,
			};
		})()`);
		assert.ok(toastChecks.undoHeight >= 44, `memoryToastUndo must be >= 44px, got ${toastChecks.undoHeight}`);
		assert.ok(toastChecks.closeHeight >= 44, `memoryToastClose must be >= 44px, got ${toastChecks.closeHeight}`);
		assert.ok(toastChecks.toastRight <= toastChecks.viewportWidth + 1, "memoryToast must fit inside 320px viewport");
		assert.equal(toastChecks.toastOverflow, false, "memoryToast must not overflow horizontally at 320px");

		// Open BotPanel -> check panelTabs height === 44 & zero overflow, pickerChip >= 44, memoryRemoveBtn >= 44
		await page.browser.evaluate<void>(`document.querySelector('button[aria-label="Bot info"]')?.click()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel]") !== null`);
		await page.browser.evaluate<void>(`(() => {
			const btn = Array.from(document.querySelectorAll("[data-bots-panel] button")).find((b) =>
				(b.textContent ?? "").includes("Shape"),
			);
			btn?.click();
		})()`);
		await page.browser.wait(`document.querySelector("[data-bots-panel] button[aria-pressed]") !== null`);
		const panelCoarseChecks = await page.browser.evaluate<{
			minTabHeight: number;
			maxTabHeight: number;
			tabsOverflow: boolean;
			pickerChipHeight: number;
		}>(`(() => {
			const tabList = document.querySelector('[data-bots-panel] [role="tablist"]');
			const tabs = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]'));
			const heights = tabs.map((t) => t.getBoundingClientRect().height);
			const chip = document.querySelector("[data-bots-panel] button[aria-pressed]");
			return {
				minTabHeight: Math.min(...heights),
				maxTabHeight: Math.max(...heights),
				tabsOverflow: tabList ? tabList.scrollWidth > tabList.clientWidth + 1 : true,
				pickerChipHeight: chip?.getBoundingClientRect().height ?? 0,
			};
		})()`);
		assert.ok(panelCoarseChecks.minTabHeight >= 44, `coarse panelTab must be >= 44px, got ${panelCoarseChecks.minTabHeight}`);
		assert.ok(panelCoarseChecks.maxTabHeight <= 44, `coarse panelTab must remain <= 44px, got ${panelCoarseChecks.maxTabHeight}`);
		assert.equal(panelCoarseChecks.tabsOverflow, false, "panelTabs must not overflow horizontally at 320px");
		assert.ok(panelCoarseChecks.pickerChipHeight >= 44, `pickerChip must be >= 44px, got ${panelCoarseChecks.pickerChipHeight}`);

		// Switch to Memory tab -> check memoryRemoveBtn >= 44px
		await page.browser.evaluate<void>(`(() => {
			const tab = Array.from(document.querySelectorAll('[data-bots-panel] [role="tab"]')).find((b) =>
				(b.textContent ?? "").trim() === "Memory",
			);
			tab?.click();
		})()`);
		await page.browser.wait(`document.querySelector('[data-bots-memory-tab] button[aria-label="Forget note"]') !== null`);
		const memoryRemoveHeight = await page.browser.evaluate<number>(
			`document.querySelector('[data-bots-memory-tab] button[aria-label="Forget note"]')?.getBoundingClientRect().height ?? 0`,
		);
		assert.ok(memoryRemoveHeight >= 44, `memoryRemoveBtn must be >= 44px, got ${memoryRemoveHeight}`);
	});
});
