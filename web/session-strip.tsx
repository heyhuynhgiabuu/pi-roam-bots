import { IconButton, Tabs } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ChoiceRow,
	CloseIcon,
	ErrorLine,
	RowList,
	RowSheet,
	useKindIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type {
	SessionTab,
	SessionTabEntry,
	SessionTabPick,
	SessionTabs,
	SessionTabThings,
} from "@earendil-works/pi-roam/v1/web/coding";
import { type PaneId, PaneTabMenu } from "@earendil-works/pi-roam/v1/web/layout";
import { useLayoutEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { useBotsConsumerMode } from "./consumer-context.tsx";
import { filterSessionStripTabs, hasUnopenedThings } from "./session-strip-filter.ts";
import styles from "./session-strip.module.css";

function StripPicker({
	entries,
	things,
	make,
	onAdd,
}: {
	readonly entries: readonly SessionTabEntry[];
	readonly things: SessionTabThings;
	readonly make: (() => void) | undefined;
	readonly onAdd: (pick: SessionTabPick) => void;
}) {
	const { t } = useMessages(messages);
	const iconOf = useKindIcon();
	const [open, setOpen] = useState(false);
	const making = useRef(false);

	const ended = () => {
		setOpen(false);
		if (!making.current || make === undefined) return;
		making.current = false;
		make();
	};

	const choices = things.kind === "ready" ? things.rows : [];
	const unopened = hasUnopenedThings(things);

	return (
		<>
			<IconButton
				aria-haspopup="dialog"
				aria-label={t(unopened ? "stripAddViewUnopened" : "stripAddView")}
				data-coding-add=""
				onClick={() => setOpen(true)}
			>
				<AddIcon />
				{unopened ? <span aria-hidden="true" className={styles.unopened} data-coding-add-unopened="" /> : null}
			</IconButton>
			{open && (
				<RowSheet Icon={AddIcon} line={null} onClose={ended} title={t("add")}>
					{({ close }) => (
						<div className={styles.choices} data-coding-add-menu="">
							{(entries.length > 0 || choices.length > 0 || make !== undefined) && (
								<RowList>
									{entries.map(({ part, title, icon }) => (
										<ChoiceRow
											data={{ "data-coding-add-item": part }}
											Icon={icon}
											key={part}
											name={title}
											onChoose={() => {
												close();
												onAdd({ kind: "part", part });
											}}
										/>
									))}
									{choices.map(({ thing, name, kind }) => (
										<ChoiceRow
											data={{ "data-coding-add-thing": thing }}
											Icon={iconOf(kind)}
											key={thing}
											name={name}
											onChoose={() => {
												close();
												onAdd({ kind: "thing", thing });
											}}
										/>
									))}
									{make === undefined ? null : (
										<ChoiceRow
											data={{ "data-coding-add-new": "" }}
											Icon={AddIcon}
											name={t("stripNewThing")}
											onChoose={() => {
												making.current = true;
												close();
											}}
										/>
									)}
								</RowList>
							)}
							{things.kind === "failed" && <ErrorLine text={`${t("stripThingsFailed")} ${things.error}`} />}
						</div>
					)}
				</RowSheet>
			)}
		</>
	);
}

/**
 * Replaces `SessionStripView` globally:
 * - In `BotsApp` Consumer Mode (`!developerMode`): hides Terminals/Debug/Changes/Files & `New…`, returning `null`
 *   for clean zero-chrome chat when no widget or markdown document exists.
 * - In `CodingApp` & `developerMode`: renders the full faithful default strip.
 */
export function BotsSessionStripView({ tabs }: { readonly tabs: SessionTabs }) {
	const { t } = useMessages(messages);
	const consumer = useBotsConsumerMode();
	const { chat, views, entries, things, make, canAdd } = filterSessionStripTabs(tabs, consumer);
	const row = useTabScroll(views, tabs.shown, chat?.pane);

	if (chat === undefined || (views.length === 0 && !canAdd)) return null;

	const renderTab = (view: SessionTab) => (
		<span
			className={styles.stripTab}
			data-active={view.shown ? "" : undefined}
			data-coding-chip={view.pane}
			data-coding-pending={view.pending ? "" : undefined}
			key={view.pane}
		>
			<Tabs.Tab
				className={styles.tabButton}
				onClick={(event) => {
					if (view.shown) reveal(event.currentTarget.parentElement);
					else tabs.show(view.pane);
				}}
				onDoubleClick={() => tabs.keep(view.pane)}
				title={view.title}
				value={view.pane}
			>
				<span className={styles.tabTitle}>{view.title}</span>
				{view.unseen ? (
					<>
						<span className={styles.unseenLabel}>, {t("stripUnseen")}</span>
						<span aria-hidden="true" className={styles.unseen} data-coding-unseen={view.pane} />
					</>
				) : null}
			</Tabs.Tab>
			{view.shown && view.closable ? (
				<IconButton
					aria-label={t("stripCloseView", view.title)}
					className={styles.tabClose}
					data-coding-chip-close={view.pane}
					onClick={(event) => {
						if (event.detail > 1) tabs.keep(view.pane);
						else tabs.close([view.pane]);
					}}
				>
					<CloseIcon />
				</IconButton>
			) : null}
		</span>
	);

	const menuTabs = [chat, ...views];

	return (
		<div className={styles.strip} data-bots-strip-mode={consumer ? "consumer" : "full"} data-coding-strip="">
			<Tabs.List aria-label={t("stripViews")} className={styles.stripList}>
				{renderTab(chat)}
				<div className={styles.stripViews} data-coding-strip-views="" ref={row}>
					{views.map(renderTab)}
				</div>
			</Tabs.List>
			{canAdd ? <StripPicker entries={entries} make={make} onAdd={tabs.open} things={things} /> : null}
			<PaneTabMenu
				onClose={tabs.close}
				onShow={(pane) => {
					if (pane === tabs.shown) reveal(row.current?.querySelector("[data-active]") ?? null);
					else tabs.show(pane);
				}}
				shown={tabs.shown}
				tabs={menuTabs}
			/>
		</div>
	);
}

function useTabScroll(views: readonly SessionTab[], shown: PaneId, transcript: PaneId | undefined) {
	const row = useRef<HTMLDivElement>(null);
	const unseen = useRef<ReadonlySet<PaneId> | undefined>(undefined);
	const members = useMembers(views);
	// biome-ignore lint/correctness/useExhaustiveDependencies: scroll reveals follow tab membership and active pane; ResizeObserver handles title updates.
	useLayoutEffect(() => {
		const list = row.current;
		if (list === null) return;
		const previous = unseen.current;
		const now = new Set(views.flatMap((view) => (view.unseen ? [view.pane] : [])));
		unseen.current = now;
		const fresh =
			previous === undefined && shown !== transcript ? undefined : [...now].findLast((pane) => !previous?.has(pane));
		const active = list.querySelector("[data-active]");
		const target = fresh === undefined ? active : list.querySelector(`[data-coding-chip="${CSS.escape(fresh)}"]`);
		const mark = () => {
			const offset = Math.abs(list.scrollLeft);
			list.toggleAttribute("data-fade-start", offset > 1);
			list.toggleAttribute("data-fade-end", offset + list.clientWidth < list.scrollWidth - 1);
			if (active === null) return;
			const tab = active.getBoundingClientRect();
			const box = list.getBoundingClientRect();
			active.toggleAttribute("data-clipped", tab.left < box.left - 1 || tab.right > box.right + 1);
		};
		const resized = new ResizeObserver(() => {
			reveal(target);
			mark();
		});
		resized.observe(list);
		for (const tab of list.children) resized.observe(tab);
		list.addEventListener("scroll", mark, { passive: true });
		return () => {
			resized.disconnect();
			list.removeEventListener("scroll", mark);
		};
	}, [shown, members, transcript]);
	return row;
}

function useMembers(views: readonly SessionTab[]): readonly PaneId[] {
	const kept = useRef<readonly PaneId[]>([]);
	const now = kept.current;
	const same = now.length === views.length && views.every((view, index) => view.pane === now[index]);
	const members = same ? now : views.map((view) => view.pane);
	useLayoutEffect(() => {
		kept.current = members;
	});
	return members;
}

function reveal(tab: Element | null) {
	tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
