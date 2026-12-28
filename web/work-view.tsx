import { EmptyState, Heading, Text } from "@earendil-works/elanor-react";
import type { RequestId, SessionId } from "@earendil-works/pi-roam/v1";
import { CheckIcon, RequestSheet, useMessages, useMessageText, useRequest } from "@earendil-works/pi-roam/v1/web";
import { RequestBrowser } from "@earendil-works/pi-roam/v1/web/things";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotItem } from "./bots-data.ts";
import styles from "./bots.module.css";
import type { BotsInbox } from "./inbox-hook.ts";

function RequestDetailPane({
	requestId,
	fallbackTitle,
	onClose,
	onRefresh,
}: {
	readonly requestId: RequestId;
	readonly fallbackTitle: string;
	readonly onClose: () => void;
	readonly onRefresh: () => void;
}) {
	const state = useRequest(requestId, { onRefresh });
	const text = useMessageText();
	const title =
		state.title === undefined ? fallbackTitle : typeof state.title === "string" ? state.title : text(state.title);
	return (
		<RequestBrowser onClose={onClose} title={title}>
			<RequestSheet state={state} />
		</RequestBrowser>
	);
}

export function WorkView({
	inbox,
	botsBySession,
	selectedRequest,
	onSelectRequest,
}: {
	readonly inbox: BotsInbox;
	readonly botsBySession: ReadonlyMap<SessionId, BotItem>;
	readonly selectedRequest: RequestId | undefined;
	readonly onSelectRequest: (request: RequestId | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const activeId = selectedRequest;
	const select = onSelectRequest;

	return (
		<div className={styles.pageRoot}>
			<div className={styles.pageHeader}>
				<Heading level={2} size={4}>
					{t("work")}
				</Heading>
				{inbox.totalCount > 0 && (
					<span className={styles.navBadgeBlue}>
						{inbox.overflow ? `${inbox.totalCount}+` : inbox.totalCount}
					</span>
				)}
			</div>

			{inbox.allWaiting.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Illustration>
							<CheckIcon />
						</EmptyState.Illustration>
						<EmptyState.Copy>
							<EmptyState.Title level={3}>{t("allCaughtUpTitle")}</EmptyState.Title>
							<EmptyState.Description>{t("allCaughtUpBody")}</EmptyState.Description>
						</EmptyState.Copy>
					</EmptyState.Body>
				</EmptyState.Root>
			) : (
				<div className={styles.workList}>
					{inbox.allWaiting.map((req) => {
						const sessionId = (req.conversation?.session ?? req.workspace) as SessionId;
						const bot = botsBySession.get(sessionId);
						return (
							<button
								className={activeId === req.request ? styles.workRowActive : styles.workRow}
								key={req.request}
								onClick={() => select(req.request)}
								type="button"
							>
								{bot !== undefined && (
									<BotMascot avatar={bot.avatar} label={bot.name} size={28} status="needs-answer" />
								)}
								<div className={styles.workRowBody}>
									<div className={styles.workRowTitle}>
										{req.description ||
											(req.title === undefined
												? t("requestFallback")
												: typeof req.title === "string"
													? req.title
													: text(req.title))}
									</div>
									<Text className={styles.workRowMeta}>
										{bot?.name ?? req.place.replace(/^Root › /, "")}
									</Text>
								</div>
							</button>
						);
					})}
				</div>
			)}

			{activeId !== undefined && (
				<RequestDetailPane
					fallbackTitle={t("requestFallback")}
					onClose={() => select(undefined)}
					onRefresh={inbox.refresh}
					requestId={activeId}
				/>
			)}
		</div>
	);
}
