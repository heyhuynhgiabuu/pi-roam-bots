import { Button, Text } from "@earendil-works/elanor-react";
import { idOf, type SelectionRow, type SessionId, type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	CloseIcon,
	DockToRightIcon,
	ErrorLine,
	InfoIcon,
	useAction,
	useHeld,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatBotStatusSubtitle, voicePhaseToMascotProps } from "../bot-status.ts";
import { defaultStartersForBot } from "../bot-templates.ts";
import { BotMemoryNotes, type MemoryNote } from "../contract.ts";
import { messages } from "../messages.ts";
import { BotMascot, useMediaFlag } from "./bot-mascot.tsx";
import { BotPanel } from "./bot-panel.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { mapVoicePhaseToMascotPhase, useExternalVoicePhase } from "./voice-bridge.ts";

const AGENT_MAIN_READ = ["main"] as const;
const CONV_VIEW_READ = ["view"] as const;
const MEMORY_TOAST_READ = ["notes", "canEdit"] as const;
const MEMORY_TOAST_MS = 5_000;

function isEmptyConversationView(view: unknown): boolean {
	if (view === null || typeof view !== "object") return false;
	const candidate = view as {
		readonly entries?: unknown;
		readonly docs?: Readonly<
			Record<
				string,
				{
					readonly run?: unknown;
					readonly generation?: { readonly message?: { readonly role?: unknown } };
				}
			>
		>;
	};
	if (!Array.isArray(candidate.entries) || candidate.entries.length > 0) return false;
	const liveDoc = candidate.docs?.["pi.live"];
	if (liveDoc?.run) return false;
	if (liveDoc?.generation?.message?.role === "assistant") return false;
	return true;
}

function BotMemoryToast({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(BotMemoryNotes, { session }, MEMORY_TOAST_READ);
	const action = useAction();
	const knownIdsRef = useRef<Set<string> | null>(null);
	const [toast, setToast] = useState<MemoryNote | undefined>(undefined);

	const notes = hold.kind === "ready" ? hold.held.data.notes : undefined;
	const canEdit = hold.kind === "ready" ? hold.held.data.canEdit : false;
	const memoryApi = hold.kind === "ready" ? hold.held.plain : undefined;

	useEffect(() => {
		if (notes === undefined) return;
		const currentIds = new Set(notes.map((note) => note.id));
		if (knownIdsRef.current === null) {
			knownIdsRef.current = currentIds;
			return;
		}
		const arrived = notes.filter((note) => !knownIdsRef.current!.has(note.id));
		knownIdsRef.current = currentIds;
		if (arrived.length > 0) {
			setToast(arrived.at(-1));
			return;
		}
		setToast((current) => (current !== undefined && currentIds.has(current.id) ? current : undefined));
	}, [notes]);

	useEffect(() => {
		if (toast === undefined) return;
		const timer = window.setTimeout(() => setToast(undefined), MEMORY_TOAST_MS);
		return () => window.clearTimeout(timer);
	}, [toast?.id]);

	if (toast === undefined) return null;

	const undo = async () => {
		if (memoryApi === undefined || !canEdit) return;
		const targetId = toast.id;
		const res = await action.run((ctx) => memoryApi.forget({ id: targetId }, ctx));
		if (res.kind === "done") {
			setToast((current) => (current?.id === targetId ? undefined : current));
		}
	};

	return (
		<div aria-live="polite" className={styles.memoryToast} data-bots-memory-toast="" role="status">
			<span className={styles.memoryToastText}>{t("memoryToast", toast.text)}</span>
			<div className={styles.memoryToastActions}>
				{canEdit && (
					<button
						className={styles.memoryToastUndo}
						data-bots-memory-toast-undo=""
						disabled={action.pending}
						onClick={() => void undo()}
						type="button"
					>
						{t("undo")}
					</button>
				)}
				<button
					aria-label={t("close")}
					className={styles.memoryToastClose}
					onClick={() => setToast(undefined)}
					type="button"
				>
					<CloseIcon />
				</button>
			</div>
		</div>
	);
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
	automationsAvailable,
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
	readonly automationsAvailable: boolean;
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
	const rawVoicePhase = useExternalVoicePhase(session);
	const mappedVoicePhase = mapVoicePhaseToMascotPhase(rawVoicePhase);
	const voiceActive = mappedVoicePhase !== "idle";
	const reducedMotion = useMediaFlag("(prefers-reduced-motion: reduce)");
	const coarsePointer = useMediaFlag("(pointer: coarse)");
	const mascotVoiceMotion =
		bot !== undefined && voiceActive
			? voicePhaseToMascotProps(mappedVoicePhase, bot.avatar, {
					reducedMotion,
					coarsePointer,
				})
			: undefined;

	const botName = bot?.name ?? sessionName;
	const botSubtitle = bot !== undefined ? bot.role || formatBotStatusSubtitle(bot.status, t) : t("otherChats");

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
								<InfoIcon />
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
							<span className={styles.botHeaderRole}>{botSubtitle}</span>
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
					{bot !== undefined && <BotMemoryToast key={`toast:${session}`} session={session} />}
					{bot !== undefined && (
						<BotWelcomeOverlay
							bot={bot}
							key={`welcome:${session}`}
							session={session}
							voiceActive={voiceActive}
						/>
					)}
				</div>

				{bot !== undefined && panelOpen && (
					<BotPanel
						automations={automations}
						automationsAvailable={automationsAvailable}
						bot={bot}
						developerMode={developerMode}
						key={bot.profileId}
						narrow={narrow}
						onArchive={onArchive}
						onClose={onTogglePanel}
						onDelete={onDelete}
						onDuplicate={onDuplicate}
						onOpenSettings={onOpenSettings}
						onTogglePin={onTogglePin}
					/>
				)}
			</div>
		</div>
	);
}
