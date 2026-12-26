import { Text } from "@earendil-works/elanor-react";
import { CloseIcon, SheetFrame, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import { CallTimer } from "./voice-dock.tsx";
import type { CallSummary } from "./voice-engine.ts";
import { CopyGlyph } from "./voice-icons.tsx";

export function VoiceTranscriptPanel({
	summary,
	callActive,
	botName,
	narrow,
	onClose,
}: {
	readonly summary: CallSummary;
	readonly callActive: boolean;
	readonly botName: string;
	readonly narrow: boolean;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const mountedRef = useRef(true);
	const listEndRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (copiedTimerRef.current !== null) {
				clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
		};
	}, []);

	const lastTextLen = summary.entries.at(-1)?.text.length ?? 0;
	useEffect(() => {
		if (summary.entries.length > 0) {
			listEndRef.current?.scrollIntoView({ block: "end" });
		}
	}, [summary.entries.length, lastTextLen]);

	const handleCopy = () => {
		const lines = summary.entries.map((entry) => {
			const who = entry.role === "user" ? "You" : botName;
			return `${who}: ${entry.text}`;
		});
		if (typeof navigator !== "undefined" && navigator.clipboard?.writeText !== undefined) {
			void navigator.clipboard
				.writeText(lines.join("\n\n"))
				.then(() => {
					if (!mountedRef.current) return;
					if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
					setCopied(true);
					copiedTimerRef.current = setTimeout(() => {
						copiedTimerRef.current = null;
						if (mountedRef.current) setCopied(false);
					}, 1800);
				})
				.catch(() => {});
		}
	};

	const body = (
		<div className={styles.transcriptBody} data-bots-voice-transcript="">
			<div className={styles.transcriptMetaRow}>
				<CallTimer
					active={callActive}
					fallbackDurationSec={summary.durationSec}
					startedAt={summary.startedAt}
				/>
				{summary.entries.length > 0 && (
					<button className={styles.voicePreviewLink} onClick={handleCopy} type="button">
						<CopyGlyph />
						<span>{copied ? t("voiceTranscriptCopied") : t("voiceTranscriptCopy")}</span>
					</button>
				)}
			</div>

			{summary.entries.length === 0 ? (
				<Text className={styles.panelHint}>{t("voiceTranscriptEmpty")}</Text>
			) : (
				<div className={styles.transcriptList}>
					{summary.entries.map((entry) => {
						const timeLabel = new Date(entry.at).toLocaleTimeString([], {
							hour: "2-digit",
							minute: "2-digit",
						});
						return (
							<div
								className={
									entry.role === "user" ? styles.transcriptRowUser : styles.transcriptRowBot
								}
								key={entry.id}
							>
								<div
									className={
										entry.role === "user"
											? styles.transcriptBubbleUser
											: styles.transcriptBubbleBot
									}
								>
									{entry.text}
								</div>
								<span className={styles.transcriptTime}>{timeLabel}</span>
							</div>
						);
					})}
					<div ref={listEndRef} />
				</div>
			)}
		</div>
	);

	if (narrow) {
		return (
			<SheetFrame onClose={onClose} title={t("voiceTranscriptTitle")}>
				{body}
			</SheetFrame>
		);
	}

	return (
		<aside aria-label={t("voiceTranscriptTitle")} className={styles.botPanel}>
			<div className={styles.botPanelHeader}>
				<span className={styles.botPanelTitle}>{t("voiceTranscriptTitle")}</span>
				<button aria-label={t("close")} className={styles.iconBtn} onClick={onClose} type="button">
					<CloseIcon />
				</button>
			</div>
			{body}
		</aside>
	);
}
