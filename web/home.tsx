import { Button, Heading, Text } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useState } from "react";
import { formatBotStatusSubtitle } from "../bot-status.ts";
import { BOT_TEMPLATES, type BotTemplate } from "../bot-templates.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import { type BotItem, groupBotsBySpace } from "./bots-data.ts";
import styles from "./bots.module.css";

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

export function BotsHome({
	piWorkspace,
	defaultWorkspace,
	canCreateBot,
	developerMode,
	bots,
	narrow,
	onOpenBot,
	onNewBot,
	onPickTemplate,
	onStartedChat,
}: {
	readonly piWorkspace: WorkspaceId | undefined;
	readonly defaultWorkspace: WorkspaceId | undefined;
	readonly canCreateBot: boolean;
	readonly developerMode: boolean;
	readonly bots: readonly BotItem[];
	readonly narrow: boolean;
	readonly onOpenBot: (session: SessionId) => void;
	readonly onNewBot: () => void;
	readonly onPickTemplate: (template: BotTemplate) => void;
	readonly onStartedChat: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const [showQuickChat, setShowQuickChat] = useState(false);

	const visibleTemplates = developerMode
		? BOT_TEMPLATES
		: BOT_TEMPLATES.filter((item) => item.consumer || item.id === "web-scout");

	const spaceGroups = groupBotsBySpace(bots, {
		piWorkspace,
		defaultTargetWorkspace: defaultWorkspace,
		myBotsLabel: t("myBots"),
		sharedBotsLabel: t("sharedBots"),
	});
	const showSpaceGroups = spaceGroups.length > 1;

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
					{canCreateBot && (
						<Button density="compact" hierarchy="primary" iconStart={<AddIcon />} onClick={onNewBot}>
							{t("newBot")}
						</Button>
					)}
				</div>

				{showSpaceGroups ? (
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
						{bots.map(renderMobileBotRow)}

						{bots.length === 0 && canCreateBot && (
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
