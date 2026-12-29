import { Button, Input, Text, TextArea } from "@earendil-works/elanor-react";
import {
	idOf,
	mayMake,
	type SelectionRow,
	type SessionId,
	type ThingId,
	type ThingListRow,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArchiveIcon,
	AutoAwesomeIcon,
	CalendarMonthIcon,
	CloseIcon,
	CodeIcon,
	DeleteIcon,
	DescriptionIcon,
	ErrorLine,
	GroupIcon,
	LayersIcon,
	ManageDialog,
	SettingsIcon,
	SheetFrame,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useMessages,
	useNames,
	useThing,
	useThings,
	useWorkspace,
	type WholeHold,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { ExpressionId, ShapeId } from "@meowsora/bloub-core";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { formatBotStatusSubtitle } from "../bot-status.ts";
import {
	AUTOMATION_KIND,
	BotCreator,
	BotMemory,
	BotMemoryNotes,
	type BotMemoryRead,
	BotProfileKind,
	MAX_INLINE_MEMORY_BYTES,
	MAX_MEMORY_NOTE_CHARS,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { AvatarPicker } from "./avatar-picker.tsx";
import { BotCapabilities } from "./bot-capabilities.tsx";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { AutomationDetailSheet, RoutineFormSheet } from "./routine-sheet.tsx";
import { SESSION_VOICE_SETTINGS_TOKEN } from "./voice-bridge.ts";

const PROFILE_READ = ["shape", "color", "expression", "role", "pinned"] as const;
const INST_READ = ["text"] as const;
const AGENT_READ = ["main", "model", "settings"] as const;
const AGENT_MAIN_READ = ["main"] as const;
const MEMORY_NOTES_READ = ["notes", "usePersonalProfile", "canEdit"] as const;
const SESSION_WS_READ = ["makes"] as const;
const MAX_BOT_NAME_CHARS = 80;

type PanelTab = "identity" | "memory" | "manage";

const SKILL_PROMPT =
	"Distill the multi-step workflow we just completed into a concise, reusable skill at `.pi/skills/<short-slug>/SKILL.md` with clear frontmatter (`name`, `description`) and numbered steps. Show me the draft or ask approval before writing.";

const REMEMBER_ROUTINE_PROMPT =
	"Please distill my preferred way of doing the task we just finished into one short sentence under 200 characters, and save it using the remember tool so you follow it next time.";

export type BotPanelProps = {
	readonly bot: BotItem;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly automationsAvailable: boolean;
	readonly narrow: boolean;
	readonly developerMode: boolean;
	readonly onClose: () => void;
	readonly onOpenSettings: () => void;
	readonly onTogglePin: (bot: BotItem) => Promise<void>;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
};

function sameModelChoice(a: ModelChoice | null, b: ModelChoice | null): boolean {
	if (a === b) return true;
	if (a === null || b === null) return false;
	return a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
}

type PendingModelPick = {
	readonly choice: ModelChoice;
	readonly over: readonly (ModelChoice | null)[];
};

function shownModelPick(
	pending: PendingModelPick | undefined,
	saved: ModelChoice | null,
): PendingModelPick | undefined {
	return pending?.over.some((each) => sameModelChoice(saved, each)) ? pending : undefined;
}

function BotModelField({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const agents = useThings(session, { kind: AgentKind });
	const agentRow = agents.kind === "ready" ? agents.rows.findLast((r) => r.from === null) : undefined;
	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_READ);
	const modelsHold = useSessionModels(session, "own");

	const configure = agentHold.kind === "ready" ? agentHold.held.can.configure : undefined;
	const action = useAction(configure);
	const [pending, setPending] = useState<PendingModelPick | undefined>(undefined);
	const [pickError, setPickError] = useState<string | undefined>(undefined);

	useEffect(() => {
		setPending(undefined);
		setPickError(undefined);
	}, [session, agentId]);

	const mainKey = agentHold.kind === "ready" ? agentHold.held.data.main : null;
	// Read authoritative desired `settings` (matching Pi Roam's ConversationChoice), never worker-reported `conversations`.
	const currentModel = useMemo(() => {
		if (agentHold.kind !== "ready") return null;
		const mainSetting =
			mainKey !== null
				? agentHold.held.data.settings.rows.find((s) => s.conversation === mainKey)
				: undefined;
		return mainSetting?.model !== undefined ? mainSetting.model : (agentHold.held.data.model ?? null);
	}, [agentHold, mainKey]);

	const showing = agentHold.kind === "ready" ? shownModelPick(pending, currentModel) : undefined;

	useEffect(() => {
		if (pending !== undefined && agentHold.kind === "ready" && showing === undefined) {
			setPending(undefined);
		}
	}, [pending, agentHold.kind, showing]);

	const shownModel = showing === undefined ? currentModel : showing.choice;

	if (
		agents.kind === "unavailable" ||
		agentHold.kind === "unavailable" ||
		(agents.kind === "ready" && agentId === undefined)
	) {
		return null;
	}

	if (agents.kind === "failed") {
		return (
			<div className={styles.field} data-bots-model-picker="">
				<span className={styles.fieldLabel}>{t("modelLabel")}</span>
				<ErrorLine text={agents.error} />
			</div>
		);
	}

	if (agentHold.kind === "failed") {
		return (
			<div className={styles.field} data-bots-model-picker="">
				<span className={styles.fieldLabel}>{t("modelLabel")}</span>
				<ErrorLine text={agentHold.error} />
			</div>
		);
	}

	if (modelsHold.kind === "unavailable" && shownModel === null) {
		return null;
	}

	const applyModel = (choice: ModelChoice) => {
		if (configure === undefined) return;
		const mine: PendingModelPick = {
			choice,
			over: showing === undefined ? [currentModel] : [...showing.over, showing.choice],
		};
		setPending(mine);
		setPickError(undefined);
		// AgentStore.setModel atomically updates both `agents.model` and `settings[main].model` in one transaction.
		void action
			.overlap((ctx) =>
				mainKey !== null
					? configure.setModel({ conversation: mainKey, model: choice }, ctx)
					: configure.setModel({ model: choice }, ctx),
			)
			.then((res) => {
				if (res.kind === "done") {
					setPending((now) =>
						now === mine
							? { ...mine, over: mine.over.filter((each) => !sameModelChoice(each, mine.choice)) }
							: now,
					);
					return;
				}
				setPending((now) => (now === mine ? undefined : now));
				if (res.kind === "failed") {
					setPickError(res.error);
				}
			});
	};

	const pickerModels =
		agentHold.kind === "ready" && modelsHold.kind === "ready"
			? modelsHold.rows
			: modelsHold.kind === "unavailable"
				? []
				: undefined;
	const canChange = configure !== undefined && modelsHold.kind === "ready";

	return (
		<div className={styles.field} data-bots-model-picker="">
			<span className={styles.fieldLabel}>{t("modelLabel")}</span>
			{modelsHold.kind === "failed" ? (
				<ErrorLine text={modelsHold.error} />
			) : (
				<div className={styles.modelPickerWrap}>
					<ModelPicker
						models={pickerModels}
						onChange={canChange ? applyModel : undefined}
						value={shownModel}
						variant="field"
					/>
				</div>
			)}
			{modelsHold.kind === "unavailable" && <Text className={styles.panelHint}>{modelsHold.why}</Text>}
			{pickError !== undefined && <ErrorLine text={pickError} />}
		</div>
	);
}

function PersonaField({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const list = useThings(session, { kind: InstructionsKind });
	// Read ONLY the session's own InstructionsKind (`from === null`), never an ancestor Space's instructions.
	const ownRow = list.kind === "ready" ? list.rows.findLast((row) => row.from === null) : undefined;
	const instId = ownRow === undefined ? undefined : idOf(InstructionsKind, ownRow);
	const instHold = useThing(InstructionsKind, session, instId, INST_READ);
	const creatorHold = useHeld(BotCreator, {}, []);
	const action = useAction();

	const remoteText = instHold.kind === "ready" ? instHold.held.data.text : "";
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const [savedNote, setSavedNote] = useState(false);
	const value = draft ?? remoteText;

	const save = async () => {
		if (creatorHold.kind !== "ready") return;
		setSavedNote(false);
		const res = await action.run((ctx) => creatorHold.held.plain.savePersona({ session, text: value }, ctx));
		if (res.kind === "done") {
			setDraft(undefined);
			setSavedNote(true);
		}
	};

	return (
		<div className={styles.panelSubBlock}>
			<label className={styles.field}>
				<span className={styles.fieldLabel}>{t("personaLabel")}</span>
				<TextArea
					onValueChange={(next) => {
						setDraft(next);
						setSavedNote(false);
					}}
					placeholder={t("personaPlaceholder")}
					rows={5}
					value={value}
				/>
			</label>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles.panelFootRow}>
				<Text className={styles.panelHint}>{savedNote ? t("saved") : ""}</Text>
				<Button
					density="compact"
					disabled={action.pending || creatorHold.kind !== "ready"}
					hierarchy="secondary"
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

function LegacyHostMemoryEditor({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const memHold = useHeld(BotMemory, {}, []);
	const action = useAction();
	const [readState, setReadState] = useState<BotMemoryRead | undefined>(undefined);
	const [content, setContent] = useState("");
	const [savedNote, setSavedNote] = useState(false);
	const [loadError, setLoadError] = useState<string>();

	useEffect(() => {
		if (memHold.kind !== "ready") return;
		let active = true;
		setLoadError(undefined);
		void action.overlap((ctx) => memHold.held.plain.read({ session }, ctx)).then((res) => {
			if (!active) return;
			if (res.kind === "done") {
				setReadState(res.value);
				if (res.value.available) setContent(res.value.content);
			} else if (res.kind === "failed") {
				setLoadError(res.error);
			}
		});
		return () => {
			active = false;
		};
	}, [memHold, session, action.overlap]);

	if (loadError !== undefined) return <ErrorLine text={loadError} />;
	if (readState === undefined) return <Text className={styles.panelHint}>{t("loading")}</Text>;
	if (!readState.available) {
		return (
			<Text className={styles.panelHint}>
				{readState.reason === "remote-machine" ? t("memoryRemoteOnly") : t("memoryNoFolder")}
			</Text>
		);
	}

	const bytes = new TextEncoder().encode(content).length;
	const overInline = bytes > MAX_INLINE_MEMORY_BYTES;

	const save = async () => {
		if (memHold.kind !== "ready") return;
		setSavedNote(false);
		const res = await action.run((ctx) => memHold.held.plain.write({ session, content }, ctx));
		if (res.kind === "done") setSavedNote(true);
	};

	return (
		<div className={styles.panelSubBlock}>
			<div className={styles.memoryHead}>
				<span className={styles.fieldLabel}>{t("legacyMemoryTitle")}</span>
				<span className={overInline ? styles.memoryMeterWarn : styles.memoryMeter}>
					{bytes.toLocaleString()} / {MAX_INLINE_MEMORY_BYTES.toLocaleString()} B
				</span>
			</div>
			<TextArea
				onValueChange={(next) => {
					setContent(next);
					setSavedNote(false);
				}}
				placeholder={t("memoryPlaceholder")}
				rows={6}
				value={content}
			/>
			{overInline && <Text className={styles.memoryWarnText}>{t("memoryOverLimit")}</Text>}
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles.panelFootRow}>
				<Text className={styles.panelHint}>{savedNote ? t("saved") : ""}</Text>
				<Button
					density="compact"
					disabled={action.pending || memHold.kind !== "ready"}
					hierarchy="secondary"
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

function ConsumerMemoryTab({
	session,
	developerMode,
}: {
	readonly session: SessionId;
	readonly developerMode: boolean;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(BotMemoryNotes, { session }, MEMORY_NOTES_READ);
	const memoryApi = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction();
	const statusAction = useAction();
	const [draft, setDraft] = useState("");
	const [editingId, setEditingId] = useState<string | undefined>(undefined);
	const [editingText, setEditingText] = useState("");
	const [showLegacy, setShowLegacy] = useState(false);
	const [privacyStatus, setPrivacyStatus] = useState<{ readonly isShared: boolean } | undefined>(undefined);

	useEffect(() => {
		if (memoryApi === undefined) return;
		let active = true;
		void statusAction.overlap((ctx) => memoryApi.status({}, ctx)).then((res) => {
			if (active && res.kind === "done") {
				setPrivacyStatus({ isShared: res.value.isShared });
			}
		});
		return () => {
			active = false;
		};
	}, [memoryApi, session, statusAction.overlap]);

	const notes = hold.kind === "ready" ? hold.held.data.notes : [];
	const usePersonalProfile = hold.kind === "ready" ? hold.held.data.usePersonalProfile : true;
	const canEdit = hold.kind === "ready" ? hold.held.data.canEdit : false;
	const privacyLoaded = privacyStatus !== undefined;
	const isShared = privacyStatus?.isShared === true;

	const addNote = async () => {
		const text = draft.trim();
		if (text.length === 0 || memoryApi === undefined || !canEdit) return;
		const res = await action.run((ctx) => memoryApi.add({ text }, ctx));
		if (res.kind === "done") setDraft("");
	};

	const startEditing = (id: string, text: string) => {
		if (!canEdit) return;
		setEditingId(id);
		setEditingText(text);
	};

	const cancelEditing = () => {
		setEditingId(undefined);
		setEditingText("");
	};

	const saveEdit = async () => {
		if (editingId === undefined || memoryApi === undefined || !canEdit) return;
		const text = editingText.trim();
		if (text.length === 0) return;
		const targetId = editingId;
		const res = await action.run((ctx) => memoryApi.update({ id: targetId, text }, ctx));
		if (res.kind === "done") {
			setEditingId(undefined);
			setEditingText("");
		}
	};

	const forgetNote = async (id: string) => {
		if (memoryApi === undefined || !canEdit) return;
		if (editingId === id) cancelEditing();
		await action.run((ctx) => memoryApi.forget({ id }, ctx));
	};

	const togglePersonal = async (enabled: boolean) => {
		if (memoryApi === undefined || !canEdit || isShared) return;
		await action.run((ctx) => memoryApi.setUsePersonalProfile({ enabled }, ctx));
	};

	return (
		<div className={styles.panelSection} data-bots-memory-tab="">
			<span className={styles.fieldLabel}>{t("memoryLabel")}</span>

			{canEdit && (
				<form
					className={styles.memoryAddRow}
					onSubmit={(event) => {
						event.preventDefault();
						void addNote();
					}}
				>
					<Input
						maxLength={MAX_MEMORY_NOTE_CHARS}
						onValueChange={setDraft}
						placeholder={t("memoryAddPlaceholder")}
						value={draft}
					/>
					<Button
						density="compact"
						disabled={action.pending || memoryApi === undefined || draft.trim().length === 0}
						hierarchy="primary"
						pending={action.pending}
						type="submit"
					>
						{t("add")}
					</Button>
				</form>
			)}

			{action.error !== undefined && <ErrorLine text={action.error} />}

			{notes.length === 0 ? (
				<Text className={styles.panelHint}>{t("memoryEmpty")}</Text>
			) : (
				<ul className={styles.memoryList}>
					{notes.map((note) => {
						const isEditing = canEdit && editingId === note.id;
						const metaLine = [note.byName, note.until ? `→ ${note.until}` : ""].filter(Boolean).join(" · ");
						return (
							<li className={styles.memoryChip} data-bots-memory-note={note.id} key={note.id}>
								{isEditing ? (
									<form
										className={styles.memoryEditForm}
										onSubmit={(event) => {
											event.preventDefault();
											void saveEdit();
										}}
									>
										<Input
											data-bots-memory-edit-input=""
											maxLength={MAX_MEMORY_NOTE_CHARS}
											onKeyDown={(event) => {
												if (event.key === "Escape") {
													event.stopPropagation();
													cancelEditing();
												}
											}}
											onValueChange={setEditingText}
											value={editingText}
										/>
										<div className={styles.memoryEditActions}>
											<Button
												density="compact"
												disabled={action.pending}
												hierarchy="tertiary"
												onClick={cancelEditing}
												type="button"
											>
												{t("cancel")}
											</Button>
											<Button
												density="compact"
												disabled={action.pending || editingText.trim().length === 0}
												hierarchy="primary"
												pending={action.pending}
												type="submit"
											>
												{t("save")}
											</Button>
										</div>
									</form>
								) : (
									<>
										{canEdit ? (
											<button
												aria-label={t("memoryEdit")}
												className={styles.memoryChipTrigger}
												data-bots-memory-edit=""
												disabled={action.pending}
												onClick={() => startEditing(note.id, note.text)}
												title={t("memoryEdit")}
												type="button"
											>
												<span className={styles.memoryChipText}>{note.text}</span>
												{metaLine.length > 0 && <span className={styles.memoryChipMeta}>{metaLine}</span>}
											</button>
										) : (
											<span className={styles.memoryChipBody}>
												<span className={styles.memoryChipText}>{note.text}</span>
												{metaLine.length > 0 && <span className={styles.memoryChipMeta}>{metaLine}</span>}
											</span>
										)}
										{canEdit && (
											<button
												aria-label={t("memoryDelete")}
												className={styles.memoryRemoveBtn}
												disabled={action.pending}
												onClick={() => void forgetNote(note.id)}
												title={t("memoryDelete")}
												type="button"
											>
												<CloseIcon />
											</button>
										)}
									</>
								)}
							</li>
						);
					})}
				</ul>
			)}

			{!developerMode && canEdit && <RememberRoutineButton session={session} />}

			<div className={styles.devModeCard}>
				<label className={styles.checkboxRow}>
					<input
						checked={privacyLoaded && !isShared && usePersonalProfile}
						disabled={!privacyLoaded || isShared || !canEdit || action.pending}
						onChange={(event) => void togglePersonal(event.target.checked)}
						type="checkbox"
					/>
					<span>{t("memoryPersonalToggle")}</span>
				</label>
				<Text className={styles.panelHint}>
					{!privacyLoaded
						? t("loading")
						: isShared
							? t("memoryPersonalSharedNote")
							: t("memoryPersonalPrivateHint")}
				</Text>
			</div>

			{developerMode && (
				<div className={styles.advancedBlock}>
					<button
						aria-expanded={showLegacy}
						className={styles.advancedToggle}
						onClick={() => setShowLegacy((open) => !open)}
						type="button"
					>
						{t("legacyMemoryTitle")}
					</button>
					{showLegacy && <LegacyHostMemoryEditor session={session} />}
				</div>
			)}
		</div>
	);
}

function SessionPromptButton({
	session,
	prompt,
	label,
	sentHint,
	iconStart,
	testAttr,
}: {
	readonly session: SessionId;
	readonly prompt: string;
	readonly label: string;
	readonly sentHint: string;
	readonly iconStart?: ReactNode;
	readonly testAttr?: string;
}) {
	const agents = useThings(session, { kind: AgentKind });
	const agentRow = agents.kind === "ready" ? agents.rows.findLast((row) => row.from === null) : undefined;
	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_MAIN_READ);
	const mainKey = agentHold.kind === "ready" ? agentHold.held.data.main : null;
	const convHold = useHeld(AgentConversation, mainKey === null ? undefined : { session, conversation: mainKey }, []);
	const action = useAction();
	const [sent, setSent] = useState(false);

	const send = convHold.kind === "ready" ? convHold.held.can.send : undefined;
	const trigger = async () => {
		if (send === undefined) return;
		const res = await action.run((ctx) =>
			send.submit({ parts: [prompt], whenBusy: "followUp", requestId: uuidv7() }, ctx),
		);
		if (res.kind === "done") setSent(true);
	};

	return (
		<div className={styles.panelActionBlock}>
			<Button
				{...(testAttr === undefined ? {} : { [testAttr]: "" })}
				density="compact"
				disabled={action.pending || send === undefined}
				hierarchy="secondary"
				iconStart={iconStart}
				onClick={() => void trigger()}
				pending={action.pending}
			>
				{label}
			</Button>
			{sent && <Text className={styles.panelHint}>{sentHint}</Text>}
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</div>
	);
}

function RememberRoutineButton({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	return (
		<SessionPromptButton
			iconStart={<AutoAwesomeIcon />}
			label={t("rememberRoutine")}
			prompt={REMEMBER_ROUTINE_PROMPT}
			sentHint={t("rememberRoutineSent")}
			session={session}
			testAttr="data-bots-remember-routine"
		/>
	);
}

function SaveSkillButton({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	return (
		<SessionPromptButton
			iconStart={<AutoAwesomeIcon />}
			label={t("saveWorkflowAsSkill")}
			prompt={SKILL_PROMPT}
			sentHint={t("skillPromptSent")}
			session={session}
		/>
	);
}

function PanelArtifactsSection({
	session,
	narrow,
	thingsHold,
	onCloseDesktop,
}: {
	readonly session: SessionId;
	readonly narrow: boolean;
	readonly thingsHold: WholeHold<ThingListRow>;
	readonly onCloseDesktop: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const names = useNames();

	const items = useMemo(() => {
		if (thingsHold.kind !== "ready") return [];
		return thingsHold.rows.filter(
			(row) => row.from === null && (row.kind === WidgetKind.name || row.kind === DocumentKind.name),
		);
	}, [thingsHold]);

	if (items.length === 0) return null;

	return (
		<div className={styles.field} data-bots-panel-artifacts="">
			<span className={styles.fieldLabel}>{t("boardsAndDocs")}</span>
			<div className={styles.workList}>
				{items.map((row) => {
					const isWidget = row.kind === WidgetKind.name;
					const label = row.name || names.thing(row.kind, row.name);
					return (
						<button
							className={styles.miniRow}
							key={row.thing}
							onClick={() => {
								// On mobile narrow sheets (`useSheet`), never call `sheet.close()` (`history.back()`)
								// before `links.open(...)` — navigation takes over the sheet entry without a popstate race.
								if (!narrow) onCloseDesktop();
								links.open({ kind: "thing", workspace: session, thing: row.thing });
							}}
							type="button"
						>
							{isWidget ? <LayersIcon /> : <DescriptionIcon />}
							<span className={styles.miniRowName}>{label}</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

function ManageTabContent({
	bot,
	automations,
	canMakeAutomation,
	canShare,
	narrow,
	developerMode,
	privacyRefreshTick,
	busyAction,
	confirmingDelete,
	actionError,
	onClose,
	onOpenShare,
	onOpenSettings,
	onTogglePin,
	onDuplicate,
	onArchive,
	onDelete,
	onStartDelete,
	onCancelDelete,
}: {
	readonly bot: BotItem;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly canMakeAutomation: boolean;
	readonly canShare: boolean;
	readonly narrow: boolean;
	readonly developerMode: boolean;
	readonly privacyRefreshTick: number;
	readonly busyAction: boolean;
	readonly confirmingDelete: boolean;
	readonly actionError: string | undefined;
	readonly onClose: () => void;
	readonly onOpenShare: () => void;
	readonly onOpenSettings: () => void;
	readonly onTogglePin: () => void;
	readonly onDuplicate: () => void;
	readonly onArchive: () => void;
	readonly onDelete: () => void;
	readonly onStartDelete: () => void;
	readonly onCancelDelete: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const thingsHold = useThings(bot.session);
	const [createRoutineOpen, setCreateRoutineOpen] = useState(false);
	const [selectedAutomationId, setSelectedAutomationId] = useState<ThingId | undefined>(undefined);

	const selectedAutomation =
		selectedAutomationId === undefined ? undefined : automations.find((row) => row.row === selectedAutomationId);

	useEffect(() => {
		if (selectedAutomationId !== undefined && selectedAutomation === undefined) {
			setSelectedAutomationId(undefined);
		}
	}, [selectedAutomationId, selectedAutomation]);

	return (
		<div className={styles.panelSection}>
			{canShare && (
				<div className={styles.shareCard}>
					<Text className={styles.panelHint}>{t("shareBotHint")}</Text>
					<Button density="compact" hierarchy="primary" iconStart={<GroupIcon />} onClick={onOpenShare}>
						{t("shareBot")}
					</Button>
				</div>
			)}

			<BotCapabilities refreshTick={privacyRefreshTick} session={bot.session} thingsHold={thingsHold} />

			{(automations.length > 0 || canMakeAutomation) && (
				<div className={styles.field} data-bots-panel-automations="">
					<div className={styles.panelSectionHead}>
						<span className={styles.fieldLabel}>{t("automationsForBot")}</span>
						{canMakeAutomation && (
							<Button
								data-bots-add-routine=""
								density="compact"
								hierarchy="secondary"
								iconStart={<AddIcon />}
								onClick={() => setCreateRoutineOpen(true)}
							>
								{t("addRoutineButton")}
							</Button>
						)}
					</div>
					{automations.length === 0 ? (
						<Text className={styles.panelHint}>{t("routineEmptyHint")}</Text>
					) : (
						<div className={styles.workList}>
							{automations.map((row) => (
								<button
									className={styles.miniRow}
									data-bots-automation-row={row.row}
									key={row.row}
									onClick={() => setSelectedAutomationId(row.row)}
									type="button"
								>
									<CalendarMonthIcon />
									<span className={styles.miniRowName}>{row.name}</span>
								</button>
							))}
						</div>
					)}
				</div>
			)}

			<PanelArtifactsSection narrow={narrow} onCloseDesktop={onClose} session={bot.session} thingsHold={thingsHold} />

			<div className={styles.panelActionList}>
				<Button density="compact" disabled={busyAction} hierarchy="secondary" onClick={onTogglePin}>
					{bot.pinned ? t("unpin") : t("pin")}
				</Button>
				<Button density="compact" disabled={busyAction} hierarchy="secondary" onClick={onDuplicate}>
					{t("duplicate")}
				</Button>
				<Button
					density="compact"
					disabled={busyAction}
					hierarchy="secondary"
					iconStart={<ArchiveIcon />}
					onClick={onArchive}
				>
					{t("archive")}
				</Button>
				{developerMode && (
					<>
						<SaveSkillButton session={bot.session} />
						<Button density="compact" hierarchy="secondary" iconStart={<SettingsIcon />} onClick={onOpenSettings}>
							{t("settings")}
						</Button>
						<Button
							density="compact"
							hierarchy="secondary"
							iconStart={<CodeIcon />}
							onClick={() =>
								links.open({ kind: "workspace", workspace: bot.session }, { kind: "app", app: CodingApp })
							}
						>
							{t("openInCoding")}
						</Button>
					</>
				)}
				{!confirmingDelete ? (
					<Button
						density="compact"
						disabled={busyAction}
						hierarchy="tertiary"
						iconStart={<DeleteIcon />}
						onClick={onStartDelete}
						semantic="negative"
					>
						{t("deleteBot")}
					</Button>
				) : (
					<div className={styles.confirmRow}>
						<Button density="compact" disabled={busyAction} onClick={onCancelDelete}>
							{t("cancel")}
						</Button>
						<Button
							density="compact"
							disabled={busyAction}
							hierarchy="primary"
							onClick={onDelete}
							semantic="negative"
						>
							{t("confirmDelete")}
						</Button>
					</div>
				)}
			</div>
			{actionError !== undefined && <ErrorLine text={actionError} />}

			{selectedAutomation !== undefined && (
				<AutomationDetailSheet
					automation={selectedAutomation}
					onClose={() => setSelectedAutomationId(undefined)}
				/>
			)}
			{createRoutineOpen && (
				<RoutineFormSheet
					bots={[bot]}
					initialSession={bot.session}
					onClose={() => setCreateRoutineOpen(false)}
				/>
			)}
		</div>
	);
}

export function BotPanel({
	bot,
	automations,
	automationsAvailable,
	narrow,
	developerMode,
	onClose,
	onOpenSettings,
	onTogglePin,
	onDuplicate,
	onArchive,
	onDelete,
}: BotPanelProps) {
	const { t } = useMessages(messages);
	const SessionVoiceSettings = useComponent(SESSION_VOICE_SETTINGS_TOKEN);
	const [tab, setTab] = useState<PanelTab>("identity");
	const [name, setName] = useState(bot.name);
	const [shape, setShape] = useState<ShapeId>(bot.avatar.shape);
	const [color, setColor] = useState(bot.avatar.color);
	const [expression, setExpression] = useState<ExpressionId>(bot.avatar.expression);
	const [role, setRole] = useState(bot.role);
	const [nameError, setNameError] = useState<string | undefined>(undefined);
	const [savedIdentity, setSavedIdentity] = useState(false);
	const [showAvatarPicker, setShowAvatarPicker] = useState(false);
	const [showConsumerAdvanced, setShowConsumerAdvanced] = useState(false);
	const [shareOpen, setShareOpen] = useState(false);
	const [privacyRefreshTick, setPrivacyRefreshTick] = useState(0);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	const [busyAction, setBusyAction] = useState(false);
	const [actionError, setActionError] = useState<string>();

	useEffect(() => {
		setName(bot.name);
	}, [bot.name]);

	const profileHold = useThing(BotProfileKind, bot.session, bot.profileId, PROFILE_READ);
	const sessionWsHold = useWorkspace(bot.session, SESSION_WS_READ);
	const editProfile = profileHold.kind === "ready" ? profileHold.held.can.edit : undefined;
	const renameWs = sessionWsHold.kind === "ready" ? sessionWsHold.held.can.rename : undefined;
	const canShare = sessionWsHold.kind === "ready" && sessionWsHold.held.can.share !== undefined;
	const canMakeAutomation =
		automationsAvailable &&
		sessionWsHold.kind === "ready" &&
		sessionWsHold.held.can.make !== undefined &&
		mayMake(sessionWsHold.held.data.makes, { name: AUTOMATION_KIND });
	const canSaveIdentity = editProfile !== undefined || renameWs !== undefined;
	const action = useAction();

	const saveIdentity = async () => {
		if (!canSaveIdentity) return;
		setSavedIdentity(false);
		setNameError(undefined);
		const trimmedName = name.trim();
		if (renameWs !== undefined && trimmedName.length === 0) {
			setNameError(t("nameRequired"));
			return;
		}
		const res = await action.run(async (ctx) => {
			if (renameWs !== undefined && trimmedName !== bot.name) {
				await renameWs.setName({ name: trimmedName }, ctx);
			}
			if (editProfile !== undefined) {
				await editProfile.update({ shape, color, expression, role: role.trim() }, ctx);
			}
		});
		if (res.kind === "done") setSavedIdentity(true);
	};

	const runContactAction = async (fn: () => Promise<void>) => {
		setBusyAction(true);
		setActionError(undefined);
		try {
			await fn();
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		} finally {
			setBusyAction(false);
		}
	};

	const statusSubtitle = formatBotStatusSubtitle(bot.status, t);

	const tabsBar = (
		<div className={styles.panelTabs} role="tablist">
			{(["identity", "memory", "manage"] as const).map((id) => (
				<button
					aria-selected={tab === id}
					className={tab === id ? styles.panelTabActive : styles.panelTab}
					key={id}
					onClick={() => setTab(id)}
					role="tab"
					type="button"
				>
					<span className={styles.panelTabLabel}>{t(id)}</span>
				</button>
			))}
		</div>
	);

	const tabContent = (
		<>
			{tab === "identity" && (
				<div className={styles.panelSection}>
					<div className={styles.formPreview}>
						<BotMascot
							activeHeader
							avatar={{ shape, color, expression }}
							label={name.trim() || bot.name}
							size={56}
						/>
						<div className={styles.formPreviewText}>
							<Text className={styles.formPreviewName}>{name.trim() || bot.name}</Text>
							<Text className={styles.formPreviewRole}>{role.trim() || statusSubtitle}</Text>
						</div>
					</div>

					{developerMode && <BotModelField session={bot.session} />}

					{SessionVoiceSettings !== undefined && (
						<div className={styles.panelSubBlock} data-bots-voice-settings="">
							<SessionVoiceSettings label={bot.name} session={bot.session} simpleStatus={!developerMode} />
						</div>
					)}

					<div className={styles.panelSubBlock}>
						{renameWs !== undefined && (
							<label className={styles.field}>
								<span className={styles.fieldLabel}>{t("nameLabel")}</span>
								<Input
									data-bots-rename-input=""
									maxLength={MAX_BOT_NAME_CHARS}
									onValueChange={(v) => {
										setName(v);
										setNameError(undefined);
										setSavedIdentity(false);
									}}
									placeholder={t("namePlaceholder")}
									value={name}
								/>
							</label>
						)}

						<label className={styles.field}>
							<span className={styles.fieldLabel}>{t("roleLabel")}</span>
							<Input
								onValueChange={(v) => {
									setRole(v);
									setSavedIdentity(false);
								}}
								placeholder={t("rolePlaceholder")}
								value={role}
							/>
						</label>

						<button
							aria-expanded={showAvatarPicker}
							className={styles.advancedToggle}
							onClick={() => setShowAvatarPicker((open) => !open)}
							type="button"
						>
							{`${t("shapeLabel")} · ${t("colorLabel")}`}
						</button>

						{showAvatarPicker && (
							<AvatarPicker
								color={color}
								expression={expression}
								onColor={(next) => {
									setColor(next);
									setSavedIdentity(false);
								}}
								onExpression={(next) => {
									setExpression(next);
									setSavedIdentity(false);
								}}
								onShape={(next) => {
									setShape(next);
									setSavedIdentity(false);
								}}
								shape={shape}
							/>
						)}

						{nameError !== undefined && <ErrorLine text={nameError} />}
						{action.error !== undefined && <ErrorLine text={action.error} />}
						<div className={styles.panelFootRow}>
							<Text className={styles.panelHint}>{savedIdentity ? t("saved") : ""}</Text>
							<Button
								density="compact"
								disabled={action.pending || !canSaveIdentity}
								hierarchy="primary"
								onClick={() => void saveIdentity()}
								pending={action.pending}
							>
								{t("save")}
							</Button>
						</div>
					</div>

					{developerMode ? (
						<PersonaField session={bot.session} />
					) : (
						<div className={styles.advancedBlock} data-bots-advanced-identity="">
							<button
								aria-expanded={showConsumerAdvanced}
								className={styles.advancedToggle}
								data-bots-advanced-toggle=""
								onClick={() => setShowConsumerAdvanced((open) => !open)}
								type="button"
							>
								{t("advancedOptions")}
							</button>
							{showConsumerAdvanced && (
								<div className={styles.advancedFields}>
									<BotModelField session={bot.session} />
									<PersonaField session={bot.session} />
								</div>
							)}
						</div>
					)}
				</div>
			)}

			{tab === "memory" && <ConsumerMemoryTab developerMode={developerMode} session={bot.session} />}

			{tab === "manage" && (
				<ManageTabContent
					actionError={actionError}
					automations={automations}
					bot={bot}
					busyAction={busyAction}
					canMakeAutomation={canMakeAutomation}
					canShare={canShare}
					confirmingDelete={confirmingDelete}
					developerMode={developerMode}
					narrow={narrow}
					onArchive={() => void runContactAction(() => onArchive(bot))}
					onCancelDelete={() => setConfirmingDelete(false)}
					onClose={onClose}
					onDelete={() => void runContactAction(() => onDelete(bot))}
					onDuplicate={() => void runContactAction(() => onDuplicate(bot))}
					onOpenSettings={onOpenSettings}
					onOpenShare={() => setShareOpen(true)}
					onStartDelete={() => setConfirmingDelete(true)}
					onTogglePin={() => void runContactAction(() => onTogglePin(bot))}
					privacyRefreshTick={privacyRefreshTick}
				/>
			)}

			{shareOpen && (
				<ManageDialog
					onClose={() => {
						setShareOpen(false);
						setPrivacyRefreshTick((n) => n + 1);
					}}
					workspace={bot.session}
				/>
			)}
		</>
	);

	if (narrow) {
		return (
			<SheetFrame onClose={onClose} title={bot.name}>
				<div className={styles.panelSheetBody} data-bots-panel="">
					{tabsBar}
					{tabContent}
				</div>
			</SheetFrame>
		);
	}

	return (
		<aside aria-label={t("botPanel")} className={styles.botPanel} data-bots-panel="">
			<div className={styles.botPanelHeader}>
				<span className={styles.botPanelTitle}>{bot.name}</span>
				<button aria-label={t("closePanel")} className={styles.iconBtn} onClick={onClose} type="button">
					<CloseIcon />
				</button>
			</div>
			<div className={styles.panelTabsWrap}>{tabsBar}</div>
			<div className={styles.panelBody}>{tabContent}</div>
		</aside>
	);
}
