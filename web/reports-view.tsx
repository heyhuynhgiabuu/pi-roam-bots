import { EmptyState, Heading, Text } from "@earendil-works/elanor-react";
import type { RequestId, SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import {
	CalendarMonthIcon,
	DescriptionIcon,
	LayersIcon,
	useLinks,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { formatBotStatusSubtitle, formatRelativeTime } from "../bot-status.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotArtifactItem, BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { type BotsInbox, formatRequestTitle } from "./inbox-hook.ts";
import { AutomationDetailSheet } from "./routine-sheet.tsx";

type ReportTranslator = (
	key: "autoScheduled" | "autoLastRunFailed" | "autoFinished" | "autoPaused" | "autoActive",
) => string;

function automationReportLine(summary: Record<string, unknown> | null, t: ReportTranslator): string {
	if (summary === null) return t("autoScheduled");
	if (summary.failed === true) return t("autoLastRunFailed");
	if (summary.phase === "done") return t("autoFinished");
	if (summary.phase === "paused") return t("autoPaused");
	return t("autoActive");
}

export function ReportsView({
	bots,
	botsBySession,
	automations,
	artifacts,
	inbox,
	onOpenSession,
	onOpenWorkRequest,
}: {
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly artifacts: readonly BotArtifactItem[];
	readonly inbox: BotsInbox;
	readonly onOpenSession: (session: SessionId) => void;
	readonly onOpenWorkRequest: (request: RequestId) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const links = useLinks();
	const nowMs = Date.now();
	const [selectedAutomationId, setSelectedAutomationId] = useState<ThingId | undefined>(undefined);

	const selectedAutomation =
		selectedAutomationId === undefined ? undefined : automations.find((row) => row.row === selectedAutomationId);

	useEffect(() => {
		if (selectedAutomationId !== undefined && selectedAutomation === undefined) {
			setSelectedAutomationId(undefined);
		}
	}, [selectedAutomationId, selectedAutomation]);

	const recentBots = [...bots]
		.filter((bot) => bot.status.answeredAt > 0 || bot.status.kind === "failed")
		.sort((a, b) => b.status.answeredAt - a.status.answeredAt);

	const hasWaiting = inbox.allWaiting.length > 0;
	const hasArtifacts = artifacts.length > 0;
	const hasRecent = recentBots.length > 0 || automations.length > 0;
	const hasAny = hasWaiting || hasArtifacts || hasRecent;

	return (
		<div className={styles.pageRoot}>
			<div className={styles.pageHeader}>
				<Heading level={2} size={4}>
					{t("reports")}
				</Heading>
			</div>

			{!hasAny ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Illustration>
							<DescriptionIcon />
						</EmptyState.Illustration>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("noReportsTitle")}</EmptyState.Title>
							<EmptyState.Description>{t("noReportsBody")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : (
				<>
					{hasWaiting && (
						<section className={styles.reportSection}>
							<Text className={styles.sectionTitle}>{t("needsAttention")}</Text>
							<div className={styles.workList}>
								{inbox.allWaiting.map((req) => {
									const sessionId = (req.conversation?.session ?? req.workspace) as SessionId;
									const bot = botsBySession.get(sessionId);
									const title = formatRequestTitle(req, text, t("requestFallback"));
									return (
										<button
											className={styles.workRow}
											key={req.request}
											onClick={() => onOpenWorkRequest(req.request)}
											type="button"
										>
											{bot !== undefined && (
												<BotMascot avatar={bot.avatar} label={bot.name} size={28} status="needs-answer" />
											)}
											<div className={styles.workRowBody}>
												<div className={styles.workRowTitle}>{title}</div>
												<Text className={styles.workRowMeta}>
													{bot?.name ?? req.place.replace(/^Root › /, "")}
												</Text>
											</div>
											<span className={styles.badgeQuestion}>?</span>
										</button>
									);
								})}
							</div>
						</section>
					)}

					{hasArtifacts && (
						<section className={styles.reportSection} data-bots-library="">
							<Text className={styles.sectionTitle}>{t("boardsAndDocs")}</Text>
							<div className={styles.workList}>
								{artifacts.map((item) => {
									const bot = botsBySession.get(item.session);
									const rel = formatRelativeTime(item.touchedAt, nowMs, t);
									const title =
										item.name ||
										t(item.kind === "widget" ? "artifactWidget" : "artifactDocument");
									return (
										<button
											className={styles.workRow}
											key={item.thing}
											onClick={() =>
												links.open({ kind: "thing", workspace: item.session, thing: item.thing })
											}
											type="button"
										>
											<span className={styles.artifactIcon}>
												{item.kind === "widget" ? <LayersIcon /> : <DescriptionIcon />}
											</span>
											<div className={styles.workRowBody}>
												<div className={styles.workRowTitle}>{title}</div>
												<Text className={styles.workRowMeta}>
													{bot !== undefined ? (
														<span className={styles.artifactMeta}>
															<BotMascot avatar={bot.avatar} label={bot.name} size={16} />
															<span>{`${bot.name} · ${rel}`}</span>
														</span>
													) : (
														rel
													)}
												</Text>
											</div>
										</button>
									);
								})}
							</div>
						</section>
					)}

					{hasRecent && (
						<section className={styles.reportSection}>
							<Text className={styles.sectionTitle}>{t("recentActivity")}</Text>
							<div className={styles.workList}>
								{recentBots.map((bot) => (
									<button
										className={styles.workRow}
										key={bot.session}
										onClick={() => onOpenSession(bot.session)}
										type="button"
									>
										<BotMascot avatar={bot.avatar} label={bot.name} size={28} status={bot.status.kind} />
										<div className={styles.workRowBody}>
											<div className={styles.workRowTitle}>{bot.name}</div>
											<Text className={styles.workRowMeta}>{formatBotStatusSubtitle(bot.status, t)}</Text>
										</div>
										{bot.status.badge === "unread" && <span className={styles.badgeDot} />}
										{bot.status.badge === "failed" && <span className={styles.badgeFailed}>!</span>}
									</button>
								))}
								{automations.map((row) => {
									const bot = botsBySession.get(row.parent as SessionId);
									const line = automationReportLine(row.summary, t);
									return (
										<button
											className={styles.workRow}
											key={row.row}
											onClick={() => setSelectedAutomationId(row.row)}
											type="button"
										>
											{bot !== undefined ? (
												<BotMascot avatar={bot.avatar} label={bot.name} size={28} status={bot.status.kind} />
											) : (
												<CalendarMonthIcon />
											)}
											<div className={styles.workRowBody}>
												<div className={styles.workRowTitle}>{row.name}</div>
												<Text className={styles.workRowMeta}>
													{bot ? `${bot.name} · ${line}` : line}
												</Text>
											</div>
										</button>
									);
								})}
							</div>
						</section>
					)}
				</>
			)}
			{selectedAutomation !== undefined && (
				<AutomationDetailSheet
					automation={selectedAutomation}
					onClose={() => setSelectedAutomationId(undefined)}
				/>
			)}
		</div>
	);
}
