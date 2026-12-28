import { Button, Text } from "@earendil-works/elanor-react";
import { idOf, type SelectionRow, type SessionId, type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	DockToRightIcon,
	ErrorLine,
	useAction,
	useHeld,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useMemo, useState, useSyncExternalStore } from "react";
import { defaultStartersForBot } from "../bot-templates.ts";
import { messages } from "../messages.ts";
import { extractLiveAssistantSnapshot, type VoicePhase, voicePhaseToMascotProps } from "../voice-helpers.ts";
import { BotMascot, useMediaFlag } from "./bot-mascot.tsx";
import { BotPanel } from "./bot-panel.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { type ComposerVoicePhase, voiceEngineRegistry } from "./voice-engine.ts";
import { VoicePickerModal } from "./voice-picker-modal.tsx";
import { useAudioInputs, useVoicePreferences, useVoiceStatus } from "./voice-prefs.ts";

const AGENT_MAIN_READ = ["main"] as const;
const CONV_VIEW_READ = ["view"] as const;

function toMascotVoicePhase(phase: ComposerVoicePhase): VoicePhase {
	switch (phase) {
		case "listening":
		case "hearing":
		case "transcribing":
			return "listening";
		case "thinking":
		case "working":
			return "thinking";
		case "speaking":
			return "speaking";
		default:
			return "idle";
	}
}

function isEmptyConversationView(view: unknown): boolean {
	if (view === null || typeof view !== "object") return false;
	const entries = (view as { readonly entries?: unknown }).entries;
	if (!Array.isArray(entries) || entries.length > 0) return false;
	const snap = extractLiveAssistantSnapshot(view);
	return !snap.busy && snap.live === undefined && snap.committed.length === 0 && snap.committedUsers.length === 0;
}

function BotWelcomeOverlay({
	session,
	bot,
	voiceActive,
}: {
	readonly session: SessionId;
	readonly bot: BotItem;
	readonly voiceActive: boolean;
}) {
	const { t } = useMessages(messages);
	const agents = useThings(session, { kind: AgentKind });
	const agentRow = agents.kind === "ready" ? agents.rows.findLast((r) => r.from === null) : undefined;
	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_MAIN_READ);
	const mainKey = agentHold.kind === "ready" ? agentHold.held.data.main : null;
	const convParams = useMemo(
		() => (mainKey === null ? undefined : { session, conversation: mainKey }),
		[session, mainKey],
	);
	const convHold = useHeld(AgentConversation, convParams, CONV_VIEW_READ);
	const action = useAction();
	const [dismissed, setDismissed] = useState(false);

	const send = convHold.kind === "ready" ? convHold.held.can.send : undefined;
	const show =
		!dismissed &&
		!voiceActive &&
		bot.status.kind === "idle" &&
		bot.status.answeredAt === 0 &&
		convHold.kind === "ready" &&
		send !== undefined &&
		isEmptyConversationView(convHold.held.data.view);

	if (!show) return null;

	const starters = defaultStartersForBot(bot.name, bot.role);

	const sendStarter = async (prompt: string) => {
		if (send === undefined) return;
		setDismissed(true);
		const res = await action.run((ctx) =>
			send.submit({ parts: [prompt], whenBusy: "followUp", requestId: uuidv7() }, ctx),
		);
		if (res.kind === "failed") setDismissed(false);
	};

	return (
		<div className={styles.welcomeOverlay} data-bots-welcome="">
			<div className={styles.welcomeCard}>
				<BotMascot activeHeader avatar={bot.avatar} label={bot.name} size={64} status={bot.status.kind} />
				<div className={styles.welcomeTitle}>{bot.name}</div>
				<Text className={styles.welcomeSub}>{bot.role || t("welcomeGreeting")}</Text>
				<div aria-label={t("welcomeStarterLabel")} className={styles.welcomeChips}>
					{starters.map((starter) => (
						<button
							className={styles.welcomeChip}
							disabled={action.pending}
							key={starter}
							onClick={() => void sendStarter(starter)}
							type="button"
						>
							{starter}
						</button>
					))}
				</div>
				{action.error !== undefined && <ErrorLine text={action.error} />}
			</div>
		</div>
	);
}

export function BotSessionView({
	session,
	bot,
	sessionName,
	automations,
	narrow,
	developerMode,
	panelOpen,
	onTogglePanel,
	onOpenSettings,
	onPromote,
	onTogglePin,
	onDuplicate,
	onArchive,
	onDelete,
}: {
	readonly session: SessionId;
	readonly bot: BotItem | undefined;
	readonly sessionName: string;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly narrow: boolean;
	readonly developerMode: boolean;
	readonly panelOpen: boolean;
	readonly onTogglePanel: () => void;
	readonly onOpenSettings: () => void;
	readonly onPromote: () => void;
	readonly onTogglePin: (bot: BotItem) => Promise<void>;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
}) {
	const { t } = useMessages(messages);
	const { prefs, updatePrefs } = useVoicePreferences(session);
	const voiceStatus = useVoiceStatus();
	const { devices: audioInputs } = useAudioInputs();
	const [pickerOpen, setPickerOpen] = useState(false);

	const activeVoicePhase = useSyncExternalStore(
		voiceEngineRegistry.subscribe,
		() => voiceEngineRegistry.findRunningForSession(session)?.phase,
	);
	const reducedMotion = useMediaFlag("(prefers-reduced-motion: reduce)");
	const coarsePointer = useMediaFlag("(pointer: coarse)");
	const mascotVoiceMotion =
		bot !== undefined && activeVoicePhase !== undefined
			? voicePhaseToMascotProps(toMascotVoicePhase(activeVoicePhase), bot.avatar, {
					reducedMotion,
					coarsePointer,
				})
			: undefined;

	const botName = bot?.name ?? sessionName;

	return (
		<div className={styles.botViewRoot} data-bots-session-active="">
			{narrow ? (
				<>
					<TitleBarTitle
						icon={
							bot !== undefined ? (
								<BotMascot
									avatar={bot.avatar}
									label={bot.name}
									motionOverride={mascotVoiceMotion}
									size={20}
									status={bot.status.kind}
								/>
							) : undefined
						}
						title={botName}
					/>
					{bot !== undefined ? (
						<TitleBarItem id="work.bots.panel">
							<button
								aria-expanded={panelOpen}
								aria-label={t("botPanel")}
								className={panelOpen ? styles.iconBtnActive : styles.iconBtn}
								onClick={onTogglePanel}
								type="button"
							>
								<DockToRightIcon />
							</button>
						</TitleBarItem>
					) : (
						<TitleBarItem id="work.bots.promote">
							<Button density="compact" hierarchy="tertiary" onClick={onPromote}>
								{t("promoteToBot")}
							</Button>
						</TitleBarItem>
					)}
				</>
			) : (
				<header className={styles.botHeader} data-bots-session-header="">
					<button
						className={styles.botHeaderIdentity}
						onClick={bot !== undefined ? onTogglePanel : onOpenSettings}
						type="button"
					>
						{bot !== undefined && (
							<BotMascot
								activeHeader
								avatar={bot.avatar}
								label={bot.name}
								motionOverride={mascotVoiceMotion}
								size={32}
								status={bot.status.kind}
							/>
						)}
						<span className={styles.botHeaderInfo}>
							<span className={styles.botHeaderName}>{botName}</span>
							<span className={styles.botHeaderRole}>
								{bot ? bot.role || bot.status.subtitle : t("otherChats")}
							</span>
						</span>
					</button>
					<div className={styles.botHeaderActions}>
						{bot !== undefined ? (
							<button
								aria-expanded={panelOpen}
								aria-pressed={panelOpen}
								className={panelOpen ? styles.panelToggleActive : styles.panelToggle}
								onClick={onTogglePanel}
								type="button"
							>
								<DockToRightIcon />
								<span>{t("botPanel")}</span>
							</button>
						) : (
							<Button density="compact" hierarchy="tertiary" onClick={onPromote}>
								{t("promoteToBot")}
							</Button>
						)}
					</div>
				</header>
			)}

			<div className={styles.botViewBody}>
				<div className={styles.sessionFrameWrap}>
					<div className={styles.sessionFrameInner}>
						<SessionFrame key={session} session={session} />
					</div>
					{bot !== undefined && (
						<BotWelcomeOverlay
							bot={bot}
							key={`welcome:${session}`}
							session={session}
							voiceActive={activeVoicePhase !== undefined}
						/>
					)}
				</div>

				{bot !== undefined && panelOpen && (
					<BotPanel
						audioInputs={audioInputs}
						automations={automations}
						bot={bot}
						developerMode={developerMode}
						key={bot.profileId}
						narrow={narrow}
						onArchive={onArchive}
						onClose={onTogglePanel}
						onDelete={onDelete}
						onDuplicate={onDuplicate}
						onOpenSettings={onOpenSettings}
						onOpenVoicePicker={() => setPickerOpen(true)}
						onTogglePin={onTogglePin}
						onUpdateVoicePrefs={updatePrefs}
						voicePrefs={prefs}
						voiceStatus={voiceStatus}
					/>
				)}
			</div>

			{pickerOpen && (
				<VoicePickerModal
					botName={botName}
					currentVoice={prefs.voiceId}
					lang={prefs.lang}
					onClose={() => setPickerOpen(false)}
					onSelect={(voiceId) => updatePrefs({ voiceId })}
					status={voiceStatus}
					volume={prefs.volume}
				/>
			)}
		</div>
	);
}
