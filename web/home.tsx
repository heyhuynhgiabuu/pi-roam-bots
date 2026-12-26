import { Button, Heading, Text } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AddIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { useState } from "react";
import { BOT_TEMPLATES, type BotTemplate } from "../bot-templates.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";

function BotCard({
	bot,
	onOpen,
}: {
	readonly bot: BotItem;
	readonly onOpen: () => void;
}) {
	const [hovered, setHovered] = useState(false);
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
			<div className={styles.botCardStatus}>{bot.status.subtitle}</div>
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
	bots,
	narrow,
	onOpenBot,
	onNewBot,
	onPickTemplate,
	onStartedChat,
}: {
	readonly piWorkspace: WorkspaceId | undefined;
	readonly bots: readonly BotItem[];
	readonly narrow: boolean;
	readonly onOpenBot: (session: SessionId) => void;
	readonly onNewBot: () => void;
	readonly onPickTemplate: (template: BotTemplate) => void;
	readonly onStartedChat: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const [showQuickChat, setShowQuickChat] = useState(false);

	if (narrow) {
		return (
			<div className={styles.mobileHome} data-bots-mobile-home="">
				<div className={styles.mobileHomeHead}>
					<Heading level={2} size={4}>
						{t("bots")}
					</Heading>
					<Button density="compact" hierarchy="primary" iconStart={<AddIcon />} onClick={onNewBot}>
						{t("newBot")}
					</Button>
				</div>

				<div className={styles.mobileContactList}>
					{bots.map((bot) => (
						<button
							className={styles.mobileContactRow}
							key={bot.session}
							onClick={() => onOpenBot(bot.session)}
							type="button"
						>
							<BotMascot avatar={bot.avatar} label={bot.name} size={36} status={bot.status.kind} />
							<div className={styles.workRowBody}>
								<div className={styles.workRowTitle}>{bot.name}</div>
								<Text className={styles.workRowMeta}>{bot.status.subtitle}</Text>
							</div>
							{bot.status.badge === "question" && <span className={styles.badgeQuestion}>?</span>}
							{bot.status.badge === "working" && <span className={styles.badgeWorking}>•••</span>}
							{bot.status.badge === "unread" && <span className={styles.badgeDot} />}
							{bot.status.badge === "failed" && <span className={styles.badgeFailed}>!</span>}
						</button>
					))}

					{bots.length === 0 && (
						<>
							<Text className={styles.sectionTitle}>{t("templatesLabel")}</Text>
							{BOT_TEMPLATES.map((template) => (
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

				{piWorkspace !== undefined && (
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
								<StartComposer onStarted={onStartedChat} place={piWorkspace} />
							</div>
						)}
					</div>
				)}
			</div>
		);
	}

	return (
		<div className={styles.homeRoot}>
			{piWorkspace !== undefined && (
				<div className={styles.homeComposer}>
					<StartComposer onStarted={onStartedChat} place={piWorkspace} />
				</div>
			)}

			<div className={styles.homeGrid}>
				{bots.map((bot) => (
					<BotCard bot={bot} key={bot.session} onOpen={() => onOpenBot(bot.session)} />
				))}
				{bots.length === 0 &&
					BOT_TEMPLATES.map((template) => (
						<TemplateCard key={template.id} onPick={() => onPickTemplate(template)} template={template} />
					))}
				<button className={styles.newBotCard} onClick={onNewBot} type="button">
					<span className={styles.newBotCardIcon}>
						<AddIcon />
					</span>
					<span className={styles.botCardName}>{t("newBot")}</span>
				</button>
			</div>
		</div>
	);
}
