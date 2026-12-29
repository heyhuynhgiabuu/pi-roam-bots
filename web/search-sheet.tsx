import { Input, Text } from "@earendil-works/elanor-react";
import { QUERY_MAX, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type SearchHit, SessionSearch } from "@earendil-works/pi-roam/v1/search";
import {
	ChatBubbleIcon,
	ErrorLine,
	SheetFrame,
	useAction,
	useHeld,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { formatBotStatusSubtitle, formatRelativeTime } from "../bot-status.ts";
import { messages } from "../messages.ts";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotsData } from "./bots-data.ts";
import styles from "./bots.module.css";
import { filterSearchHits, matchBotsLocally } from "./search-filter.ts";

const NO_READ = [] as const;
const PARAMS = {};
const SEARCH_LIMIT = 100;
const DEBOUNCE_MS = 250;

export function SearchSheet({
	data,
	developerMode,
	onClose,
	onSelectSession,
}: {
	readonly data: BotsData;
	readonly developerMode: boolean;
	readonly onClose: () => void;
	readonly onSelectSession: (session: SessionId) => void;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [query, setQuery] = useState("");
	const nowMs = Date.now();

	const trimmed = query.trim();
	const tooLong = trimmed.length > QUERY_MAX;
	const activeQuery = tooLong ? "" : trimmed;

	const localBots = useMemo(() => matchBotsLocally(data.bots, activeQuery), [data.bots, activeQuery]);
	const otherChatsBySession = useMemo(
		() => new Map(data.otherChats.map((chat) => [chat.session, chat])),
		[data.otherChats],
	);
	const otherChatIds = useMemo(() => new Set(otherChatsBySession.keys()), [otherChatsBySession]);

	const hold = useHeld(SessionSearch, PARAMS, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const searchFn = held?.plain.search;
	const { overlap } = useAction(held);

	const request = useMemo(
		() => (activeQuery.length === 0 || searchFn === undefined ? undefined : { query: activeQuery, searchFn }),
		[activeQuery, searchFn],
	);

	const [serverResult, setServerResult] = useState<{
		readonly request: NonNullable<typeof request>;
		readonly kind: "ready" | "failed";
		readonly hits: readonly SearchHit[];
	}>();

	useEffect(() => {
		if (request === undefined) return;
		const abort = new AbortController();
		const timer = window.setTimeout(() => {
			void overlap((ctx) =>
				request.searchFn({ query: request.query, limit: SEARCH_LIMIT }, withAbortSignal(abort.signal, ctx)),
			).then((answer) => {
				if (abort.signal.aborted) return;
				setServerResult({
					request,
					kind: answer.kind === "done" ? "ready" : "failed",
					hits: answer.kind === "done" ? answer.value : [],
				});
			});
		}, DEBOUNCE_MS);
		return () => {
			window.clearTimeout(timer);
			abort.abort();
		};
	}, [request, overlap]);

	const serverStatus: "idle" | "loading" | "ready" | "failed" =
		activeQuery.length === 0
			? "idle"
			: hold.kind === "failed" || hold.kind === "unavailable"
				? "failed"
				: hold.kind === "loading" || request === undefined
					? "loading"
					: serverResult !== undefined && serverResult.request === request
						? serverResult.kind
						: "loading";

	const messageHits = useMemo(() => {
		if (serverStatus !== "ready" || serverResult === undefined) return [];
		return filterSearchHits(serverResult.hits, {
			developerMode,
			botsBySession: data.botsBySession,
			otherChatIds,
		});
	}, [serverStatus, serverResult, developerMode, data.botsBySession, otherChatIds]);

	const shownBots = activeQuery.length === 0 && !tooLong ? data.bots.slice(0, 8) : localBots;

	const pickSession = (session: SessionId) => {
		onClose();
		onSelectSession(session);
	};

	return (
		<SheetFrame onClose={onClose} title={t("searchTitle")}>
			<div className={styles.searchRoot} data-bots-search-sheet="">
				<Input
					autoFocus={!narrow}
					className={styles.searchInput}
					data-bots-search-input=""
					maxLength={QUERY_MAX}
					onValueChange={setQuery}
					placeholder={t("searchPlaceholder")}
					value={query}
				/>

				{tooLong && <ErrorLine text={t("searchTooLong", QUERY_MAX)} />}

				{shownBots.length > 0 && (
					<section className={styles.searchSection}>
						<Text className={styles.sectionTitle}>{t("searchBotsSection")}</Text>
						<div className={styles.workList}>
							{shownBots.map((bot) => (
								<button
									className={styles.workRow}
									data-bots-search-bot={bot.session}
									key={bot.session}
									onClick={() => pickSession(bot.session)}
									type="button"
								>
									<BotMascot avatar={bot.avatar} label={bot.name} size={28} status={bot.status.kind} />
									<div className={styles.workRowBody}>
										<div className={styles.workRowTitle}>{bot.name}</div>
										<Text className={styles.workRowMeta}>
											{bot.role || formatBotStatusSubtitle(bot.status, t)}
										</Text>
									</div>
								</button>
							))}
						</div>
					</section>
				)}

				{activeQuery.length > 0 && (
					<section className={styles.searchSection}>
						<Text className={styles.sectionTitle}>{t("searchMessagesSection")}</Text>
						{serverStatus === "loading" && <Text className={styles.panelHint}>{t("searchSearching")}</Text>}
						{serverStatus === "failed" && <ErrorLine text={t("searchFailed")} />}
						{messageHits.length > 0 && (
							<div className={styles.workList}>
								{messageHits.map((hit) => {
									const bot = data.botsBySession.get(hit.session);
									const other = otherChatsBySession.get(hit.session);
									const title = bot?.name ?? other?.name ?? hit.place.title;
									const rel = formatRelativeTime(hit.messageAt, nowMs, t);
									return (
										<button
											className={styles.workRow}
											data-bots-search-hit={hit.session}
											key={`${hit.session}:${hit.conversation}:${hit.entry}`}
											onClick={() => pickSession(hit.session)}
											type="button"
										>
											{bot !== undefined ? (
												<BotMascot avatar={bot.avatar} label={bot.name} size={28} status={bot.status.kind} />
											) : (
												<span className={styles.artifactIcon}>
													<ChatBubbleIcon />
												</span>
											)}
											<div className={styles.workRowBody}>
												<div className={styles.searchHitHead}>
													<span className={styles.workRowTitle}>{title}</span>
													<span className={styles.searchHitTime}>{rel}</span>
												</div>
												<Text className={styles.searchHitSnippet}>{hit.snippet}</Text>
											</div>
										</button>
									);
								})}
							</div>
						)}
					</section>
				)}

				{activeQuery.length > 0 &&
					localBots.length === 0 &&
					serverStatus === "ready" &&
					messageHits.length === 0 && (
						<Text className={styles.panelHint}>{t("searchEmpty")}</Text>
					)}
			</div>
		</SheetFrame>
	);
}
