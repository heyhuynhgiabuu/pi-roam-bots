import { EmptyState, Heading, Text } from "@earendil-works/elanor-react";
import type { SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { CalendarMonthIcon, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";

type AutomationTranslator = {
	(key: "statusFailed" | "autoPaused" | "autoFinished" | "autoDueNow" | "autoScheduled"): string;
	(key: "autoInMinutes" | "autoInHours" | "autoInDays", count: number): string;
};

function formatAutomationPhase(summary: Record<string, unknown> | null, t: AutomationTranslator): string {
	if (summary === null) return "";
	if (summary.failed === true) return t("statusFailed");
	if (summary.phase === "paused") return t("autoPaused");
	if (summary.phase === "done") return t("autoFinished");
	if (typeof summary.nextAt === "number" && summary.nextAt > 0) {
		const diffMin = Math.max(0, Math.round((summary.nextAt - Date.now()) / 60_000));
		if (diffMin < 1) return t("autoDueNow");
		if (diffMin < 60) return t("autoInMinutes", diffMin);
		const diffH = Math.round(diffMin / 60);
		if (diffH < 24) return t("autoInHours", diffH);
		return t("autoInDays", Math.round(diffH / 24));
	}
	return t("autoScheduled");
}

export function AutomationsView({
	automations,
	botsBySession,
}: {
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();

	return (
		<div className={styles.pageRoot}>
			<div className={styles.pageHeader}>
				<Heading level={2} size={4}>
					{t("automations")}
				</Heading>
				{automations.length > 0 && <span className={styles.navBadgeNeutral}>{automations.length}</span>}
			</div>

			{automations.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Illustration>
							<CalendarMonthIcon />
						</EmptyState.Illustration>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("noAutomationsTitle")}</EmptyState.Title>
							<EmptyState.Description>{t("noAutomationsBody")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : (
				<div className={styles.workList}>
					{automations.map((row) => {
						const bot = botsBySession.get(row.parent as SessionId);
						const status = formatAutomationPhase(row.summary, t);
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
										{bot ? `${bot.name} · ${status}` : status}
									</Text>
								</div>
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}
