import { idOf, type SessionId, type ThingListRow } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, useThing, type WholeHold } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { BotMemoryNotes } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";

const AGENT_LOCATION_READ = ["location"] as const;
const CAP_MEMORY_READ = ["usePersonalProfile"] as const;
const GONDOLIN_SANDBOX_KIND = "badlogic.gondolin.sandbox";

export function BotCapabilities({
	session,
	thingsHold,
	refreshTick = 0,
}: {
	readonly session: SessionId;
	readonly thingsHold: WholeHold<ThingListRow>;
	readonly refreshTick?: number;
}) {
	const { t } = useMessages(messages);
	const memoryHold = useHeld(BotMemoryNotes, { session }, CAP_MEMORY_READ);
	const memoryApi = memoryHold.kind === "ready" ? memoryHold.held.plain : undefined;
	const usePersonalProfile = memoryHold.kind === "ready" ? memoryHold.held.data.usePersonalProfile : undefined;
	const statusAction = useAction();
	const [privacyStatus, setPrivacyStatus] = useState<
		{ readonly isShared: boolean; readonly personalProfileActive: boolean } | undefined
	>(undefined);
	const [privacyFailed, setPrivacyFailed] = useState(false);

	useEffect(() => {
		if (memoryApi === undefined) return;
		let active = true;
		setPrivacyFailed(false);
		void statusAction.overlap((ctx) => memoryApi.status({}, ctx)).then((res) => {
			if (!active) return;
			if (res.kind === "done") {
				setPrivacyStatus({
					isShared: res.value.isShared,
					personalProfileActive: res.value.personalProfileActive,
				});
			} else if (res.kind === "failed") {
				setPrivacyFailed(true);
			}
		});
		return () => {
			active = false;
		};
	}, [memoryApi, session, usePersonalProfile, refreshTick, statusAction.overlap]);

	const agentRow = useMemo(() => {
		if (thingsHold.kind !== "ready") return undefined;
		return thingsHold.rows.findLast((row) => row.from === null && row.kind === AgentKind.name);
	}, [thingsHold]);

	const agentId = agentRow === undefined ? undefined : idOf(AgentKind, agentRow);
	const agentHold = useThing(AgentKind, session, agentId, AGENT_LOCATION_READ);

	let envValue: string;
	if (thingsHold.kind === "loading" || (agentId !== undefined && agentHold.kind === "loading")) {
		envValue = t("loading");
	} else if (
		thingsHold.kind !== "ready" ||
		(agentId !== undefined && (agentHold.kind === "failed" || agentHold.kind === "unavailable"))
	) {
		envValue = "—";
	} else if (agentHold.kind !== "ready" || agentHold.held.data.location === null) {
		envValue = t("capEnvNone");
	} else {
		const machineId = agentHold.held.data.location.machine;
		const machineRow = thingsHold.rows.find((row) => row.thing === machineId);
		if (machineRow?.kind === ThisDevice.name) {
			envValue = t("capEnvHost");
		} else if (machineRow?.kind === GONDOLIN_SANDBOX_KIND) {
			envValue = t("capEnvSandbox", machineRow.name);
		} else if (machineRow !== undefined) {
			envValue = machineRow.name;
		} else {
			envValue = t("capEnvOther");
		}
	}

	let privacyValue: string;
	if (privacyFailed || memoryHold.kind === "failed" || memoryHold.kind === "unavailable") {
		privacyValue = "—";
	} else if (privacyStatus !== undefined) {
		if (privacyStatus.isShared) {
			privacyValue = t("capPrivacyShared");
		} else if (privacyStatus.personalProfileActive) {
			privacyValue = t("capPrivacyPrivateWithProfile");
		} else {
			privacyValue = t("capPrivacyPrivateOnly");
		}
	} else {
		privacyValue = t("loading");
	}

	const artifactCount = useMemo(() => {
		if (thingsHold.kind !== "ready") return undefined;
		return thingsHold.rows.filter(
			(row) => row.from === null && (row.kind === WidgetKind.name || row.kind === DocumentKind.name),
		).length;
	}, [thingsHold]);

	const artifactsValue =
		thingsHold.kind === "loading"
			? t("loading")
			: artifactCount === undefined
				? "—"
				: artifactCount === 0
					? t("capArtifactsNone")
					: t("capArtifactsCount", artifactCount);

	return (
		<div className={styles.field} data-bots-capabilities="">
			<span className={styles.fieldLabel}>{t("capabilitiesTitle")}</span>
			<dl className={styles.capabilitiesCard}>
				<div className={styles.capabilityRow}>
					<dt className={styles.capabilityLabel}>{t("capEnvironment")}</dt>
					<dd className={styles.capabilityValue} data-bots-cap-env="">
						{envValue}
					</dd>
				</div>
				<div className={styles.capabilityRow}>
					<dt className={styles.capabilityLabel}>{t("capPrivacy")}</dt>
					<dd className={styles.capabilityValue} data-bots-cap-privacy="">
						{privacyValue}
					</dd>
				</div>
				<div className={styles.capabilityRow}>
					<dt className={styles.capabilityLabel}>{t("capArtifacts")}</dt>
					<dd className={styles.capabilityValue} data-bots-cap-artifacts="">
						{artifactsValue}
					</dd>
				</div>
			</dl>
		</div>
	);
}
