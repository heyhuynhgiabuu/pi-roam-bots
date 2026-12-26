import { Drawer } from "@earendil-works/elanor-react";
import { type SessionId, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	CheckIcon,
	DescriptionIcon,
	homePath,
	HostedView,
	MenuIcon,
	navigate,
	PiMark,
	Settings,
	useAction,
	useHeld,
	useHost,
	useLinks,
	useMessages,
	useNarrowViewport,
	useSheet,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useEffect, useRef, useState } from "react";
import type { BotTemplate } from "../bot-templates.ts";
import { BotCreator, BotProfileKind, BotsApp } from "../contract.ts";
import { messages } from "../messages.ts";
import { AutomationsView } from "./automations-view.tsx";
import { BotFormSheet } from "./bot-form.tsx";
import { BotSessionView } from "./bot-view.tsx";
import { type BotItem, useBotsData } from "./bots-data.ts";
import styles from "./bots.module.css";
import { BotsHome } from "./home.tsx";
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
import { BotsSidebar } from "./sidebar.tsx";
import { WorkView } from "./work-view.tsx";

type ModalState =
	| { readonly kind: "none" }
	| { readonly kind: "create"; readonly template?: BotTemplate }
	| { readonly kind: "promote"; readonly session: WorkspaceId; readonly name: string };

const NO_READ = [] as const;

type RightPane = "none" | "panel" | "transcript";

export function BotsAppView({ root, path, focus, route }: AppProps<BotsRouteValue>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const host = useHost();
	const narrow = useNarrowViewport();
	const sheet = useSheet();
	const data = useBotsData();

	const [collapsed, setCollapsed] = useState(false);
	const [desktopRightPane, setDesktopRightPane] = useState<RightPane>("none");
	const [voiceSession, setVoiceSession] = useState<SessionId | undefined>(undefined);
	const [modal, setModal] = useState<ModalState>({ kind: "none" });
	const mainRef = useRef<HTMLElement>(null);

	const drawerOpen = narrow && sheet.isOpen("rail");
	const panelOpen = narrow ? sheet.isOpen("panel") : desktopRightPane === "panel";
	const transcriptOpen = narrow ? sheet.isOpen("transcript") : desktopRightPane === "transcript";

	// Close narrow sheets if viewport widens past phone width so no invisible sheet eats Back.
	useEffect(() => {
		if (!narrow && (sheet.isOpen("rail") || sheet.isOpen("panel") || sheet.isOpen("transcript"))) sheet.close();
	}, [narrow, sheet]);

	// Blur focused composer inside main area when opening mobile drawer to avoid floating iOS Safari caret.
	useEffect(() => {
		const focused = document.activeElement;
		if (drawerOpen && focused instanceof HTMLElement && mainRef.current?.contains(focused)) {
			focused.blur();
		}
	}, [drawerOpen]);

	const piWsHold = useWorkspace(data.piWorkspace, NO_READ);
	const creatorHold = useHeld(BotCreator, {}, []);
	const action = useAction();

	const { activeSession, activeSessionName, screen } = resolveBotsScreen({
		root,
		path,
		focus,
		routeValue: route.value,
	});
	const activeBot = activeSession !== undefined ? data.botsBySession.get(activeSession) : undefined;
	const voiceOpen = activeSession !== undefined && voiceSession === activeSession;

	const openSession = (session: SessionId, withPanel = false) => {
		if (session === activeSession && (sheet.isOpen("rail") || sheet.isOpen("panel") || sheet.isOpen("transcript"))) {
			sheet.close();
		}
		if (session !== activeSession) setVoiceSession(undefined);
		links.open({ kind: "workspace", workspace: session });
		if (narrow) {
			if (withPanel) sheet.open("panel");
		} else {
			setDesktopRightPane(withPanel ? "panel" : "none");
		}
	};

	const openRoute = (next: BotsRouteValue) => {
		if (sheet.isOpen("rail") || sheet.isOpen("panel") || sheet.isOpen("transcript")) sheet.close();
		setDesktopRightPane("none");
		setVoiceSession(undefined);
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
			setDesktopRightPane((curr) => (curr === "panel" ? "none" : "panel"));
		}
	};

	const openTranscript = () => {
		if (narrow) {
			sheet.open("transcript");
		} else {
			setDesktopRightPane("transcript");
		}
	};

	const closeTranscript = () => {
		if (narrow) {
			if (sheet.isOpen("transcript")) sheet.close();
		} else {
			setDesktopRightPane((curr) => (curr === "transcript" ? "none" : curr));
		}
	};

	const toggleVoice = () => {
		if (activeSession === undefined) return;
		setVoiceSession((curr) => (curr === activeSession ? undefined : activeSession));
	};

	const handleTogglePin = async (bot: BotItem) => {
		await action.run((ctx) =>
			host.root(async (rootCtx) => {
				const obj = await rootCtx.get(BotProfileKind.contract, { workspace: bot.session, thing: bot.profileId });
				const edit = withTicks(obj, "edit");
				if (edit !== undefined) await edit.update({ pinned: !bot.pinned }, rootCtx);
			}, ctx),
		);
	};

	const handleDuplicate = async (bot: BotItem) => {
		if (creatorHold.kind !== "ready") return;
		const res = await action.run((ctx) => creatorHold.held.plain.duplicateBot({ session: bot.session }, ctx));
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done") openSession(res.value.session);
	};

	const handleArchive = async (bot: BotItem) => {
		if (piWsHold.kind !== "ready" || piWsHold.held.can.move === undefined) return;
		const move = piWsHold.held.can.move;
		const res = await action.run((ctx) => move.archiveWorkspace({ workspace: bot.session, archived: true }, ctx));
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done" && activeSession === bot.session) openRoute(HOME);
	};

	const handleDelete = async (bot: BotItem) => {
		if (piWsHold.kind !== "ready" || piWsHold.held.can.move === undefined) return;
		const move = piWsHold.held.can.move;
		const res = await action.run((ctx) => move.removeWorkspace({ workspace: bot.session }, ctx));
		if (res.kind === "failed") throw new Error(res.error);
		if (res.kind === "done" && activeSession === bot.session) openRoute(HOME);
	};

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
					{data.piWorkspace !== undefined ? (
						<Settings target={{ kind: "workspace", workspace: data.piWorkspace }} />
					) : (
						<output>{t("loading")}</output>
					)}
				</div>
			);
			break;
		case "thing":
			main = (
				<HostedView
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
					bot={activeBot}
					key={screen.session}
					narrow={narrow}
					onArchive={handleArchive}
					onCloseTranscript={closeTranscript}
					onDelete={handleDelete}
					onDuplicate={handleDuplicate}
					onOpenSettings={() => route.go(SETTINGS)}
					onOpenTranscript={openTranscript}
					onPromote={() => setModal({ kind: "promote", session: screen.session, name: activeSessionName })}
					onTogglePanel={togglePanel}
					onToggleVoice={toggleVoice}
					panelOpen={panelOpen}
					session={screen.session}
					sessionName={activeSessionName}
					transcriptOpen={transcriptOpen}
					voiceOpen={voiceOpen}
				/>
			);
			break;
		case "reports":
			main = (
				<ReportsView
					automations={data.automations}
					bots={data.bots}
					botsBySession={data.botsBySession}
					onOpenSession={openSession}
				/>
			);
			break;
		case "work":
			main = (
				<WorkView
					botsBySession={data.botsBySession}
					inbox={data.inbox}
					onSelectRequest={(request) => route.go(request ? { kind: "work", request } : WORK)}
					selectedRequest={screen.request}
				/>
			);
			break;
		case "automations":
			main = <AutomationsView automations={data.automations} botsBySession={data.botsBySession} />;
			break;
		case "home":
			main = (
				<BotsHome
					bots={data.bots}
					narrow={narrow}
					onNewBot={() => setModal({ kind: "create" })}
					onOpenBot={openSession}
					onPickTemplate={(template) => setModal({ kind: "create", template })}
					onStartedChat={openSession}
					piWorkspace={data.piWorkspace}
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
			onArchive={(bot) => handleArchive(bot).catch(() => {})}
			onDelete={(bot) => handleDelete(bot).catch(() => {})}
			onDuplicate={(bot) => handleDuplicate(bot).catch(() => {})}
			onNavigateRoute={openRoute}
			onNewBot={() => {
				if (sheet.isOpen("rail")) sheet.close();
				setModal({ kind: "create" });
			}}
			onOpenSession={openSession}
			onPromoteSession={(session, name) => {
				if (sheet.isOpen("rail")) sheet.close();
				setModal({ kind: "promote", session, name });
			}}
			onToggleCollapse={() => (narrow ? sheet.close() : setCollapsed((c) => !c))}
			onTogglePin={handleTogglePin}
		/>
	);

	const showMobileTabs =
		narrow &&
		(screen.kind === "home" ||
			screen.kind === "reports" ||
			screen.kind === "work" ||
			screen.kind === "automations");
	const unreadReports = data.bots.filter((b) => b.status.kind === "unread").length;
	const workCount = data.inbox.totalCount;

	return (
		<div className={styles.appShell}>
			{narrow && (
				<TitleBarItem id="work.bots.menu">
					<button
						aria-label={t("openSidebar")}
						className={styles.iconBtn}
						onClick={() => (drawerOpen ? sheet.close() : sheet.open("rail"))}
						type="button"
					>
						<MenuIcon />
					</button>
				</TitleBarItem>
			)}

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
						<Drawer.Backdrop className={styles.drawerBackdrop} />
						<Drawer.Viewport className={styles.drawerViewport}>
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
					</nav>
				)}
			</main>

			{modal.kind === "create" && (
				<BotFormSheet
					key={modal.template?.id ?? "blank"}
					mode="create"
					onClose={() => setModal({ kind: "none" })}
					onCreated={(session) => openSession(session)}
					piWorkspace={data.piWorkspace}
					{...(modal.template === undefined ? {} : { initialTemplate: modal.template })}
				/>
			)}
			{modal.kind === "promote" && (
				<BotFormSheet
					key={modal.session}
					mode="promote"
					onClose={() => setModal({ kind: "none" })}
					onPromoted={(session) => openSession(session)}
					piWorkspace={data.piWorkspace}
					session={modal.session}
					sessionName={modal.name}
				/>
			)}
		</div>
	);
}
