import { Button, Input, Text, TextArea } from "@earendil-works/elanor-react";
import {
	idOf,
	type SelectionRow,
	type SessionId,
	type ThingId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { InstructionsKind } from "@earendil-works/pi-roam/v1/prompt";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	AutoAwesomeIcon,
	CalendarMonthIcon,
	CloseIcon,
	CodeIcon,
	DeleteIcon,
	ErrorLine,
	SettingsIcon,
	SheetFrame,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { ExpressionId, ShapeId } from "@meowsora/bloub-core";
import { useEffect, useState } from "react";
import {
	BotCreator,
	BotMemory,
	type BotMemoryRead,
	BotProfileKind,
	MAX_INLINE_MEMORY_BYTES,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { deriveSttEngineLabel } from "../voice-helpers.ts";
import { AvatarPicker } from "./avatar-picker.tsx";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import type { AudioInputDevice, VoicePreferences, VoiceStatus } from "./voice-prefs.ts";

const PROFILE_READ = ["shape", "color", "expression", "role", "pinned"] as const;
const INST_READ = ["text"] as const;
const AGENT_READ = ["main"] as const;

type PanelTab = "identity" | "persona" | "memory" | "voice" | "actions";

const SKILL_PROMPT =
	"Distill the multi-step workflow we just completed into a concise, reusable skill at `.pi/skills/<short-slug>/SKILL.md` with clear frontmatter (`name`, `description`) and numbered steps. Show me the draft or ask approval before writing.";

export type BotPanelProps = {
	readonly bot: BotItem;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly narrow: boolean;
	readonly voicePrefs: VoicePreferences;
	readonly voiceStatus: VoiceStatus | undefined;
	readonly audioInputs: readonly AudioInputDevice[];
	readonly onUpdateVoicePrefs: (patch: Partial<VoicePreferences>) => void;
	readonly onOpenVoicePicker: () => void;
	readonly onClose: () => void;
	readonly onOpenSettings: () => void;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
};

function PersonaEditor({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const list = useThings(session, { kind: InstructionsKind });
	const firstRow = list.kind === "ready" ? list.rows[0] : undefined;
	const instId = firstRow === undefined ? undefined : idOf(InstructionsKind, firstRow);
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
		<div className={styles.panelSection}>
			<label className={styles.field}>
				<span className={styles.fieldLabel}>{t("personaLabel")}</span>
				<TextArea
					onValueChange={(next) => {
						setDraft(next);
						setSavedNote(false);
					}}
					placeholder={t("personaPlaceholder")}
					rows={8}
					value={value}
				/>
			</label>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles.panelFootRow}>
				<Text className={styles.panelHint}>{savedNote ? t("saved") : ""}</Text>
				<Button
					disabled={action.pending || creatorHold.kind !== "ready"}
					hierarchy="primary"
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

function MemoryEditor({ session }: { readonly session: SessionId }) {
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
		<div className={styles.panelSection}>
			<div className={styles.memoryHead}>
				<span className={styles.fieldLabel}>{t("memoryLabel")}</span>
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
				rows={8}
				value={content}
			/>
			{overInline && <Text className={styles.memoryWarnText}>{t("memoryOverLimit")}</Text>}
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles.panelFootRow}>
				<Text className={styles.panelHint}>{savedNote ? t("saved") : ""}</Text>
				<Button
					disabled={action.pending || memHold.kind !== "ready"}
					hierarchy="primary"
					onClick={() => void save()}
					pending={action.pending}
				>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

function SaveSkillButton({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const agents = useThings(session, { kind: AgentKind });
	const agentRow = agents.kind === "ready" ? agents.rows[0] : undefined;
	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_READ);
	const mainKey = agentHold.kind === "ready" ? agentHold.held.data.main : null;
	const convHold = useHeld(AgentConversation, mainKey === null ? undefined : { session, conversation: mainKey }, []);
	const action = useAction();
	const [sent, setSent] = useState(false);

	const send = convHold.kind === "ready" ? convHold.held.can.send : undefined;
	const trigger = async () => {
		if (send === undefined) return;
		const res = await action.run((ctx) =>
			send.submit({ parts: [SKILL_PROMPT], whenBusy: "followUp", requestId: uuidv7() }, ctx),
		);
		if (res.kind === "done") setSent(true);
	};

	return (
		<div className={styles.panelActionBlock}>
			<Button
				density="compact"
				disabled={action.pending || send === undefined}
				hierarchy="secondary"
				iconStart={<AutoAwesomeIcon />}
				onClick={() => void trigger()}
				pending={action.pending}
			>
				{t("saveWorkflowAsSkill")}
			</Button>
			{sent && <Text className={styles.panelHint}>{t("skillPromptSent")}</Text>}
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</div>
	);
}

export function BotPanel({
	bot,
	automations,
	narrow,
	voicePrefs,
	voiceStatus,
	audioInputs,
	onUpdateVoicePrefs,
	onOpenVoicePicker,
	onClose,
	onOpenSettings,
	onDuplicate,
	onArchive,
	onDelete,
}: BotPanelProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [tab, setTab] = useState<PanelTab>("identity");
	const [shape, setShape] = useState<ShapeId>(bot.avatar.shape);
	const [color, setColor] = useState(bot.avatar.color);
	const [expression, setExpression] = useState<ExpressionId>(bot.avatar.expression);
	const [role, setRole] = useState(bot.role);
	const [pinned, setPinned] = useState(bot.pinned);
	const [savedIdentity, setSavedIdentity] = useState(false);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	const [busyAction, setBusyAction] = useState(false);
	const [actionError, setActionError] = useState<string>();

	const profileHold = useThing(BotProfileKind, bot.session, bot.profileId, PROFILE_READ);
	const editProfile = profileHold.kind === "ready" ? profileHold.held.can.edit : undefined;
	const action = useAction();

	const saveIdentity = async () => {
		if (editProfile === undefined) return;
		setSavedIdentity(false);
		const res = await action.run((ctx) =>
			editProfile.update({ shape, color, expression, role: role.trim(), pinned }, ctx),
		);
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

	const body = (
		<div className={styles.panelBody} data-bots-panel="">
			<div className={styles.panelTabs} role="tablist">
				{(["identity", "persona", "memory", "voice", "actions"] as const).map((id) => (
					<button
						aria-selected={tab === id}
						className={tab === id ? styles.panelTabActive : styles.panelTab}
						key={id}
						onClick={() => setTab(id)}
						role="tab"
						type="button"
					>
						{t(id === "voice" ? "voiceTab" : id)}
					</button>
				))}
			</div>

			{tab === "identity" && (
				<div className={styles.panelSection}>
					<div className={styles.formPreview}>
						<BotMascot activeHeader avatar={{ shape, color, expression }} label={bot.name} size={56} />
						<div className={styles.formPreviewText}>
							<Text className={styles.formPreviewName}>{bot.name}</Text>
							<Text className={styles.formPreviewRole}>{role.trim() || bot.status.subtitle}</Text>
						</div>
					</div>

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

					<label className={styles.checkboxRow}>
						<input
							checked={pinned}
							onChange={(e) => {
								setPinned(e.target.checked);
								setSavedIdentity(false);
							}}
							type="checkbox"
						/>
						<span>{t("pinnedLabel")}</span>
					</label>

					{action.error !== undefined && <ErrorLine text={action.error} />}
					<div className={styles.panelFootRow}>
						<Text className={styles.panelHint}>{savedIdentity ? t("saved") : ""}</Text>
						<Button
							disabled={action.pending || editProfile === undefined}
							hierarchy="primary"
							onClick={() => void saveIdentity()}
							pending={action.pending}
						>
							{t("save")}
						</Button>
					</div>
				</div>
			)}

			{tab === "persona" && <PersonaEditor session={bot.session} />}

			{tab === "memory" && <MemoryEditor session={bot.session} />}

			{tab === "voice" && (
				<div className={styles.panelSection} data-bots-voice-settings="">
					<div className={styles.voiceSettingRow}>
						<div className={styles.voiceSettingInfo}>
							<span className={styles.fieldLabel}>{t("voiceSelectLabel")}</span>
							<Text className={styles.panelHint}>
								{voicePrefs.voiceId || voiceStatus?.tts.defaultVoice || "Browser"}
							</Text>
						</div>
						<Button density="compact" hierarchy="secondary" onClick={onOpenVoicePicker}>
							{t("voiceChange")}
						</Button>
					</div>

					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t("voiceMicDevice")}</span>
						<select
							className={styles.select}
							onChange={(e) => onUpdateVoicePrefs({ micDeviceId: e.target.value })}
							value={voicePrefs.micDeviceId}
						>
							<option value="">{t("voiceSystemDefault")}</option>
							{audioInputs.map((dev) => (
								<option key={dev.deviceId} value={dev.deviceId}>
									{dev.label}
								</option>
							))}
						</select>
					</label>

					<label className={styles.field}>
						<div className={styles.memoryHead}>
							<span className={styles.fieldLabel}>{t("voiceVolume")}</span>
							<span className={styles.memoryMeter}>{`${Math.round(voicePrefs.volume * 100)}%`}</span>
						</div>
						<input
							className={styles.volumeSlider}
							max={100}
							min={0}
							onChange={(e) => onUpdateVoicePrefs({ volume: Number(e.target.value) / 100 })}
							step={5}
							type="range"
							value={Math.round(voicePrefs.volume * 100)}
						/>
					</label>

					<div className={styles.voiceLangRow}>
						{(["vi-VN", "en-US"] as const).map((code) => (
							<button
								aria-pressed={voicePrefs.lang === code}
								className={voicePrefs.lang === code ? styles.pickerChipActive : styles.pickerChip}
								key={code}
								onClick={() => onUpdateVoicePrefs({ lang: code })}
								type="button"
							>
								{code === "vi-VN" ? "Tiếng Việt" : "English"}
							</button>
						))}
					</div>

					<div className={styles.voiceToggles}>
						<label className={styles.checkboxRow}>
							<input
								checked={voicePrefs.handsFree}
								onChange={(e) => onUpdateVoicePrefs({ handsFree: e.target.checked })}
								type="checkbox"
							/>
							<span>{t("handsFree")}</span>
						</label>
						<label className={styles.checkboxRow}>
							<input
								checked={voicePrefs.autoRead}
								onChange={(e) => onUpdateVoicePrefs({ autoRead: e.target.checked })}
								type="checkbox"
							/>
							<span>{t("autoRead")}</span>
						</label>
					</div>

					<Text className={styles.panelHint}>
						{voiceStatus === undefined
							? t("voicePrivacyNote")
							: `TTS: ${voiceStatus.tts.available ? (voiceStatus.tts.provider === "vieneu" ? "VieNeu-TTS" : "Local TTS") : "Browser"} · Mic: ${deriveSttEngineLabel(voiceStatus.stt.model, voiceStatus.stt.available)}`}
					</Text>
				</div>
			)}

			{tab === "actions" && (
				<div className={styles.panelSection}>
					{automations.length > 0 && (
						<div className={styles.field}>
							<span className={styles.fieldLabel}>{t("automationsForBot")}</span>
							<div className={styles.workList}>
								{automations.map((row) => (
									<button
										className={styles.miniRow}
										key={row.row}
										onClick={() => links.open({ kind: "thing", workspace: row.parent, thing: row.row })}
										type="button"
									>
										<CalendarMonthIcon />
										<span className={styles.miniRowName}>{row.name}</span>
									</button>
								))}
							</div>
						</div>
					)}

					<SaveSkillButton session={bot.session} />

					<div className={styles.panelActionList}>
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
						<Button
							density="compact"
							disabled={busyAction}
							hierarchy="secondary"
							onClick={() => void runContactAction(() => onDuplicate(bot))}
						>
							{t("duplicate")}
						</Button>
						<Button
							density="compact"
							disabled={busyAction}
							hierarchy="secondary"
							iconStart={<ArchiveIcon />}
							onClick={() => void runContactAction(() => onArchive(bot))}
						>
							{t("archive")}
						</Button>
						{!confirmingDelete ? (
							<Button
								density="compact"
								disabled={busyAction}
								hierarchy="tertiary"
								iconStart={<DeleteIcon />}
								onClick={() => setConfirmingDelete(true)}
								semantic="negative"
							>
								{t("deleteBot")}
							</Button>
						) : (
							<div className={styles.confirmRow}>
								<Button density="compact" disabled={busyAction} onClick={() => setConfirmingDelete(false)}>
									{t("cancel")}
								</Button>
								<Button
									density="compact"
									disabled={busyAction}
									hierarchy="primary"
									onClick={() => void runContactAction(() => onDelete(bot))}
									semantic="negative"
								>
									{t("confirmDelete")}
								</Button>
							</div>
						)}
					</div>
					{actionError !== undefined && <ErrorLine text={actionError} />}
				</div>
			)}
		</div>
	);

	if (narrow) {
		return (
			<SheetFrame onClose={onClose} title={bot.name}>
				{body}
			</SheetFrame>
		);
	}

	return (
		<aside aria-label={t("botPanel")} className={styles.botPanel}>
			<div className={styles.botPanelHeader}>
				<span className={styles.botPanelTitle}>{bot.name}</span>
				<button aria-label={t("closePanel")} className={styles.iconBtn} onClick={onClose} type="button">
					<CloseIcon />
				</button>
			</div>
			{body}
		</aside>
	);
}
