import { Button, Heading, Text } from "@earendil-works/elanor-react";
import type { RequestId, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, SearchIcon, useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useState } from "react";
import { formatBotStatusSubtitle } from "../bot-status.ts";
import { BOT_TEMPLATES, type BotTemplate } from "../bot-templates.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import { type BotItem, filterUnreadBots, groupBotsBySpace, isBotNeedsAttention } from "./bots-data.ts";
import styles from "./bots.module.css";
import { type BotsInbox, formatRequestTitle } from "./inbox-hook.ts";
import { UnreadFilterIcon } from "./sidebar.tsx";

function BotCard({
	bot,
	onOpen,
}: {
	readonly bot: BotItem;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const [hovered, setHovered] = useState(false);
	const subtitle = formatBotStatusSubtitle(bot.status, t);

	return (
		<button
			className={styles.botCard}
			onClick={onOpen}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
			type="button"
		>
			{bot.status.badge === "question" && <span className={styles.cardBadgeQuestion}>?</span>}
			{bot.status.badge === "working" && <span className={styles.cardBadgeWorking}>•••</span>}
			{bot.status.badge === "unread" && <span className={styles.cardBadgeDot} />}
			{bot.status.badge === "failed" && <span className={styles.cardBadgeFailed}>!</span>}
			<div className={styles.botCardAvatar}>
				<BotMascot
					avatar={bot.avatar}
					hovered={hovered}
					label={bot.name}
					size={46}
					status={bot.status.kind}
				/>
			</div>
			<div className={styles.botCardName}>{bot.name}</div>
			<div className={styles.botCardStatus}>{subtitle}</div>
		</button>
	);
}

function TemplateCard({
	template,
	onPick,
}: {
	readonly template: BotTemplate;
	readonly onPick: () => void;
}) {
	const [hovered, setHovered] = useState(false);
	return (
		<button
			className={styles.botCard}
			onClick={onPick}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
			type="button"
		>
			<div className={styles.botCardAvatar}>
				<BotMascot
					avatar={{ shape: template.shape, color: template.color, expression: template.expression }}
					hovered={hovered}
					label={template.name}
					size={42}
				/>
			</div>
			<div className={styles.botCardName}>{template.name}</div>
			<div className={styles.botCardStatus}>{template.role}</div>
		</button>
	);
}

function PendingActionStrip({
	inbox,
	botsBySession,
	onOpenWorkRequest,
	onOpenWork,
}: {
	readonly inbox: BotsInbox;
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly onOpenWorkRequest: (request: RequestId) => void;
	readonly onOpenWork: () => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();

	if (inbox.allWaiting.length === 0) return null;

	const visible = inbox.allWaiting.slice(0, 3);
	const extra = inbox.allWaiting.length - visible.length;

	return (
		<section aria-label={t("needsAttention")} className={styles.homeActionStrip} data-bots-home-actions="">
			<div className={styles.homeActionHead}>
				<Text className={styles.sectionTitle}>{t("needsAttention")}</Text>
				{(extra > 0 || inbox.overflow) && (
					<button className={styles.homeActionMore} onClick={onOpenWork} type="button">
						{inbox.overflow && extra === 0 ? `${inbox.totalCount}+` : `+${extra}`}
					</button>
				)}
			</div>
			<div className={styles.homeActionList}>
				{visible.map((req) => {
					const sessionId = (req.conversation?.session ?? req.workspace) as SessionId;
					const bot = botsBySession.get(sessionId);
					const title = formatRequestTitle(req, text, t("requestFallback"));
					return (
						<button
							className={styles.homeActionChip}
							key={req.request}
							onClick={() => onOpenWorkRequest(req.request)}
							type="button"
						>
							{bot !== undefined && (
								<BotMascot avatar={bot.avatar} label={bot.name} size={22} status="needs-answer" />
							)}
							<span className={styles.homeActionText}>
								<span className={styles.homeActionTitle}>{title}</span>
								{bot !== undefined && <span className={styles.homeActionBot}>{bot.name}</span>}
							</span>
						</button>
					);
				})}
			</div>
		</section>
	);
}

export function BotsHome({
	piWorkspace,
	defaultWorkspace,
	canCreateBot,
	developerMode,
	bots,
	botsBySession,
	inbox,
	narrow,
	unreadOnly,
	onToggleUnreadOnly,
	onResetUnreadOnly,
	onOpenBot,
	onNewBot,
	onPickTemplate,
	onStartedChat,
	onOpenWorkRequest,
	onOpenWork,
	onOpenSearch,
}: {
	readonly piWorkspace: WorkspaceId | undefined;
	readonly defaultWorkspace: WorkspaceId | undefined;
	readonly canCreateBot: boolean;
	readonly developerMode: boolean;
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly inbox: BotsInbox;
	readonly narrow: boolean;
	readonly unreadOnly: boolean;
	readonly onToggleUnreadOnly: () => void;
	readonly onResetUnreadOnly: () => void;
	readonly onOpenBot: (session: SessionId) => void;
	readonly onNewBot: () => void;
	readonly onPickTemplate: (template: BotTemplate) => void;
	readonly onStartedChat: (session: SessionId) => void;
	readonly onOpenWorkRequest: (request: RequestId) => void;
	readonly onOpenWork: () => void;
	readonly onOpenSearch: () => void;
}) {
	const { t } = useMessages(messages);
	const [showQuickChat, setShowQuickChat] = useState(false);

	const visibleTemplates = developerMode
		? BOT_TEMPLATES
		: BOT_TEMPLATES.filter((item) => item.consumer || item.id === "web-scout");

	const unreadCount = bots.filter(isBotNeedsAttention).length;
	const visibleBots = narrow && unreadOnly ? filterUnreadBots(bots) : bots;

	const groupOptions = {
		piWorkspace,
		defaultTargetWorkspace: defaultWorkspace,
		myBotsLabel: t("myBots"),
		sharedBotsLabel: t("sharedBots"),
	};
	const allSpaceGroups = groupBotsBySpace(bots, groupOptions);
	const spaceGroups = narrow && unreadOnly ? groupBotsBySpace(visibleBots, groupOptions) : allSpaceGroups;
	const showSpaceGroups = allSpaceGroups.length > 1;

	const renderMobileBotRow = (bot: BotItem) => (
		<button
			className={styles.mobileContactRow}
			key={bot.session}
			onClick={() => onOpenBot(bot.session)}
			type="button"
		>
			<BotMascot avatar={bot.avatar} label={bot.name} size={36} status={bot.status.kind} />
			<div className={styles.workRowBody}>
				<div className={styles.workRowTitle}>{bot.name}</div>
				<Text className={styles.workRowMeta}>{formatBotStatusSubtitle(bot.status, t)}</Text>
			</div>
			{bot.status.badge === "question" && <span className={styles.badgeQuestion}>?</span>}
			{bot.status.badge === "working" && <span className={styles.badgeWorking}>•••</span>}
			{bot.status.badge === "unread" && <span className={styles.badgeDot} />}
			{bot.status.badge === "failed" && <span className={styles.badgeFailed}>!</span>}
		</button>
	);

	if (narrow) {
		return (
			<div className={styles.mobileHome} data-bots-mobile-home="">
				<div className={styles.mobileHomeHead}>
					<Heading level={2} size={4}>
						{t("bots")}
					</Heading>
					<div className={styles.mobileHomeActions}>
						<button
							aria-label={t("unreadOnlyFilter")}
							aria-pressed={unreadOnly}
							className={unreadOnly ? styles.unreadToggleBtnActive : styles.unreadToggleBtn}
							data-bots-home-unread-toggle=""
							onClick={onToggleUnreadOnly}
							title={t("unreadOnlyFilter")}
							type="button"
						>
							<UnreadFilterIcon />
							{unreadCount > 0 && (
								<span className={styles.unreadToggleCount} data-bots-home-unread-count="">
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
							<Button density="compact" hierarchy="primary" iconStart={<AddIcon />} onClick={onNewBot}>
								{t("newBot")}
							</Button>
						)}
					</div>
				</div>

				<PendingActionStrip
					botsBySession={botsBySession}
					inbox={inbox}
					onOpenWork={onOpenWork}
					onOpenWorkRequest={onOpenWorkRequest}
				/>

				{unreadOnly && visibleBots.length === 0 ? (
					<div className={styles.unreadEmpty} data-bots-home-unread-empty="">
						<span className={styles.unreadEmptyText}>{t("unreadEmptyTitle")}</span>
						<button
							className={styles.unreadResetBtn}
							data-bots-home-unread-reset=""
							onClick={onResetUnreadOnly}
							type="button"
						>
							{t("unreadShowAll")}
						</button>
					</div>
				) : showSpaceGroups ? (
					<div className={styles.homeSpaceSections}>
						{spaceGroups.map((group) => (
							<section className={styles.mobileContactList} data-bots-space-group={group.label} key={group.key}>
								<Text className={styles.sectionTitle}>{group.label}</Text>
								{group.bots.map(renderMobileBotRow)}
							</section>
						))}
					</div>
				) : (
					<div className={styles.mobileContactList}>
						{visibleBots.map(renderMobileBotRow)}

						{visibleBots.length === 0 && canCreateBot && (
							<>
								<Text className={styles.sectionTitle}>{t("templatesLabel")}</Text>
								{visibleTemplates.map((template) => (
									<button
										className={styles.mobileContactRow}
										key={template.id}
										onClick={() => onPickTemplate(template)}
										type="button"
									>
										<BotMascot
											avatar={{ shape: template.shape, color: template.color, expression: template.expression }}
											label={template.name}
											size={36}
										/>
										<div className={styles.workRowBody}>
											<div className={styles.workRowTitle}>{template.name}</div>
											<Text className={styles.workRowMeta}>{template.role}</Text>
										</div>
									</button>
								))}
							</>
						)}
					</div>
				)}

				{developerMode && defaultWorkspace !== undefined && (
					<div className={styles.mobileQuickChat}>
						<button
							aria-expanded={showQuickChat}
							className={styles.quickChatToggle}
							onClick={() => setShowQuickChat((open) => !open)}
							type="button"
						>
							{t("quickChat")}
						</button>
						{showQuickChat && (
							<div className={styles.homeComposer}>
								<StartComposer onStarted={onStartedChat} place={defaultWorkspace} />
							</div>
						)}
					</div>
				)}
			</div>
		);
	}

	return (
		<div className={styles.homeRoot}>
			<PendingActionStrip
				botsBySession={botsBySession}
				inbox={inbox}
				onOpenWork={onOpenWork}
				onOpenWorkRequest={onOpenWorkRequest}
			/>

			{developerMode && defaultWorkspace !== undefined && (
				<div className={styles.homeComposer}>
					<StartComposer onStarted={onStartedChat} place={defaultWorkspace} />
				</div>
			)}

			{showSpaceGroups ? (
				<div className={styles.homeSpaceSections}>
					{spaceGroups.map((group, idx) => (
						<section className={styles.homeSpaceSection} data-bots-space-group={group.label} key={group.key}>
							<Text className={styles.homeSpaceTitle}>{group.label}</Text>
							<div className={styles.homeGrid}>
								{group.bots.map((bot) => (
									<BotCard bot={bot} key={bot.session} onOpen={() => onOpenBot(bot.session)} />
								))}
								{idx === spaceGroups.length - 1 && canCreateBot && (
									<button className={styles.newBotCard} onClick={onNewBot} type="button">
										<span className={styles.newBotCardIcon}>
											<AddIcon />
										</span>
										<span className={styles.botCardName}>{t("newBot")}</span>
									</button>
								)}
							</div>
						</section>
					))}
				</div>
			) : (
				<div className={styles.homeGrid}>
					{bots.map((bot) => (
						<BotCard bot={bot} key={bot.session} onOpen={() => onOpenBot(bot.session)} />
					))}
					{bots.length === 0 &&
						canCreateBot &&
						visibleTemplates.map((template) => (
							<TemplateCard key={template.id} onPick={() => onPickTemplate(template)} template={template} />
						))}
					{canCreateBot && (
						<button className={styles.newBotCard} onClick={onNewBot} type="button">
							<span className={styles.newBotCardIcon}>
								<AddIcon />
							</span>
							<span className={styles.botCardName}>{t("newBot")}</span>
						</button>
					)}
				</div>
			)}
		</div>
	);
}
