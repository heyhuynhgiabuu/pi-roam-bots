import { Drawer, IconButton } from "@earendil-works/elanor-react";
import { MyMarks, reportError, type SessionId, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	ArrowBackIcon,
	AutoAwesomeIcon,
	CheckIcon,
	ChoiceRow,
	DescriptionIcon,
	DockToRightIcon,
	homePath,
	HostedView,
	MenuIcon,
	navigate,
	type OnPiece,
	PiMark,
	Settings,
	type Target,
	useAction,
	useHeld,
	useHost,
	useLinks,
	useMessages,
	useNames,
	useNarrowViewport,
	useSheet,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import {
	MeModalRoute,
	meRoute,
	TitleBarItem,
	usePhoneNavigation,
	useSharedPhoneBar,
} from "@earendil-works/pi-roam/v1/web/chrome";
import { useModalRouteHref } from "@earendil-works/pi-roam/v1/web/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BotTemplate } from "../bot-templates.ts";
import { BotCreator, BotPinned, BotsApp } from "../contract.ts";
import { messages } from "../messages.ts";
import { AutomationsView } from "./automations-view.tsx";
import { BotFormSheet } from "./bot-form.tsx";
import { BotSessionView } from "./bot-view.tsx";
import type { BotArtifactItem, BotItem } from "./bots-data.ts";
import { BotsDataProvider, useBotsData } from "./bots-data-provider.tsx";
import styles from "./bots.module.css";
import { BotsConsumerProvider } from "./consumer-context.tsx";
import { useChatTextSize, useDeveloperMode } from "./consumer-prefs.ts";
import { BotsHome } from "./home.tsx";
import { filterInboxForMode } from "./inbox-hook.ts";
import { ReportsView } from "./reports-view.tsx";
import {
	botsRoute,
	type BotsRouteValue,
	HOME,
	REPORTS,
	resolveBotsScreen,
	SETTINGS,
	shouldNavigateHomeForRoute,
	WORK,
} from "./route.ts";
import { SearchSheet } from "./search-sheet.tsx";
import { BotsSidebar } from "./sidebar.tsx";
import { WorkView } from "./work-view.tsx";

type ModalState =
	| { readonly kind: "none" }
	| { readonly kind: "create"; readonly template?: BotTemplate }
	| { readonly kind: "promote"; readonly session: WorkspaceId; readonly name: string }
	| { readonly kind: "search" };

const EMPTY_TARGET_NAMES = {} as const;

function HostedThingView({
	target,
	piece,
	onPiece,
	botsBySession,
	artifacts,
	onOpenSession,
	onBackToReports,
}: {
	readonly target: Extract<Target, { readonly kind: "thing" }>;
	readonly piece: readonly string[];
	readonly onPiece: OnPiece;
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly artifacts: readonly BotArtifactItem[];
	readonly onOpenSession: (session: SessionId) => void;
	readonly onBackToReports: () => void;
}) {
	const { t } = useMessages(messages);
	const names = useNames();
	const parentBot = botsBySession.get(target.workspace as SessionId);
	const knownArtifact = artifacts.find((item) => item.thing === target.thing);
	const targetNamesQuery = useMemo(
		() => (knownArtifact === undefined ? { things: [target.thing], at: target.workspace } : EMPTY_TARGET_NAMES),
		[knownArtifact, target.thing, target.workspace],
	);
	const targetNames = useTargetNames(targetNamesQuery);
	const resolvedThing = targetNames.things.get(target.thing);
	const title =
		knownArtifact?.name ||
		(resolvedThing !== undefined ? names.thing(resolvedThing.kind, resolvedThing.name) : "") ||
		t("boardOrDocFallback");

	return (
		<div className={styles.thingViewRoot}>
			<header className={styles.thingHeader} data-bots-thing-header="">
				<button
					className={styles.thingBackBtn}
					data-bots-thing-back=""
					onClick={() => (parentBot !== undefined ? onOpenSession(parentBot.session) : onBackToReports())}
					type="button"
				>
					<ArrowBackIcon />
					<span>{parentBot !== undefined ? parentBot.name : t("back")}</span>
				</button>
				<span className={styles.thingHeaderTitle}>{title}</span>
			</header>
			<div className={styles.thingViewBody}>
				<HostedView onPiece={onPiece} piece={piece} target={target} />
			</div>
		</div>
	);
}

function BotsSharedNavigation({
	drawerOpen,
	onToggleDrawer,
}: {
	readonly drawerOpen: boolean;
	readonly onToggleDrawer: () => void;
}) {
	const { t } = useMessages(messages);
	const modalHref = useModalRouteHref();
	const profileHref = modalHref(MeModalRoute, meRoute.format({ kind: "section", name: "bots-profile" }));

	const rail = useMemo(
		() => (
			<IconButton
				aria-expanded={drawerOpen}
				aria-label={t("openSidebar")}
				density="default"
				hierarchy="tertiary"
				onClick={onToggleDrawer}
			>
				<DockToRightIcon />
			</IconButton>
		),
		[drawerOpen, onToggleDrawer, t],
	);

	const row = useMemo(
		() => (
			<ChoiceRow
				Icon={AutoAwesomeIcon}
				data={{ "data-bots-phone-profile": "" }}
				href={profileHref}
				name={t("phoneMenuBotsProfile")}
			/>
		),
		[profileHref, t],
	);

	usePhoneNavigation({ rail, row, notice: undefined });
	return null;
}

export function BotsAppView(props: AppProps<BotsRouteValue>) {
	return (
		<BotsDataProvider>
			<BotsAppShell {...props} />
		</BotsDataProvider>
	);
}

function BotsAppShell({ root, path, focus, route }: AppProps<BotsRouteValue>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const host = useHost();
	const narrow = useNarrowViewport();
	const shared = useSharedPhoneBar();
	const sheet = useSheet();
	const data = useBotsData();
	const { developerMode } = useDeveloperMode(data.hasPiRoot);
	const { chatTextSize } = useChatTextSize();

	const [collapsed, setCollapsed] = useState(false);
	const [unreadOnly, setUnreadOnly] = useState(false);
	const [desktopPanelOpen, setDesktopPanelOpen] = useState(false);
	const [modal, setModal] = useState<ModalState>({ kind: "none" });
	const mainRef = useRef<HTMLElement>(null);

	const drawerOpen = narrow && sheet.isOpen("rail");
	const panelOpen = narrow ? sheet.isOpen("panel") : desktopPanelOpen;
	const toggleDrawer = useCallback(() => {
		if (sheet.isOpen("rail")) sheet.close();
		else sheet.open("rail");
	}, [sheet]);

	// Close narrow sheets if viewport widens past phone width so no invisible sheet eats Back.
	useEffect(() => {
		if (!narrow && (sheet.isOpen("rail") || sheet.isOpen("panel"))) sheet.close();
	}, [narrow, sheet]);

	// Blur focused composer inside main area when opening mobile drawer to avoid floating iOS Safari caret.
	useEffect(() => {
		const focused = document.activeElement;
		if (drawerOpen && focused instanceof HTMLElement && mainRef.current?.contains(focused)) {
			focused.blur();
		}
	}, [drawerOpen]);

	const creatorHold = useHeld(BotCreator, {}, []);
	const action = useAction();

	const { activeSession, activeSessionName, screen } = resolveBotsScreen({
		root,
		path,
		focus,
		routeValue: route.value,
	});
	const activeBot = activeSession !== undefined ? data.botsBySession.get(activeSession) : undefined;

	const openSession = (session: SessionId, withPanel = false) => {
		if (session === activeSession && (sheet.isOpen("rail") || sheet.isOpen("panel"))) {
			sheet.close();
		}
		links.open({ kind: "workspace", workspace: session });
		if (narrow) {
			if (withPanel) sheet.open("panel");
		} else {
			setDesktopPanelOpen(withPanel);
		}
	};

	const openRoute = (next: BotsRouteValue) => {
		if (sheet.isOpen("rail") || sheet.isOpen("panel")) sheet.close();
		setDesktopPanelOpen(false);
		if (shouldNavigateHomeForRoute(focus, path)) {
			navigate(homePath(botsRoute.format(next), BotsApp));
			return;
		}
		route.go(next);
	};

	const togglePanel = () => {
		if (narrow) {
			if (sheet.isOpen("panel")) sheet.close();
			else sheet.open("panel");
		} else {
			setDesktopPanelOpen((curr) => !curr);
		}
	};

	const handleTogglePin = async (bot: BotItem) => {
		const nextPinned = !bot.pinned;
		// Tri-state mark (1 = pinned, -1 = unpinned override for legacy-pinned bots, 0 = unset) keeps pins strictly per-person.
		const markValue = nextPinned ? 1 : bot.legacyPinned ? -1 : 0;
		const res = await action.run((ctx) =>
			host.root(async (rootCtx) => {
				const marks = await rootCtx.get(MyMarks, {});
				await marks.set(
					{ workspace: bot.session, row: bot.profileId, mark: BotPinned.name, value: markValue },
					rootCtx,
				);
			}, ctx),
		);
		if (res.kind === "failed") throw new Error(res.error);
	};

	const handleDuplicate = async (bot: BotItem) => {
		if (creatorHold.kind !== "ready") return;
		const parentWritable = data.writableSpaces.some((s) => s.workspace === bot.parentWorkspace);
		const fallbackTarget = parentWritable ? undefined : data.defaultTargetWorkspace;
		const res = await action.run((ctx) =>
			creatorHold.held.plain.duplicateBot(
				{
					session: bot.session,
					...(fallbackTarget === undefined ? {} : { targetWorkspace: fallbackTarget }),
				},
				ctx,
			),
		);
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done") openSession(res.value.session);
	};

	const handleArchive = async (bot: BotItem) => {
		const res = await action.run((ctx) =>
			host.root(async (rootCtx) => {
				const parentWs = await rootCtx.get(Workspace, { workspace: bot.parentWorkspace });
				const move = withTicks(parentWs, "move");
				if (move === undefined) throw new Error(t("archiveNotAllowed"));
				await move.archiveWorkspace({ workspace: bot.session, archived: true }, rootCtx);
			}, ctx),
		);
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done" && activeSession === bot.session) openRoute(HOME);
	};

	const handleDelete = async (bot: BotItem) => {
		const res = await action.run((ctx) =>
			host.root(async (rootCtx) => {
				const parentWs = await rootCtx.get(Workspace, { workspace: bot.parentWorkspace });
				const move = withTicks(parentWs, "move");
				if (move === undefined) throw new Error(t("deleteNotAllowed"));
				await move.removeWorkspace({ workspace: bot.session }, rootCtx);
			}, ctx),
		);
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done" && activeSession === bot.session) openRoute(HOME);
	};

	const settingsTargetWorkspace = data.hasPiRoot ? data.piWorkspace : data.firstAccessibleWorkspace;
	const visibleAutomations = developerMode
		? data.automations
		: data.automations.filter((row) => data.botsBySession.has(row.parent as SessionId));
	const visibleInbox = useMemo(
		() => filterInboxForMode(data.inbox, { developerMode, botsBySession: data.botsBySession }),
		[data.inbox, developerMode, data.botsBySession],
	);

	let main: React.ReactNode;
	switch (screen.kind) {
		case "settings":
			main = (
				<div className={styles.settingsWrap}>
					<Settings target={screen.target} />
				</div>
			);
			break;
		case "global-settings":
			main = (
				<div className={styles.settingsWrap}>
					{settingsTargetWorkspace !== undefined ? (
						<Settings target={{ kind: "workspace", workspace: settingsTargetWorkspace }} />
					) : (
						<output>{t("loading")}</output>
					)}
				</div>
			);
			break;
		case "thing":
			main = (
				<HostedThingView
					artifacts={data.artifacts}
					botsBySession={data.botsBySession}
					key={`${screen.target.workspace}:${screen.target.thing}`}
					onBackToReports={() => openRoute(REPORTS)}
					onOpenSession={openSession}
					onPiece={(piece, how) =>
						how === "replace" ? route.replace(route.value, piece) : route.go(route.value, piece)
					}
					piece={route.inner}
					target={screen.target}
				/>
			);
			break;
		case "session":
			main = (
				<BotSessionView
					automations={data.automations.filter((row) => row.parent === screen.session)}
					automationsAvailable={data.automationsAvailable}
					bot={activeBot}
					developerMode={developerMode}
					key={screen.session}
					narrow={narrow}
					onArchive={handleArchive}
					onDelete={handleDelete}
					onDuplicate={handleDuplicate}
					onOpenSettings={() => route.go(SETTINGS)}
					onPromote={() => setModal({ kind: "promote", session: screen.session, name: activeSessionName })}
					onTogglePanel={togglePanel}
					onTogglePin={handleTogglePin}
					panelOpen={panelOpen}
					session={screen.session}
					sessionName={activeSessionName}
				/>
			);
			break;
		case "reports":
			main = (
				<ReportsView
					artifacts={data.artifacts}
					automations={visibleAutomations}
					bots={data.bots}
					botsBySession={data.botsBySession}
					inbox={visibleInbox}
					onOpenSession={openSession}
					onOpenWorkRequest={(request) => openRoute({ kind: "work", request })}
				/>
			);
			break;
		case "work":
			main = (
				<WorkView
					botsBySession={data.botsBySession}
					inbox={visibleInbox}
					onSelectRequest={(request) => route.go(request ? { kind: "work", request } : WORK)}
					selectedRequest={screen.request}
				/>
			);
			break;
		case "automations":
			main = (
				<AutomationsView
					automations={visibleAutomations}
					automationsAvailable={data.automationsAvailable}
					bots={data.bots}
					botsBySession={data.botsBySession}
				/>
			);
			break;
		case "home":
			main = (
				<BotsHome
					bots={data.bots}
					botsBySession={data.botsBySession}
					canCreateBot={data.writableSpaces.length > 0}
					defaultWorkspace={data.defaultTargetWorkspace}
					developerMode={developerMode}
					inbox={visibleInbox}
					narrow={narrow}
					onNewBot={() => setModal({ kind: "create" })}
					onOpenBot={openSession}
					onOpenSearch={() => setModal({ kind: "search" })}
					onOpenWork={() => openRoute(WORK)}
					onOpenWorkRequest={(request) => openRoute({ kind: "work", request })}
					onPickTemplate={(template) => setModal({ kind: "create", template })}
					onResetUnreadOnly={() => setUnreadOnly(false)}
					onStartedChat={openSession}
					onToggleUnreadOnly={() => setUnreadOnly((curr) => !curr)}
					piWorkspace={data.piWorkspace}
					unreadOnly={unreadOnly}
				/>
			);
			break;
	}

	const sidebar = (
		<BotsSidebar
			activeRoute={route.value.kind}
			activeSession={activeSession}
			collapsed={!narrow && collapsed}
			data={data}
			developerMode={developerMode}
			inbox={visibleInbox}
			onArchive={(bot) => handleArchive(bot).catch((error) => reportError("work.bots.archive", error))}
			onDelete={(bot) => handleDelete(bot).catch((error) => reportError("work.bots.delete", error))}
			onDuplicate={(bot) => handleDuplicate(bot).catch((error) => reportError("work.bots.duplicate", error))}
			onNavigateRoute={openRoute}
			onNewBot={() => {
				if (sheet.isOpen("rail")) sheet.close();
				setModal({ kind: "create" });
			}}
			onOpenSearch={() => {
				if (sheet.isOpen("rail")) sheet.close();
				setModal({ kind: "search" });
			}}
			onOpenSession={openSession}
			onPromoteSession={(session, name) => {
				if (sheet.isOpen("rail")) sheet.close();
				setModal({ kind: "promote", session, name });
			}}
			onResetUnreadOnly={() => setUnreadOnly(false)}
			onToggleCollapse={() => (narrow ? sheet.close() : setCollapsed((c) => !c))}
			onTogglePin={(bot) => handleTogglePin(bot).catch((error) => reportError("work.bots.pin", error))}
			onToggleUnreadOnly={() => setUnreadOnly((curr) => !curr)}
			unreadOnly={unreadOnly}
		/>
	);

	const showMobileTabs =
		narrow &&
		(screen.kind === "home" ||
			screen.kind === "reports" ||
			screen.kind === "work" ||
			screen.kind === "automations");
	const unreadReports = data.bots.filter((b) => b.status.kind === "unread").length;
	const workCount = visibleInbox.totalCount;

	return (
		<BotsConsumerProvider value={!developerMode}>
			<div className={styles.appShell} data-chat-text-size={chatTextSize}>
			{shared && narrow ? (
				<BotsSharedNavigation drawerOpen={drawerOpen} onToggleDrawer={toggleDrawer} />
			) : narrow ? (
				<TitleBarItem id="work.bots.menu">
					<button
						aria-label={t("openSidebar")}
						className={styles.iconBtn}
						onClick={toggleDrawer}
						type="button"
					>
						<MenuIcon />
					</button>
				</TitleBarItem>
			) : null}

			{!narrow && sidebar}

			{narrow && (
				<Drawer.Root
					onOpenChange={(open) => {
						if (!open && sheet.isOpen("rail")) sheet.close();
					}}
					open={drawerOpen}
					swipeDirection="left"
				>
					<Drawer.Portal keepMounted>
						<Drawer.Backdrop
							className={shared ? `${styles.drawerBackdrop} ${styles.belowBar}` : styles.drawerBackdrop}
						/>
						<Drawer.Viewport
							className={shared ? `${styles.drawerViewport} ${styles.belowBar}` : styles.drawerViewport}
						>
							<Drawer.Popup
								className={styles.drawerPanel}
								data-bots-drawer={drawerOpen ? "" : undefined}
							>
								<Drawer.Title className={styles.srOnly}>{t("bots")}</Drawer.Title>
								{sidebar}
							</Drawer.Popup>
						</Drawer.Viewport>
					</Drawer.Portal>
				</Drawer.Root>
			)}

			<main className={styles.mainArea} ref={mainRef}>
				{main}
				{showMobileTabs && (
					<nav aria-label={t("app")} className={styles.mobileTabBar} data-bots-mobile-tabs="">
						<button
							aria-current={screen.kind === "home" ? "page" : undefined}
							className={screen.kind === "home" ? styles.mobileTabBtnActive : styles.mobileTabBtn}
							onClick={() => openRoute(HOME)}
							type="button"
						>
							<PiMark size={18} />
							<span>{t("bots")}</span>
						</button>
						<button
							aria-current={screen.kind === "reports" ? "page" : undefined}
							className={screen.kind === "reports" ? styles.mobileTabBtnActive : styles.mobileTabBtn}
							onClick={() => openRoute(REPORTS)}
							type="button"
						>
							<DescriptionIcon />
							<span>{t("reports")}</span>
							{unreadReports > 0 && <span className={styles.badgeDot} />}
						</button>
						{(developerMode || workCount > 0) && (
							<button
								aria-current={screen.kind === "work" ? "page" : undefined}
								className={screen.kind === "work" ? styles.mobileTabBtnActive : styles.mobileTabBtn}
								onClick={() => openRoute(WORK)}
								type="button"
							>
								<CheckIcon />
								<span>{t("work")}</span>
								{workCount > 0 && <span className={styles.navBadgeBlue}>{workCount}</span>}
							</button>
						)}
					</nav>
				)}
			</main>

			{modal.kind === "create" && (
				<BotFormSheet
					defaultWorkspace={data.defaultTargetWorkspace}
					developerMode={developerMode}
					key={modal.template?.id ?? "blank"}
					mode="create"
					onClose={() => setModal({ kind: "none" })}
					onCreated={(session) => openSession(session)}
					writableSpaces={data.writableSpaces}
					{...(modal.template === undefined ? {} : { initialTemplate: modal.template })}
				/>
			)}
			{modal.kind === "promote" && (
				<BotFormSheet
					defaultWorkspace={data.defaultTargetWorkspace}
					developerMode={developerMode}
					key={modal.session}
					mode="promote"
					onClose={() => setModal({ kind: "none" })}
					onPromoted={(session) => openSession(session)}
					session={modal.session}
					sessionName={modal.name}
					writableSpaces={data.writableSpaces}
				/>
			)}
			{modal.kind === "search" && (
				<SearchSheet
					data={data}
					developerMode={developerMode}
					onClose={() => setModal({ kind: "none" })}
					onSelectSession={(session) => openSession(session)}
				/>
			)}
			</div>
		</BotsConsumerProvider>
	);
}
