import { Button, Input, SegmentedControl, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { CloseIcon, ErrorLine, useAction, useHeld, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { MAX_MEMORY_NOTE_CHARS, PersonMemoryNotes } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";
import {
	CHAT_TEXT_SIZES,
	type ChatTextSize,
	parseChatTextSize,
	useChatTextSize,
	useDeveloperMode,
} from "./consumer-prefs.ts";

const NOTES_READ = ["notes"] as const;
const PI_INFO = ["info"] as const;

/**
 * Global "Settings -> My profile" section where each person (Husband or Wife) manages
 * their own private "What bots know about me" notes (injected ONLY into their private bots).
 */
export function ProfileSettingsSection() {
	const { t } = useMessages(messages);
	const hold = useHeld(PersonMemoryNotes, {}, NOTES_READ);
	const piHold = useWorkspace(PI_WORKSPACE, PI_INFO);
	const hasPiRoot = piHold.kind === "ready" && piHold.held.data.info.present === true;
	const { developerMode, canToggle, setDeveloperMode } = useDeveloperMode(hasPiRoot);
	const { chatTextSize, setChatTextSize } = useChatTextSize();
	const action = useAction();
	const [draft, setDraft] = useState("");

	const notes = hold.kind === "ready" ? hold.held.data.notes : [];

	const addNote = async () => {
		const text = draft.trim();
		if (text.length === 0 || hold.kind !== "ready") return;
		const res = await action.run((ctx) => hold.held.plain.add({ text }, ctx));
		if (res.kind === "done") setDraft("");
	};

	const removeNote = async (id: string) => {
		if (hold.kind !== "ready") return;
		await action.run((ctx) => hold.held.plain.remove({ id }, ctx));
	};

	return (
		<div className={styles.profileSettingsPane} data-bots-profile-settings="">
			<Text className={styles.panelHint}>{t("profileSectionIntro")}</Text>

			<form
				className={styles.memoryAddRow}
				onSubmit={(event) => {
					event.preventDefault();
					void addNote();
				}}
			>
				<Input
					maxLength={MAX_MEMORY_NOTE_CHARS}
					onValueChange={setDraft}
					placeholder={t("profileAddPlaceholder")}
					value={draft}
				/>
				<Button
					density="compact"
					disabled={action.pending || hold.kind !== "ready" || draft.trim().length === 0}
					hierarchy="primary"
					pending={action.pending}
					type="submit"
				>
					{t("add")}
				</Button>
			</form>

			{action.error !== undefined && <ErrorLine text={action.error} />}

			{notes.length === 0 ? (
				<Text className={styles.panelHint}>{t("profileEmpty")}</Text>
			) : (
				<ul className={styles.memoryList}>
					{notes.map((note) => (
						<li className={styles.memoryChip} key={note.id}>
							<span className={styles.memoryChipText}>{note.text}</span>
							<button
								aria-label={t("profileRemoveNote")}
								className={styles.memoryRemoveBtn}
								disabled={action.pending}
								onClick={() => void removeNote(note.id)}
								title={t("profileRemoveNote")}
								type="button"
							>
								<CloseIcon />
							</button>
						</li>
					))}
				</ul>
			)}

			<div className={styles.textSizeCard} data-bots-chat-text-size-setting="">
				<span className={styles.textSizeLabel}>{t("chatTextSizeLabel")}</span>
				<SegmentedControl.Root<`${ChatTextSize}`>
					aria-label={t("chatTextSizeLabel")}
					density="compact"
					onValueChange={([next]) => {
						if (next !== undefined) setChatTextSize(parseChatTextSize(next));
					}}
					value={[`${chatTextSize}`]}
				>
					{CHAT_TEXT_SIZES.map((size) => (
						<SegmentedControl.Item
							aria-label={t("chatTextSizeOptionAria", size)}
							data-bots-chat-text-size-option={size}
							key={size}
							value={`${size}`}
						>
							{`${size}px`}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
			</div>

			{canToggle && (
				<div className={styles.devModeCard}>
					<label className={styles.checkboxRow}>
						<input
							checked={developerMode}
							onChange={(event) => setDeveloperMode(event.target.checked)}
							type="checkbox"
						/>
						<span>{t("devModeLabel")}</span>
					</label>
					<Text className={styles.panelHint}>{t("devModeHint")}</Text>
				</div>
			)}
		</div>
	);
}
