import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	CalendarMonthIcon,
	CheckIcon,
	CodeIcon,
	DescriptionIcon,
	DockToRightIcon,
	homePath,
	InboxIcon,
	navigate,
	PiMark,
	SearchIcon,
	SettingsIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { formatBotStatusSubtitle } from "../bot-status.ts";
import { BotsApp } from "../contract.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import {
	type BotItem,
	type BotsData,
	filterUnreadBots,
	groupBotsBySpace,
	isBotNeedsAttention,
	type OtherChatItem,
} from "./bots-data.ts";
import styles from "./bots.module.css";
import type { BotsInbox } from "./inbox-hook.ts";
import { AUTOMATIONS, type BotsRouteValue, HOME, REPORTS, SETTINGS, WORK } from "./route.ts";

export type SidebarProps = {
	readonly data: BotsData;
	readonly inbox: BotsInbox;
	readonly developerMode: boolean;
	readonly activeSession: SessionId | undefined;
	readonly activeRoute: BotsRouteValue["kind"];
	readonly collapsed: boolean;
	readonly unreadOnly: boolean;
	readonly onToggleUnreadOnly: () => void;
	readonly onResetUnreadOnly: () => void;
	readonly onToggleCollapse: () => void;
	readonly onNavigateRoute: (next: BotsRouteValue) => void;
	readonly onOpenSession: (session: SessionId, openPanel?: boolean) => void;
	readonly onNewBot: () => void;
	readonly onOpenSearch: () => void;
	readonly onPromoteSession: (session: WorkspaceId, name: string) => void;
	readonly onTogglePin: (bot: BotItem) => Promise<void>;
	readonly onDuplicate: (bot: BotItem) => Promise<void>;
	readonly onArchive: (bot: BotItem) => Promise<void>;
	readonly onDelete: (bot: BotItem) => Promise<void>;
};

function BotSidebarRow({
	bot,
	active,
	menuOpen,
	onToggleMenu,
	onOpen,
	onOpenPanel,
	onTogglePin,
	onDuplicate,
	onArchive,
	onDelete,
}: {
	readonly bot: BotItem;
	readonly active: boolean;
	readonly menuOpen: boolean;
	readonly onToggleMenu: () => void;
	readonly onOpen: () => void;
	readonly onOpenPanel: () => void;
	readonly onTogglePin: () => void;
	readonly onDuplicate: () => void;
	readonly onArchive: () => void;
	readonly onDelete: () => void;
}) {
	const { t } = useMessages(messages);
	const [hovered, setHovered] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);

	const subtitle = formatBotStatusSubtitle(bot.status, t);

	return (
		<div
			className={styles.botRowWrap}
			data-bots-row-menu-wrap={menuOpen ? "open" : undefined}
			onContextMenu={(event) => {
				event.preventDefault();
				setConfirmDelete(false);
				onToggleMenu();
			}}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
		>
			<div className={active ? styles.botRowActive : styles.botRow}>
				<button
					aria-current={active ? "page" : undefined}
					className={styles.botRowTrigger}
					onClick={onOpen}
					type="button"
				>
					<span className={styles.botAvatarWrap}>
						<BotMascot
							avatar={bot.avatar}
							hovered={hovered}
							label={bot.name}
							size={28}
							status={bot.status.kind}
						/>
					</span>
					<span className={styles.botRowBody}>
						<span className={styles.botRowName}>{bot.name}</span>
						<span className={styles.botRowSub}>{subtitle}</span>
					</span>
				</button>

				{!hovered && !menuOpen && bot.status.badge === "question" && (
					<span aria-label={subtitle} className={styles.badgeQuestion}>
						?
					</span>
				)}
				{!hovered && !menuOpen && bot.status.badge === "working" && (
					<span aria-label={subtitle} className={styles.badgeWorking}>
						•••
					</span>
				)}
				{!hovered && !menuOpen && bot.status.badge === "unread" && (
					<span aria-label={subtitle} className={styles.badgeDot} />
				)}
				{!hovered && !menuOpen && bot.status.badge === "failed" && (
					<span aria-label={subtitle} className={styles.badgeFailed}>
						!
					</span>
				)}

				<button
					aria-expanded={menuOpen}
					aria-label={t("moreActions")}
					className={hovered || menuOpen ? styles.rowMenuBtnVisible : styles.rowMenuBtn}
					onClick={(event) => {
						event.stopPropagation();
						setConfirmDelete(false);
						onToggleMenu();
					}}
					title={t("moreActions")}
					type="button"
				>
					⋯
				</button>
			</div>

			{menuOpen && (
				<div className={styles.rowMenu} role="menu">
					<button className={styles.rowMenuItem} onClick={onOpenPanel} role="menuitem" type="button">
						{t("botPanel")}
					</button>
					<button className={styles.rowMenuItem} onClick={onTogglePin} role="menuitem" type="button">
						{bot.pinned ? t("unpin") : t("pin")}
					</button>
					<button className={styles.rowMenuItem} onClick={onDuplicate} role="menuitem" type="button">
						{t("duplicate")}
					</button>
					<button className={styles.rowMenuItem} onClick={onArchive} role="menuitem" type="button">
						{t("archive")}
					</button>
					{!confirmDelete ? (
						<button
							className={styles.rowMenuItemDanger}
							onClick={() => setConfirmDelete(true)}
							role="menuitem"
							type="button"
						>
							{t("deleteBot")}
						</button>
					) : (
						<button className={styles.rowMenuItemDanger} onClick={onDelete} role="menuitem" type="button">
							{t("confirmDelete")}
						</button>
					)}
				</div>
			)}
		</div>
	);
}

export function UnreadFilterIcon() {
	return (
		<svg aria-hidden="true" className={styles.svgIcon} fill="none" viewBox="0 0 20 20">
			<path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
		</svg>
	);
}

function OtherChatRow({
	chat,
	active,
	onOpen,
	onPromote,
	promoteLabel,
}: {
	readonly chat: OtherChatItem;
	readonly active: boolean;
	readonly onOpen: () => void;
	readonly onPromote: () => void;
	readonly promoteLabel: string;
}) {
	return (
		<div className={active ? styles.otherRowActive : styles.otherRow}>
			<button className={styles.otherRowMain} onClick={onOpen} type="button">
				<span className={styles.otherRowName}>{chat.name}</span>
			</button>
			<button
				aria-label={promoteLabel}
				className={styles.promoteBtn}
				onClick={onPromote}
				title={promoteLabel}
				type="button"
			>
				+
			</button>
		</div>
	);
}

export function BotsSidebar({
	data,
	inbox,
	developerMode,
	activeSession,
	activeRoute,
	collapsed,
	unreadOnly,
	onToggleUnreadOnly,
	onResetUnreadOnly,
	onToggleCollapse,
	onNavigateRoute,
	onOpenSession,
	onNewBot,
	onOpenSearch,
	onPromoteSession,
	onTogglePin,
	onDuplicate,
	onArchive,
	onDelete,
}: SidebarProps) {
	const { t } = useMessages(messages);
	const [showAllOthers, setShowAllOthers] = useState(false);
	const [openMenuSession, setOpenMenuSession] = useState<SessionId | undefined>(undefined);
	const [collapsedSpaces, setCollapsedSpaces] = useState<ReadonlySet<WorkspaceId>>(() => new Set());

	useEffect(() => {
		if (openMenuSession === undefined) return;
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target;
			const inside =
				target instanceof Element
					? target.closest('[data-bots-row-menu-wrap="open"]') !== null
					: target instanceof Node
						? target.parentElement?.closest('[data-bots-row-menu-wrap="open"]') !== null
						: false;
			if (!inside) setOpenMenuSession(undefined);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpenMenuSession(undefined);
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [openMenuSession]);

	const visibleOthers = showAllOthers ? data.otherChats : data.otherChats.slice(0, 10);
	const workCount = inbox.totalCount;
	const workLabel = inbox.overflow ? `${workCount}+` : workCount > 0 ? `${workCount}` : undefined;
	const autoCount = developerMode
		? data.automations.length
		: data.automations.filter((row) => data.botsBySession.has(row.parent as SessionId)).length;
	const unreadReports = data.bots.filter((b) => b.status.kind === "unread").length;

	const unreadCount = data.bots.filter(isBotNeedsAttention).length;
	const visibleBots = unreadOnly ? filterUnreadBots(data.bots) : data.bots;

	const groupOptions = {
		piWorkspace: data.piWorkspace,
		defaultTargetWorkspace: data.defaultTargetWorkspace,
		myBotsLabel: t("myBots"),
		sharedBotsLabel: t("sharedBots"),
	};
	const allSpaceGroups = groupBotsBySpace(data.bots, groupOptions);
	const spaceGroups = unreadOnly ? groupBotsBySpace(visibleBots, groupOptions) : allSpaceGroups;
	const showSpaceGroups = allSpaceGroups.length > 1;

	const toggleSpace = (key: WorkspaceId) => {
		setCollapsedSpaces((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const canCreateBot = data.writableSpaces.length > 0;
	const showWorkNav = developerMode || workCount > 0;
	const showAutomationsNav = data.automationsAvailable && (developerMode || autoCount > 0 || data.bots.length > 0);
	const showOtherChats = developerMode && data.otherChats.length > 0;

	const renderBotRow = (bot: BotItem) => (
		<BotSidebarRow
			active={activeSession === bot.session}
			bot={bot}
			key={bot.session}
			menuOpen={openMenuSession === bot.session}
			onArchive={() => {
				setOpenMenuSession(undefined);
				void onArchive(bot);
			}}
			onDelete={() => {
				setOpenMenuSession(undefined);
				void onDelete(bot);
			}}
			onDuplicate={() => {
				setOpenMenuSession(undefined);
				void onDuplicate(bot);
			}}
			onOpen={() => {
				setOpenMenuSession(undefined);
				onOpenSession(bot.session);
			}}
			onOpenPanel={() => {
				setOpenMenuSession(undefined);
				onOpenSession(bot.session, true);
			}}
			onToggleMenu={() => setOpenMenuSession((curr) => (curr === bot.session ? undefined : bot.session))}
			onTogglePin={() => {
				setOpenMenuSession(undefined);
				void onTogglePin(bot);
			}}
		/>
	);

	if (collapsed) {
		return (
			<aside aria-label={t("bots")} className={styles.railCollapsed}>
				<div className={styles.railCollapsedTop}>
					<button
						aria-label={t("searchTitle")}
						className={styles.iconBtn}
						data-bots-search-trigger=""
						onClick={onOpenSearch}
						title={t("searchTitle")}
						type="button"
					>
						<SearchIcon />
					</button>
					{canCreateBot && (
						<button
							aria-label={t("newBot")}
							className={styles.iconBtn}
							onClick={onNewBot}
							title={t("newBot")}
							type="button"
						>
							<AddIcon />
						</button>
					)}
					<button
						aria-label={t("unreadOnlyFilter")}
						aria-pressed={unreadOnly}
						className={unreadOnly ? styles.iconBtnActive : styles.iconBtn}
						data-bots-unread-toggle=""
						onClick={onToggleUnreadOnly}
						title={t("unreadOnlyFilter")}
						type="button"
					>
						<span className={styles.railIconWrap}>
							<UnreadFilterIcon />
							{unreadCount > 0 && <span className={styles.railUnreadDot} />}
						</span>
					</button>
					{visibleBots.slice(0, 8).map((bot) => (
						<button
							aria-current={activeSession === bot.session ? "page" : undefined}
							aria-label={bot.name}
							className={activeSession === bot.session ? styles.compactBotActive : styles.compactBot}
							key={bot.session}
							onClick={() => onOpenSession(bot.session)}
							title={`${bot.name} — ${formatBotStatusSubtitle(bot.status, t)}`}
							type="button"
						>
							<BotMascot avatar={bot.avatar} label={bot.name} size={24} status={bot.status.kind} />
						</button>
					))}
				</div>
				<div className={styles.railCollapsedFoot}>
					{showWorkNav && (
						<button
							aria-label={t("work")}
							className={styles.iconBtn}
							onClick={() => onNavigateRoute(WORK)}
							title={t("work")}
							type="button"
						>
							<InboxIcon />
						</button>
					)}
					<button
						aria-label={t("expandSidebar")}
						className={styles.iconBtn}
						onClick={onToggleCollapse}
						title={t("expandSidebar")}
						type="button"
					>
						<DockToRightIcon />
					</button>
				</div>
			</aside>
		);
	}

	return (
		<aside aria-label={t("bots")} className={styles.sidebar}>
			<div className={styles.sidebarScroll}>
				<div className={styles.sectionHeader}>
					<span className={styles.sectionTitle}>{t("bots")}</span>
					<div className={styles.sectionActions}>
						<button
							aria-label={t("unreadOnlyFilter")}
							aria-pressed={unreadOnly}
							className={unreadOnly ? styles.unreadToggleBtnActive : styles.unreadToggleBtn}
							data-bots-unread-toggle=""
							onClick={onToggleUnreadOnly}
							title={t("unreadOnlyFilter")}
							type="button"
						>
							<UnreadFilterIcon />
							{unreadCount > 0 && (
								<span className={styles.unreadToggleCount} data-bots-unread-count="">
									{unreadCount > 99 ? "99+" : unreadCount}
								</span>
							)}
						</button>
						<button
							aria-label={t("searchTitle")}
							className={styles.iconBtn}
							data-bots-search-trigger=""
							onClick={onOpenSearch}
							title={t("searchTitle")}
							type="button"
						>
							<SearchIcon />
						</button>
						{canCreateBot && (
							<button
								aria-label={t("newBot")}
								className={styles.iconBtn}
								onClick={onNewBot}
								title={t("newBot")}
								type="button"
							>
								<AddIcon />
							</button>
						)}
					</div>
				</div>

				{unreadOnly && visibleBots.length === 0 ? (
					<div className={styles.unreadEmpty} data-bots-unread-empty="">
						<span className={styles.unreadEmptyText}>{t("unreadEmptyTitle")}</span>
						<button
							className={styles.unreadResetBtn}
							data-bots-unread-reset=""
							onClick={onResetUnreadOnly}
							type="button"
						>
							{t("unreadShowAll")}
						</button>
					</div>
				) : showSpaceGroups ? (
					<div className={styles.spaceGroups}>
						{spaceGroups.map((group) => {
							const expanded = !collapsedSpaces.has(group.key);
							return (
								<div className={styles.spaceGroup} data-bots-space-group={group.label} key={group.key}>
									<button
										aria-expanded={expanded}
										className={styles.spaceGroupToggle}
										onClick={() => toggleSpace(group.key)}
										type="button"
									>
										<span className={styles.spaceGroupChevron}>{expanded ? "▾" : "▸"}</span>
										<span className={styles.spaceGroupLabel}>{group.label}</span>
										<span className={styles.spaceGroupCount}>{group.bots.length}</span>
									</button>
									{expanded && <div className={styles.botList}>{group.bots.map(renderBotRow)}</div>}
								</div>
							);
						})}
					</div>
				) : (
					<div className={styles.botList}>{visibleBots.map(renderBotRow)}</div>
				)}

				<nav aria-label={t("app")} className={styles.navSection}>
					<button
						aria-current={activeSession === undefined && activeRoute === "reports" ? "page" : undefined}
						className={
							activeSession === undefined && activeRoute === "reports" ? styles.navRowActive : styles.navRow
						}
						onClick={() => onNavigateRoute(REPORTS)}
						type="button"
					>
						<span className={styles.navIcon}>
							<DescriptionIcon />
						</span>
						<span className={styles.navLabel}>{t("reports")}</span>
						{unreadReports > 0 && <span className={styles.navBadgeNeutral}>{unreadReports}</span>}
					</button>

					{showWorkNav && (
						<button
							aria-current={activeSession === undefined && activeRoute === "work" ? "page" : undefined}
							className={
								activeSession === undefined && activeRoute === "work" ? styles.navRowActive : styles.navRow
							}
							onClick={() => onNavigateRoute(WORK)}
							type="button"
						>
							<span className={styles.navIcon}>
								<CheckIcon />
							</span>
							<span className={styles.navLabel}>{t("work")}</span>
							{workLabel !== undefined && <span className={styles.navBadgeBlue}>{workLabel}</span>}
						</button>
					)}

					{showAutomationsNav && (
						<button
							aria-current={activeSession === undefined && activeRoute === "automations" ? "page" : undefined}
							className={
								activeSession === undefined && activeRoute === "automations"
									? styles.navRowActive
									: styles.navRow
							}
							onClick={() => onNavigateRoute(AUTOMATIONS)}
							type="button"
						>
							<span className={styles.navIcon}>
								<CalendarMonthIcon />
							</span>
							<span className={styles.navLabel}>{t("automations")}</span>
							{autoCount > 0 && <span className={styles.navBadgeNeutral}>{autoCount}</span>}
						</button>
					)}
				</nav>

				{showOtherChats && (
					<div className={styles.otherSection}>
						<div className={styles.sectionHeader}>
							<span className={styles.sectionTitle}>{t("otherChats")}</span>
							<button
								aria-label={t("workWithoutProject")}
								className={styles.iconBtn}
								onClick={() => onNavigateRoute(HOME)}
								title={t("workWithoutProject")}
								type="button"
							>
								<AddIcon />
							</button>
						</div>
						<div className={styles.otherList}>
							{visibleOthers.map((chat) => (
								<OtherChatRow
									active={activeSession === chat.session}
									chat={chat}
									key={chat.session}
									onOpen={() => onOpenSession(chat.session)}
									onPromote={() => onPromoteSession(chat.session, chat.name)}
									promoteLabel={t("promoteToBot")}
								/>
							))}
							{!showAllOthers && data.otherChats.length > 10 && (
								<button
									className={styles.showMoreBtn}
									onClick={() => setShowAllOthers(true)}
									type="button"
								>
									{t("showMore")} ({data.otherChats.length - 10})
								</button>
							)}
						</div>
					</div>
				)}
			</div>

			<div className={styles.sidebarFoot}>
				<div className={styles.footGroup}>
					<a
						aria-label={t("app")}
						className={styles.iconBtn}
						href={homePath([], BotsApp)}
						onClick={(event) => {
							event.preventDefault();
							onNavigateRoute(HOME);
						}}
						title={t("app")}
					>
						<PiMark size={20} />
					</a>
					<button
						aria-label={t("collapseSidebar")}
						className={styles.iconBtn}
						onClick={onToggleCollapse}
						title={t("collapseSidebar")}
						type="button"
					>
						<DockToRightIcon />
					</button>
				</div>
				<div className={styles.footGroup}>
					{showWorkNav && (
						<button
							aria-label={t("work")}
							className={styles.iconBtn}
							onClick={() => onNavigateRoute(WORK)}
							title={t("work")}
							type="button"
						>
							<InboxIcon />
						</button>
					)}
					{developerMode && (
						<a
							aria-label={t("switchToCoding")}
							className={styles.iconBtn}
							href={homePath([], CodingApp)}
							onClick={(event) => {
								event.preventDefault();
								navigate(homePath([], CodingApp));
							}}
							title={t("switchToCoding")}
						>
							<CodeIcon />
						</a>
					)}
					{data.firstAccessibleWorkspace !== undefined && (
						<button
							aria-label={t("settings")}
							className={styles.iconBtn}
							onClick={() => onNavigateRoute(SETTINGS)}
							title={t("settings")}
							type="button"
						>
							<SettingsIcon />
						</button>
					)}
				</div>
			</div>
		</aside>
	);
}
