export const DAILY_MINUTES = 24 * 60;
export const WEEKLY_MINUTES = 7 * 24 * 60;
export const ONCE_MINUTES = 0;
export const ONCE_LEAD_MS = 60_000;
export const AHEAD_MAX_MS = 365 * 24 * 60 * 60_000;
export const ROUTINE_NAME_MAX = 40;

export type RoutineWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type RoutineCadence =
	| { readonly kind: "daily"; readonly time: string }
	| { readonly kind: "weekly"; readonly weekday: RoutineWeekday; readonly time: string }
	| { readonly kind: "once"; readonly date: string; readonly time: string };

export type RoutineScheduleError = "emptyTask" | "invalidTime" | "invalidDate" | "tooSoon" | "tooFar";

export type ComputedRoutine =
	| {
			readonly ok: true;
			readonly name: string;
			readonly task: string;
			readonly every: number;
			readonly first: number;
	  }
	| { readonly ok: false; readonly reason: RoutineScheduleError };

export type RoutinePresetId = "morning-brief" | "dinner-ideas" | "sunday-plan";

export type RoutinePreset = {
	readonly id: RoutinePresetId;
	readonly labelKey: "presetMorningLabel" | "presetDinnerLabel" | "presetSundayLabel";
	readonly taskKey: "presetMorningTask" | "presetDinnerTask" | "presetSundayTask";
	readonly cadence: RoutineCadence;
};

export const ROUTINE_PRESETS: readonly RoutinePreset[] = [
	{
		id: "morning-brief",
		labelKey: "presetMorningLabel",
		taskKey: "presetMorningTask",
		cadence: { kind: "daily", time: "07:30" },
	},
	{
		id: "dinner-ideas",
		labelKey: "presetDinnerLabel",
		taskKey: "presetDinnerTask",
		cadence: { kind: "daily", time: "16:30" },
	},
	{
		id: "sunday-plan",
		labelKey: "presetSundayLabel",
		taskKey: "presetSundayTask",
		cadence: { kind: "weekly", weekday: 0, time: "20:00" },
	},
];

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

function parseTime(raw: string): { readonly hh: number; readonly mm: number } | undefined {
	const match = /^(\d{2}):(\d{2})$/.exec(raw.trim());
	if (match === null) return undefined;
	const hh = Number(match[1]);
	const mm = Number(match[2]);
	if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return undefined;
	return { hh, mm };
}

function parseDate(raw: string): { readonly year: number; readonly month: number; readonly day: number } | undefined {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
	if (match === null) return undefined;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
	const probe = new Date(year, month - 1, day, 12, 0, 0, 0);
	if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
		return undefined;
	}
	return { year, month, day };
}

/**
 * Derives a short routine name from the first non-empty trimmed line, truncated cleanly at a word boundary
 * to at most `ROUTINE_NAME_MAX` characters including `…`.
 */
export function deriveRoutineName(task: string): string {
	const firstLine = task
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	if (firstLine === undefined) return "";
	const normalized = firstLine.replace(/\s+/g, " ");
	if (normalized.length <= ROUTINE_NAME_MAX) return normalized;
	const window = normalized.slice(0, ROUTINE_NAME_MAX);
	const boundary = window.lastIndexOf(" ");
	if (boundary > 0) {
		return `${window.slice(0, boundary).trimEnd()}…`;
	}
	return `${normalized.slice(0, ROUTINE_NAME_MAX - 1)}…`;
}

/**
 * Computes `{ name, task, every, first }` in local calendar time matching `badlogic.automation.schedule`.
 */
export function computeRoutineSchedule(
	input: { readonly task: string; readonly title?: string; readonly cadence: RoutineCadence },
	nowMs = Date.now(),
): ComputedRoutine {
	const task = input.task.trim();
	if (task.length === 0) return { ok: false, reason: "emptyTask" };

	const parsedTime = parseTime(input.cadence.time);
	if (parsedTime === undefined) return { ok: false, reason: "invalidTime" };
	const { hh, mm } = parsedTime;

	const rawTitle = input.title?.trim() ?? "";
	const name = rawTitle.length > 0 ? deriveRoutineName(rawTitle) : deriveRoutineName(task);

	if (input.cadence.kind === "daily") {
		const now = new Date(nowMs);
		const year = now.getFullYear();
		const month = now.getMonth();
		const day = now.getDate();
		let dayOffset = 0;
		let candidate = new Date(year, month, day, hh, mm, 0, 0);
		while (candidate.getTime() < nowMs + ONCE_LEAD_MS) {
			dayOffset += 1;
			candidate = new Date(year, month, day + dayOffset, hh, mm, 0, 0);
		}
		return { ok: true, name, task, every: DAILY_MINUTES, first: candidate.getTime() };
	}

	if (input.cadence.kind === "weekly") {
		const now = new Date(nowMs);
		const year = now.getFullYear();
		const month = now.getMonth();
		const day = now.getDate();
		const deltaDays = (input.cadence.weekday - now.getDay() + 7) % 7;
		let candidate = new Date(year, month, day + deltaDays, hh, mm, 0, 0);
		if (candidate.getTime() < nowMs + ONCE_LEAD_MS) {
			candidate = new Date(year, month, day + deltaDays + 7, hh, mm, 0, 0);
		}
		return { ok: true, name, task, every: WEEKLY_MINUTES, first: candidate.getTime() };
	}

	const parsedDate = parseDate(input.cadence.date);
	if (parsedDate === undefined) return { ok: false, reason: "invalidDate" };
	const candidate = new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day, hh, mm, 0, 0);
	const ts = candidate.getTime();
	if (Number.isNaN(ts)) return { ok: false, reason: "invalidDate" };
	if (ts < nowMs + ONCE_LEAD_MS) return { ok: false, reason: "tooSoon" };
	if (ts - nowMs > AHEAD_MAX_MS) return { ok: false, reason: "tooFar" };
	return { ok: true, name, task, every: ONCE_MINUTES, first: ts };
}

/**
 * Returns local `{ date, time }` for the next clean hour at least 5 minutes from `nowMs`,
 * matching `badlogic.automation`'s `nextHour` default.
 */
export function defaultOnceDateAndTime(nowMs = Date.now()): { readonly date: string; readonly time: string } {
	const target = new Date(nowMs + 5 * 60_000);
	const year = target.getFullYear();
	const month = target.getMonth();
	const day = target.getDate();
	let hour = target.getHours();
	if (target.getMinutes() > 0 || target.getSeconds() > 0 || target.getMilliseconds() > 0) {
		hour += 1;
	}
	let candidate = new Date(year, month, day, hour, 0, 0, 0);
	// Advance local wall-clock hour until the parsed local timestamp clears the lead window (guards DST fall-back).
	while (candidate.getTime() < nowMs + ONCE_LEAD_MS) {
		hour += 1;
		candidate = new Date(year, month, day, hour, 0, 0, 0);
	}
	return {
		date: `${String(candidate.getFullYear()).padStart(4, "0")}-${pad2(candidate.getMonth() + 1)}-${pad2(candidate.getDate())}`,
		time: `${pad2(candidate.getHours())}:${pad2(candidate.getMinutes())}`,
	};
}
