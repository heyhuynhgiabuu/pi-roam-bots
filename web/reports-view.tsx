import { EmptyState, Heading, Text } from "@earendil-works/elanor-react";
import type { SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, DescriptionIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { formatBotStatusSubtitle } from "../bot-status.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";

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
	onOpenSession,
}: {
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly onOpenSession: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();

	const recentBots = [...bots]
		.filter((bot) => bot.status.answeredAt > 0 || bot.status.kind === "failed")
		.sort((a, b) => b.status.answeredAt - a.status.answeredAt);

	const hasAny = recentBots.length > 0 || automations.length > 0;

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
					{recentBots.length > 0 && (
						<section className={styles.reportSection}>
							<Text className={styles.sectionTitle}>{t("recentAnswers")}</Text>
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
							</div>
						</section>
					)}

					{automations.length > 0 && (
						<section className={styles.reportSection}>
							<Text className={styles.sectionTitle}>{t("recentAutomations")}</Text>
							<div className={styles.workList}>
								{automations.map((row) => {
									const bot = botsBySession.get(row.parent as SessionId);
									const line = automationReportLine(row.summary, t);
									return (
										<button
											className={styles.workRow}
											key={row.row}
											onClick={() => links.open({ kind: "thing", workspace: row.parent, thing: row.row })}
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
		</div>
	);
}
