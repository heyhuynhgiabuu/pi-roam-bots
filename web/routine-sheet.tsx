import { Button, Input, Text, TextArea } from "@earendil-works/elanor-react";
import { epochOf, mayMake, type SelectionRow, type SessionId, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	DeleteIcon,
	ErrorLine,
	SheetFrame,
	ThingPart,
	useAction,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useMemo, useState } from "react";
import { AUTOMATION_KIND } from "../contract.ts";
import { messages } from "../messages.ts";
import {
	computeRoutineSchedule,
	defaultOnceDateAndTime,
	deriveRoutineName,
	ROUTINE_NAME_MAX,
	ROUTINE_PRESETS,
	type RoutineCadence,
	type RoutinePreset,
	type RoutineScheduleError,
	type RoutineWeekday,
} from "../routine-schedule.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";

const MAKES_READ = ["makes"] as const;
const NO_READ = [] as const;

const WEEKDAYS: readonly {
	readonly value: RoutineWeekday;
	readonly key:
		| "weekdayMon"
		| "weekdayTue"
		| "weekdayWed"
		| "weekdayThu"
		| "weekdayFri"
		| "weekdaySat"
		| "weekdaySun";
}[] = [
	{ value: 1, key: "weekdayMon" },
	{ value: 2, key: "weekdayTue" },
	{ value: 3, key: "weekdayWed" },
	{ value: 4, key: "weekdayThu" },
	{ value: 5, key: "weekdayFri" },
	{ value: 6, key: "weekdaySat" },
	{ value: 0, key: "weekdaySun" },
];

const ERROR_KEY: Record<
	RoutineScheduleError,
	"routineErrEmptyTask" | "routineErrInvalidTime" | "routineErrInvalidDate" | "routineErrTooSoon" | "routineErrTooFar"
> = {
	emptyTask: "routineErrEmptyTask",
	invalidTime: "routineErrInvalidTime",
	invalidDate: "routineErrInvalidDate",
	tooSoon: "routineErrTooSoon",
	tooFar: "routineErrTooFar",
};

export function AutomationDetailSheet({
	automation,
	onClose,
}: {
	readonly automation: SelectionRow<ThingId>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const wsHold = useWorkspace(automation.parent, NO_READ);
	const move = wsHold.kind === "ready" ? wsHold.held.can.move : undefined;
	const action = useAction(wsHold.kind === "ready" ? wsHold.held : undefined);
	const [confirmingDelete, setConfirmingDelete] = useState(false);

	const removeSchedule = async () => {
		if (move === undefined) return;
		const res = await action.run((ctx) => move.removeThing({ thing: automation.row }, ctx));
		if (res.kind === "done") onClose();
	};

	return (
		<SheetFrame onClose={onClose} title={automation.name}>
			<div className={styles.routineSettingsWrap} data-bots-routine-detail="">
				<ThingPart part="Status" thing={automation.row} workspace={automation.parent} />
				<ThingPart part="Settings" thing={automation.row} workspace={automation.parent} />
				{action.error !== undefined && <ErrorLine text={action.error} />}
				{move !== undefined && (
					<div className={styles.panelActionList}>
						{!confirmingDelete ? (
							<Button
								data-bots-routine-delete=""
								density="compact"
								disabled={action.pending}
								hierarchy="tertiary"
								iconStart={<DeleteIcon />}
								onClick={() => setConfirmingDelete(true)}
								semantic="negative"
								type="button"
							>
								{t("deleteRoutine")}
							</Button>
						) : (
							<div className={styles.confirmRow}>
								<Button
									density="compact"
									disabled={action.pending}
									onClick={() => setConfirmingDelete(false)}
									type="button"
								>
									{t("cancel")}
								</Button>
								<Button
									data-bots-routine-delete-confirm=""
									density="compact"
									disabled={action.pending}
									hierarchy="primary"
									onClick={() => void removeSchedule()}
									pending={action.pending}
									semantic="negative"
									type="button"
								>
									{t("confirmDelete")}
								</Button>
							</div>
						)}
					</div>
				)}
			</div>
		</SheetFrame>
	);
}

export function RoutineFormSheet({
	bots,
	initialSession,
	onClose,
	onCreated,
}: {
	readonly bots: readonly BotItem[];
	readonly initialSession?: SessionId;
	readonly onClose: () => void;
	readonly onCreated?: () => void;
}) {
	const { t } = useMessages(messages);
	const onceDefaults = useMemo(() => defaultOnceDateAndTime(), []);

	const [selectedSession, setSelectedSession] = useState<SessionId | undefined>(
		() => initialSession ?? bots[0]?.session,
	);
	const [task, setTask] = useState("");
	const [title, setTitle] = useState("");
	const [cadenceKind, setCadenceKind] = useState<RoutineCadence["kind"]>("daily");
	const [weekday, setWeekday] = useState<RoutineWeekday>(1);
	const [time, setTime] = useState("08:00");
	const [timeTouched, setTimeTouched] = useState(false);
	const [date, setDate] = useState(onceDefaults.date);
	const [validationError, setValidationError] = useState<string | undefined>(undefined);

	const targetSession =
		initialSession ??
		(selectedSession !== undefined && bots.some((b) => b.session === selectedSession)
			? selectedSession
			: bots[0]?.session);
	const targetBot = targetSession === undefined ? undefined : bots.find((b) => b.session === targetSession);

	const wsHold = useWorkspace(targetSession, MAKES_READ);
	const make = wsHold.kind === "ready" ? wsHold.held.can.make : undefined;
	const canMake =
		wsHold.kind === "ready" && make !== undefined && mayMake(wsHold.held.data.makes, { name: AUTOMATION_KIND });
	const action = useAction(wsHold.kind === "ready" ? wsHold.held : undefined);

	const derivedName = deriveRoutineName(task);

	const applyPreset = (preset: RoutinePreset) => {
		setTask(t(preset.taskKey));
		setCadenceKind(preset.cadence.kind);
		setTime(preset.cadence.time);
		setTimeTouched(true);
		if (preset.cadence.kind === "weekly") {
			setWeekday(preset.cadence.weekday);
		}
		setValidationError(undefined);
	};

	const selectCadence = (next: RoutineCadence["kind"]) => {
		setCadenceKind(next);
		if (next === "once" && !timeTouched) {
			const fresh = defaultOnceDateAndTime();
			setDate(fresh.date);
			setTime(fresh.time);
		}
		setValidationError(undefined);
	};

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setValidationError(undefined);

		const cadence: RoutineCadence =
			cadenceKind === "daily"
				? { kind: "daily", time }
				: cadenceKind === "weekly"
					? { kind: "weekly", weekday, time }
					: { kind: "once", date, time };

		const computed = computeRoutineSchedule({ task, title, cadence });
		if (!computed.ok) {
			setValidationError(t(ERROR_KEY[computed.reason]));
			return;
		}
		if (!canMake || make === undefined) {
			setValidationError(t("routineErrNotAllowed"));
			return;
		}

		const res = await action.run((ctx) =>
			make.makeThing(
				{
					kind: AUTOMATION_KIND,
					name: computed.name,
					input: { task: computed.task, every: computed.every, first: epochOf(computed.first) },
				},
				ctx,
			),
		);
		if (res.kind === "done") {
			onCreated?.();
			onClose();
		}
	};

	const permissionError =
		wsHold.kind === "failed"
			? wsHold.error
			: wsHold.kind === "unavailable" || (wsHold.kind === "ready" && !canMake)
				? t("routineErrNotAllowed")
				: undefined;
	const errorText = validationError ?? action.error ?? permissionError;

	return (
		<SheetFrame onClose={onClose} title={t("createRoutineTitle")}>
			<form className={styles.routineRoot} data-bots-routine-sheet="" onSubmit={(e) => void submit(e)}>
				{initialSession !== undefined && targetBot !== undefined ? (
					<div className={styles.formPreview}>
						<BotMascot activeHeader avatar={targetBot.avatar} label={targetBot.name} size={40} />
						<div className={styles.formPreviewText}>
							<Text className={styles.formPreviewName}>{targetBot.name}</Text>
							{targetBot.role.length > 0 && <Text className={styles.formPreviewRole}>{targetBot.role}</Text>}
						</div>
					</div>
				) : (
					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t("routineBotLabel")}</span>
						<select
							className={styles.select}
							data-bots-routine-bot=""
							onChange={(e) => {
								setSelectedSession(e.target.value as SessionId);
								setValidationError(undefined);
							}}
							value={targetSession ?? ""}
						>
							{bots.map((bot) => (
								<option key={bot.session} value={bot.session}>
									{bot.name}
								</option>
							))}
						</select>
					</label>
				)}

				<div className={styles.field}>
					<span className={styles.fieldLabel}>{t("routinePresetsLabel")}</span>
					<div className={styles.chipGrid}>
						{ROUTINE_PRESETS.map((preset) => {
							const active = task.trim() === t(preset.taskKey);
							return (
								<button
									className={active ? styles.pickerChipActive : styles.pickerChip}
									data-bots-routine-preset={preset.id}
									key={preset.id}
									onClick={() => applyPreset(preset)}
									type="button"
								>
									{t(preset.labelKey)}
								</button>
							);
						})}
					</div>
				</div>

				<label className={styles.field}>
					<span className={styles.fieldLabel}>{t("routineTaskLabel")}</span>
					<TextArea
						data-bots-routine-task=""
						onValueChange={(next) => {
							setTask(next);
							setValidationError(undefined);
						}}
						placeholder={t("routineTaskPlaceholder")}
						rows={3}
						value={task}
					/>
				</label>

				<label className={styles.field}>
					<span className={styles.fieldLabel}>{t("routineTitleLabel")}</span>
					<Input
						data-bots-routine-title=""
						maxLength={ROUTINE_NAME_MAX}
						onValueChange={setTitle}
						placeholder={derivedName || t("routineTitlePlaceholder")}
						value={title}
					/>
				</label>

				<div className={styles.field}>
					<span className={styles.fieldLabel}>{t("routineCadenceLabel")}</span>
					<div className={styles.chipGrid}>
						{(
							[
								{ kind: "daily", key: "cadenceDaily" },
								{ kind: "weekly", key: "cadenceWeekly" },
								{ kind: "once", key: "cadenceOnce" },
							] as const
						).map(({ kind, key }) => (
							<button
								className={cadenceKind === kind ? styles.pickerChipActive : styles.pickerChip}
								data-bots-routine-cadence={kind}
								key={kind}
								onClick={() => selectCadence(kind)}
								type="button"
							>
								{t(key)}
							</button>
						))}
					</div>
				</div>

				{cadenceKind === "weekly" && (
					<div className={styles.field}>
						<span className={styles.fieldLabel}>{t("routineWeekdayLabel")}</span>
						<div className={styles.chipGrid}>
							{WEEKDAYS.map((day) => (
								<button
									className={weekday === day.value ? styles.pickerChipActive : styles.pickerChip}
									data-bots-routine-weekday={day.value}
									key={day.value}
									onClick={() => {
										setWeekday(day.value);
										setValidationError(undefined);
									}}
									type="button"
								>
									{t(day.key)}
								</button>
							))}
						</div>
					</div>
				)}

				<div className={styles.routineWhenRow}>
					{cadenceKind === "once" && (
						<label className={styles.field}>
							<span className={styles.fieldLabel}>{t("routineDateLabel")}</span>
							<input
								className={styles.nativeInput}
								data-bots-routine-date=""
								onChange={(e) => {
									setDate(e.target.value);
									setValidationError(undefined);
								}}
								type="date"
								value={date}
							/>
						</label>
					)}
					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t("routineTimeLabel")}</span>
						<input
							className={styles.nativeInput}
							data-bots-routine-time=""
							onChange={(e) => {
								setTime(e.target.value);
								setTimeTouched(true);
								setValidationError(undefined);
							}}
							type="time"
							value={time}
						/>
					</label>
				</div>

				{errorText !== undefined && <ErrorLine text={errorText} />}

				<div className={styles.formActions}>
					<Button density="compact" disabled={action.pending} hierarchy="tertiary" onClick={onClose} type="button">
						{t("cancel")}
					</Button>
					<Button
						data-bots-routine-submit=""
						density="compact"
						disabled={action.pending || !canMake || targetSession === undefined}
						hierarchy="primary"
						pending={action.pending}
						type="submit"
					>
						{t("routineSubmit")}
					</Button>
				</div>
			</form>
		</SheetFrame>
	);
}
