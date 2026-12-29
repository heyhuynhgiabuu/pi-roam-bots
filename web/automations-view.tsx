import { Button, EmptyState, Heading, Text } from "@earendil-works/elanor-react";
import type { SelectionRow, SessionId, ThingId } from "@earendil-works/pi-roam/v1";
import { AddIcon, CalendarMonthIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import { AutomationDetailSheet, RoutineFormSheet } from "./routine-sheet.tsx";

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
	automationsAvailable,
	bots,
	botsBySession,
}: {
	readonly automations: readonly SelectionRow<ThingId>[];
	readonly automationsAvailable: boolean;
	readonly bots: readonly BotItem[];
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
}) {
	const { t } = useMessages(messages);
	const [createOpen, setCreateOpen] = useState(false);
	const [selectedAutomationId, setSelectedAutomationId] = useState<ThingId | undefined>(undefined);

	const selectedRow =
		selectedAutomationId === undefined ? undefined : automations.find((row) => row.row === selectedAutomationId);

	useEffect(() => {
		if (selectedAutomationId !== undefined && selectedRow === undefined) {
			setSelectedAutomationId(undefined);
		}
	}, [selectedAutomationId, selectedRow]);

	const canCreate = automationsAvailable && bots.length > 0;

	return (
		<div className={styles.pageRoot}>
			<div className={styles.pageHeader}>
				<div className={styles.pageHeaderMain}>
					<Heading level={2} size={4}>
						{t("automations")}
					</Heading>
					{automations.length > 0 && <span className={styles.navBadgeNeutral}>{automations.length}</span>}
				</div>
				{canCreate && (
					<Button
						data-bots-add-routine=""
						density="compact"
						hierarchy="primary"
						iconStart={<AddIcon />}
						onClick={() => setCreateOpen(true)}
					>
						{t("addRoutineButton")}
					</Button>
				)}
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
					{canCreate && (
						<EmptyState.Actions>
							<Button
								data-bots-add-routine=""
								density="compact"
								hierarchy="primary"
								iconStart={<AddIcon />}
								onClick={() => setCreateOpen(true)}
							>
								{t("addRoutineButton")}
							</Button>
						</EmptyState.Actions>
					)}
				</EmptyState.Root>
			) : (
				<div className={styles.workList}>
					{automations.map((row) => {
						const bot = botsBySession.get(row.parent as SessionId);
						const status = formatAutomationPhase(row.summary, t);
						return (
							<button
								className={styles.workRow}
								data-bots-automation-row={row.row}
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
									<Text className={styles.workRowMeta}>{bot ? `${bot.name} · ${status}` : status}</Text>
								</div>
							</button>
						);
					})}
				</div>
			)}

			{selectedRow !== undefined && (
				<AutomationDetailSheet automation={selectedRow} onClose={() => setSelectedAutomationId(undefined)} />
			)}
			{createOpen && <RoutineFormSheet bots={bots} onClose={() => setCreateOpen(false)} />}
		</div>
	);
}
