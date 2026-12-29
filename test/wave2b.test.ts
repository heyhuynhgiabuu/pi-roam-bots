import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	AHEAD_MAX_MS,
	computeRoutineSchedule,
	DAILY_MINUTES,
	defaultOnceDateAndTime,
	deriveRoutineName,
	ONCE_LEAD_MS,
	ONCE_MINUTES,
	ROUTINE_NAME_MAX,
	ROUTINE_PRESETS,
	type RoutineWeekday,
	WEEKLY_MINUTES,
} from "../routine-schedule.ts";

describe("Wave 2B pure routine schedule math", () => {
	it("computes daily schedules with 60s lead time and clean month/year rollover", () => {
		const morningNow = new Date(2026, 5, 15, 7, 0, 0, 0).getTime();
		const sameDay = computeRoutineSchedule(
			{ task: "Morning brief", cadence: { kind: "daily", time: "08:30" } },
			morningNow,
		);
		assert.deepEqual(sameDay, {
			ok: true,
			name: "Morning brief",
			task: "Morning brief",
			every: DAILY_MINUTES,
			first: new Date(2026, 5, 15, 8, 30, 0, 0).getTime(),
		});

		const withinLeadNow = new Date(2026, 5, 15, 8, 29, 30, 0).getTime();
		const rolledTomorrow = computeRoutineSchedule(
			{ task: "Morning brief", cadence: { kind: "daily", time: "08:30" } },
			withinLeadNow,
		);
		assert.deepEqual(rolledTomorrow, {
			ok: true,
			name: "Morning brief",
			task: "Morning brief",
			every: DAILY_MINUTES,
			first: new Date(2026, 5, 16, 8, 30, 0, 0).getTime(),
		});

		const newYearEveNow = new Date(2026, 11, 31, 23, 59, 0, 0).getTime();
		const rolledNewYear = computeRoutineSchedule(
			{ task: "Midnight note", cadence: { kind: "daily", time: "23:59" } },
			newYearEveNow,
		);
		assert.deepEqual(rolledNewYear, {
			ok: true,
			name: "Midnight note",
			task: "Midnight note",
			every: DAILY_MINUTES,
			first: new Date(2027, 0, 1, 23, 59, 0, 0).getTime(),
		});

		// Midnight lead-time boundary: 23:59:30 targeting 00:00 must skip 30s-away next midnight to day+2
		const nearMidnightNow = new Date(2026, 5, 15, 23, 59, 30, 0).getTime();
		const midnightLead = computeRoutineSchedule(
			{ task: "Midnight brief", cadence: { kind: "daily", time: "00:00" } },
			nearMidnightNow,
		);
		assert.deepEqual(midnightLead, {
			ok: true,
			name: "Midnight brief",
			task: "Midnight brief",
			every: DAILY_MINUTES,
			first: new Date(2026, 5, 17, 0, 0, 0, 0).getTime(),
		});
	});

	it("computes weekly schedules for same-day future, same-day past (+7d), and cross-week wrap-around", () => {
		// 2026-06-15 is Monday (weekday = 1)
		const monMorning = new Date(2026, 5, 15, 9, 0, 0, 0);
		assert.equal(monMorning.getDay(), 1);

		const sameWeekdayFuture = computeRoutineSchedule(
			{ task: "Monday check", cadence: { kind: "weekly", weekday: 1, time: "10:00" } },
			monMorning.getTime(),
		);
		assert.deepEqual(sameWeekdayFuture, {
			ok: true,
			name: "Monday check",
			task: "Monday check",
			every: WEEKLY_MINUTES,
			first: new Date(2026, 5, 15, 10, 0, 0, 0).getTime(),
		});

		const monAfternoon = new Date(2026, 5, 15, 14, 0, 0, 0).getTime();
		const sameWeekdayPast = computeRoutineSchedule(
			{ task: "Monday check", cadence: { kind: "weekly", weekday: 1, time: "10:00" } },
			monAfternoon,
		);
		assert.deepEqual(sameWeekdayPast, {
			ok: true,
			name: "Monday check",
			task: "Monday check",
			every: WEEKLY_MINUTES,
			first: new Date(2026, 5, 22, 10, 0, 0, 0).getTime(),
		});

		// Cross-week wrap-around: Saturday (2026-06-20, day=6) targeting Sunday (day=0) -> 2026-06-21
		const satEvening = new Date(2026, 5, 20, 21, 0, 0, 0);
		assert.equal(satEvening.getDay(), 6);
		const wrapToSunday = computeRoutineSchedule(
			{ task: "Sunday plan", cadence: { kind: "weekly", weekday: 0 as RoutineWeekday, time: "20:00" } },
			satEvening.getTime(),
		);
		assert.deepEqual(wrapToSunday, {
			ok: true,
			name: "Sunday plan",
			task: "Sunday plan",
			every: WEEKLY_MINUTES,
			first: new Date(2026, 5, 21, 20, 0, 0, 0).getTime(),
		});
	});

	it("validates once schedules for exact timestamp, tooSoon, tooFar, invalidDate, invalidTime, and emptyTask", () => {
		const now = new Date(2026, 5, 15, 10, 0, 0, 0).getTime();

		const valid = computeRoutineSchedule(
			{ task: "  Call dentist  ", title: "Dentist", cadence: { kind: "once", date: "2026-06-16", time: "14:15" } },
			now,
		);
		assert.deepEqual(valid, {
			ok: true,
			name: "Dentist",
			task: "Call dentist",
			every: ONCE_MINUTES,
			first: new Date(2026, 5, 16, 14, 15, 0, 0).getTime(),
		});

		const within60sNow = new Date(2026, 5, 15, 10, 4, 30, 0).getTime();
		const tooSoon = computeRoutineSchedule(
			{ task: "Ping me", cadence: { kind: "once", date: "2026-06-15", time: "10:05" } },
			within60sNow,
		);
		assert.deepEqual(tooSoon, { ok: false, reason: "tooSoon" });

		// Exactly ONCE_LEAD_MS ahead is allowed
		const exactLeadNow = new Date(2026, 5, 15, 10, 5, 0, 0).getTime() - ONCE_LEAD_MS;
		const exactLead = computeRoutineSchedule(
			{ task: "Ping me", cadence: { kind: "once", date: "2026-06-15", time: "10:05" } },
			exactLeadNow,
		);
		assert.equal(exactLead.ok, true);

		const overYear = new Date(now + AHEAD_MAX_MS + 24 * 60 * 60_000);
		const overDate = `${overYear.getFullYear()}-${String(overYear.getMonth() + 1).padStart(2, "0")}-${String(overYear.getDate()).padStart(2, "0")}`;
		const tooFar = computeRoutineSchedule(
			{ task: "Next year", cadence: { kind: "once", date: overDate, time: "12:00" } },
			now,
		);
		assert.deepEqual(tooFar, { ok: false, reason: "tooFar" });

		const invalidFeb = computeRoutineSchedule(
			{ task: "Check date", cadence: { kind: "once", date: "2026-02-30", time: "10:00" } },
			now,
		);
		assert.deepEqual(invalidFeb, { ok: false, reason: "invalidDate" });

		const invalidTime = computeRoutineSchedule(
			{ task: "Check time", cadence: { kind: "daily", time: "25:99" } },
			now,
		);
		assert.deepEqual(invalidTime, { ok: false, reason: "invalidTime" });

		const emptyTask = computeRoutineSchedule(
			{ task: "   \n  ", cadence: { kind: "daily", time: "09:00" } },
			now,
		);
		assert.deepEqual(emptyTask, { ok: false, reason: "emptyTask" });
	});

	it("derives routine names from first non-empty line with word-boundary truncation <= 40 chars", () => {
		assert.equal(deriveRoutineName("\n  \n  Gợi ý 3 món tối  \nChi tiết thêm"), "Gợi ý 3 món tối");
		const longTask = "Summarize today's weather, top reminders, and dinner grocery checklist for family";
		const derived = deriveRoutineName(longTask);
		assert.ok(derived.length <= ROUTINE_NAME_MAX, `expected <= ${ROUTINE_NAME_MAX}, got ${derived.length}`);
		assert.ok(derived.endsWith("…"));
		assert.equal(derived, "Summarize today's weather, top…");

		const singleLongWord = "A".repeat(60);
		const derivedWord = deriveRoutineName(singleLongWord);
		assert.equal(derivedWord.length, ROUTINE_NAME_MAX);
		assert.ok(derivedWord.endsWith("…"));
	});

	it("computes defaultOnceDateAndTime and ships 3 consumer presets", () => {
		const at1056 = new Date(2026, 11, 31, 23, 56, 0, 0).getTime();
		assert.deepEqual(defaultOnceDateAndTime(at1056), { date: "2027-01-01", time: "01:00" });

		const at1054 = new Date(2026, 5, 15, 10, 54, 0, 0).getTime();
		assert.deepEqual(defaultOnceDateAndTime(at1054), { date: "2026-06-15", time: "11:00" });

		assert.equal(ROUTINE_PRESETS.length, 3);
		assert.deepEqual(
			ROUTINE_PRESETS.map((p) => p.id),
			["morning-brief", "dinner-ideas", "sunday-plan"],
		);
	});

	it("preserves exact local wall-clock hour across DST spring-forward and avoids tooSoon on DST fall-back", () => {
		const modUrl = new URL("../routine-schedule.ts", import.meta.url).href;
		const script = `
			import assert from "node:assert/strict";
			import { computeRoutineSchedule, defaultOnceDateAndTime, ONCE_LEAD_MS } from ${JSON.stringify(modUrl)};
			// 2026-03-08 is DST spring-forward in America/New_York (02:00 jumps to 03:00).
			const springDailyNow = new Date(2026, 2, 8, 10, 0, 0, 0).getTime();
			const daily = computeRoutineSchedule({ task: "Check", cadence: { kind: "daily", time: "02:30" } }, springDailyNow);
			assert.equal(daily.ok, true);
			const dailyDate = new Date(daily.first);
			assert.equal(dailyDate.getDate(), 9);
			assert.equal(dailyDate.getHours(), 2);
			assert.equal(dailyDate.getMinutes(), 30);

			const springWeeklyNow = new Date(2026, 2, 8, 1, 0, 0, 0).getTime();
			const weekly = computeRoutineSchedule({ task: "Check", cadence: { kind: "weekly", weekday: 1, time: "02:30" } }, springWeeklyNow);
			assert.equal(weekly.ok, true);
			const weeklyDate = new Date(weekly.first);
			assert.equal(weeklyDate.getDate(), 9);
			assert.equal(weeklyDate.getHours(), 2);
			assert.equal(weeklyDate.getMinutes(), 30);

			// 2026-11-01 01:55 EDT is 5 minutes before DST fall-back to 01:00 EST.
			const fallBackNow = Date.parse("2026-11-01T05:55:00.000Z");
			const def = defaultOnceDateAndTime(fallBackNow);
			const once = computeRoutineSchedule({ task: "Check", cadence: { kind: "once", date: def.date, time: def.time } }, fallBackNow);
			assert.equal(once.ok, true, "defaultOnceDateAndTime across fall-back must not return tooSoon");
			assert.ok(once.first >= fallBackNow + ONCE_LEAD_MS);
		`;
		execFileSync(process.execPath, ["--input-type=module", "-e", script], {
			cwd: fileURLToPath(new URL("..", import.meta.url)),
			env: { ...process.env, TZ: "America/New_York" },
			stdio: "pipe",
		});
	});
});
