import { Button, Input, Text, TextArea } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, SheetFrame, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { ExpressionId, ShapeId } from "@meowsora/bloub-core";
import { useState } from "react";
import { DEFAULT_BOT_COLOR, DEFAULT_BOT_EXPRESSION, DEFAULT_BOT_SHAPE } from "../bot-status.ts";
import { BOT_TEMPLATES, type BotTemplate } from "../bot-templates.ts";
import { BotCreator } from "../contract.ts";
import { messages } from "../messages.ts";
import { AvatarPicker } from "./avatar-picker.tsx";
import { BotMascot } from "./bot-mascot.tsx";
import type { BotSpace } from "./bots-data.ts";
import styles from "./bots.module.css";

export type BotFormProps =
	| {
			readonly mode: "create";
			readonly defaultWorkspace: WorkspaceId | undefined;
			readonly writableSpaces: readonly BotSpace[];
			readonly developerMode: boolean;
			readonly initialTemplate?: BotTemplate;
			readonly onClose: () => void;
			readonly onCreated: (session: SessionId) => void;
	  }
	| {
			readonly mode: "promote";
			readonly defaultWorkspace: WorkspaceId | undefined;
			readonly writableSpaces: readonly BotSpace[];
			readonly developerMode: boolean;
			readonly session: WorkspaceId;
			readonly sessionName: string;
			readonly onClose: () => void;
			readonly onPromoted: (session: SessionId) => void;
	  };

function MachineSelect({
	workspace,
	label,
	defaultLabel,
	value,
	onChange,
}: {
	readonly workspace: WorkspaceId;
	readonly label: string;
	readonly defaultLabel: string;
	readonly value: MachineId | "";
	readonly onChange: (next: MachineId | "") => void;
}) {
	const machines = useMachines(workspace);
	if (machines.kind !== "ready" || machines.rows.length === 0) return null;
	return (
		<label className={styles.field}>
			<span className={styles.fieldLabel}>{label}</span>
			<select
				className={styles.select}
				onChange={(event) => onChange(event.target.value as MachineId | "")}
				value={value}
			>
				<option value="">{defaultLabel}</option>
				{machines.rows.map((row) => (
					<option key={row.machine} value={row.machine}>
						{row.name}
					</option>
				))}
			</select>
		</label>
	);
}

function NewBotModelField({
	workspace,
	label,
	value,
	onChange,
}: {
	readonly workspace: WorkspaceId;
	readonly label: string;
	readonly value: ModelChoice | null;
	readonly onChange: (next: ModelChoice | null) => void;
}) {
	const modelsHold = useSessionModels(workspace, "new");
	if (modelsHold.kind !== "ready" || !modelsHold.rows.some((row) => row.models.length > 0)) return null;
	return (
		<div className={styles.field} data-bots-form-model="">
			<span className={styles.fieldLabel}>{label}</span>
			<div className={styles.modelPickerWrap}>
				<ModelPicker
					models={modelsHold.rows}
					onChange={onChange}
					onNone={() => onChange(null)}
					value={value}
					variant="field"
				/>
			</div>
		</div>
	);
}

export function BotFormSheet(props: BotFormProps) {
	const { t } = useMessages(messages);
	const tpl = props.mode === "create" ? props.initialTemplate : undefined;
	const initial =
		tpl !== undefined
			? { shape: tpl.shape, color: tpl.color, expression: tpl.expression }
			: { shape: DEFAULT_BOT_SHAPE, color: DEFAULT_BOT_COLOR, expression: DEFAULT_BOT_EXPRESSION };

	const [templateId, setTemplateId] = useState<string>(tpl?.id ?? "blank");
	const [name, setName] = useState(props.mode === "promote" ? props.sessionName : (tpl?.name ?? ""));
	const [role, setRole] = useState(tpl?.role ?? "");
	const [persona, setPersona] = useState(tpl?.persona ?? "");
	const [shape, setShape] = useState<ShapeId>(initial.shape);
	const [color, setColor] = useState<string>(initial.color);
	const [expression, setExpression] = useState<ExpressionId>(initial.expression);
	const [targetWorkspace, setTargetWorkspace] = useState<WorkspaceId | "">(props.defaultWorkspace ?? "");
	const [model, setModel] = useState<ModelChoice | null>(null);
	const [isolateBrain, setIsolateBrain] = useState<boolean>(!props.developerMode || tpl?.consumer === true);
	const [machine, setMachine] = useState<MachineId | "">("");
	const [folder, setFolder] = useState("");
	const [showAdvanced, setShowAdvanced] = useState(false);
	const [showLook, setShowLook] = useState(false);
	const [showPersonality, setShowPersonality] = useState(false);
	const [validationError, setValidationError] = useState<string>();

	const creatorHold = useHeld(BotCreator, {}, []);
	const action = useAction();
	const canSubmit = creatorHold.kind === "ready";

	const visibleTemplates = props.developerMode
		? BOT_TEMPLATES
		: BOT_TEMPLATES.filter((item) => item.consumer || item.id === "web-scout");

	const applyTemplate = (next: BotTemplate | undefined) => {
		if (next === undefined) {
			setTemplateId("blank");
			setName("");
			setRole("");
			setPersona("");
			setShape(DEFAULT_BOT_SHAPE);
			setColor(DEFAULT_BOT_COLOR);
			setExpression(DEFAULT_BOT_EXPRESSION);
			setIsolateBrain(!props.developerMode);
			return;
		}
		setTemplateId(next.id);
		setName(next.name);
		setRole(next.role);
		setPersona(next.persona);
		setShape(next.shape);
		setColor(next.color);
		setExpression(next.expression);
		setIsolateBrain(!props.developerMode || next.consumer);
	};

	const title = props.mode === "promote" ? t("promoteToBot") : t("newBot");

	const submit = async () => {
		setValidationError(undefined);
		if (props.mode === "create" && name.trim().length === 0) {
			setValidationError(t("nameRequired"));
			return;
		}
		if (creatorHold.kind !== "ready") return;
		if (props.mode === "promote") {
			const result = await action.run((ctx) =>
				creatorHold.held.plain.attachProfile(
					{ session: props.session, shape, color, expression, role: role.trim() },
					ctx,
				),
			);
			if (result.kind === "done") {
				props.onPromoted(props.session as SessionId);
				props.onClose();
			}
			return;
		}
		const chosenTarget = targetWorkspace !== "" ? targetWorkspace : props.defaultWorkspace;
		const chosenMachine = props.developerMode && machine !== "" ? machine : undefined;
		const cleanFolder = props.developerMode ? folder.trim() : "";
		const result = await action.run((ctx) =>
			creatorHold.held.plain.createBot(
				{
					name: name.trim(),
					role: role.trim(),
					persona: persona.trim(),
					shape,
					color,
					expression,
					isolateBrain,
					...(chosenTarget === undefined ? {} : { targetWorkspace: chosenTarget }),
					...(model === null ? {} : { model }),
					...(chosenMachine === undefined ? {} : { machine: chosenMachine }),
					...(cleanFolder.length === 0 ? {} : { folder: cleanFolder }),
				},
				ctx,
			),
		);
		if (result.kind === "done") {
			props.onCreated(result.value.session);
			props.onClose();
		}
	};

	const previewAvatar = { shape, color, expression };
	const effectiveSpace = targetWorkspace !== "" ? targetWorkspace : props.defaultWorkspace;

	return (
		<SheetFrame onClose={props.onClose} title={title}>
			<div className={styles.formRoot}>
				{props.mode === "create" && (
					<div className={styles.field}>
						<span className={styles.fieldLabel}>{t("templatesLabel")}</span>
						<div className={styles.chipGrid}>
							<button
								aria-pressed={templateId === "blank"}
								className={templateId === "blank" ? styles.pickerChipActive : styles.pickerChip}
								onClick={() => applyTemplate(undefined)}
								type="button"
							>
								{t("blankBot")}
							</button>
							{visibleTemplates.map((item) => (
								<button
									aria-pressed={templateId === item.id}
									className={templateId === item.id ? styles.pickerChipActive : styles.pickerChip}
									key={item.id}
									onClick={() => applyTemplate(item)}
									type="button"
								>
									{item.name}
								</button>
							))}
						</div>
					</div>
				)}

				<div className={styles.formPreview}>
					<BotMascot activeHeader avatar={previewAvatar} label={name || title} size={68} />
					<div className={styles.formPreviewText}>
						<Text className={styles.formPreviewName}>{name.trim() || t("newBot")}</Text>
						{role.trim().length > 0 && <Text className={styles.formPreviewRole}>{role.trim()}</Text>}
					</div>
				</div>

				{props.mode === "create" && props.writableSpaces.length > 1 && (
					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t("spaceLabel")}</span>
						<select
							className={styles.select}
							onChange={(event) => {
								setTargetWorkspace(event.target.value as WorkspaceId);
								setModel(null);
							}}
							value={effectiveSpace ?? ""}
						>
							{props.writableSpaces.map((space) => (
								<option key={space.workspace} value={space.workspace}>
									{space.name}
								</option>
							))}
						</select>
					</label>
				)}

				{props.mode === "create" && (
					<label className={styles.field}>
						<span className={styles.fieldLabel}>{t("nameLabel")}</span>
						<Input
							onValueChange={(value) => setName(value)}
							placeholder={t("namePlaceholder")}
							value={name}
						/>
					</label>
				)}

				<label className={styles.field}>
					<span className={styles.fieldLabel}>{t("roleLabel")}</span>
					<Input
						onValueChange={(value) => setRole(value)}
						placeholder={t("rolePlaceholder")}
						value={role}
					/>
				</label>

				{props.mode === "create" && effectiveSpace !== undefined && (
					<NewBotModelField label={t("modelLabel")} onChange={setModel} value={model} workspace={effectiveSpace} />
				)}

				{props.mode === "create" &&
					(props.developerMode ? (
						<label className={styles.field}>
							<span className={styles.fieldLabel}>{t("personaLabel")}</span>
							<TextArea
								onValueChange={(value) => setPersona(value)}
								placeholder={t("personaPlaceholder")}
								rows={4}
								value={persona}
							/>
						</label>
					) : (
						<div className={styles.advancedBlock}>
							<button
								aria-expanded={showPersonality}
								className={styles.advancedToggle}
								data-bots-toggle-personality=""
								onClick={() => setShowPersonality((open) => !open)}
								type="button"
							>
								{t("customizePersonality")}
							</button>
							{showPersonality && (
								<label className={styles.field}>
									<span className={styles.fieldLabel}>{t("personaLabel")}</span>
									<TextArea
										onValueChange={(value) => setPersona(value)}
										placeholder={t("personaPlaceholder")}
										rows={4}
										value={persona}
									/>
								</label>
							)}
						</div>
					))}

				{props.developerMode ? (
					<AvatarPicker
						color={color}
						expression={expression}
						onColor={setColor}
						onExpression={setExpression}
						onShape={setShape}
						shape={shape}
					/>
				) : (
					<div className={styles.advancedBlock}>
						<button
							aria-expanded={showLook}
							className={styles.advancedToggle}
							data-bots-toggle-look=""
							onClick={() => setShowLook((open) => !open)}
							type="button"
						>
							{t("customizeLook")}
						</button>
						{showLook && (
							<AvatarPicker
								color={color}
								expression={expression}
								onColor={setColor}
								onExpression={setExpression}
								onShape={setShape}
								shape={shape}
							/>
						)}
					</div>
				)}

				{props.mode === "create" && props.developerMode && (
					<div className={styles.advancedBlock}>
						<button
							aria-expanded={showAdvanced}
							className={styles.advancedToggle}
							onClick={() => setShowAdvanced((open) => !open)}
							type="button"
						>
							{t("advancedOptions")}
						</button>
						{showAdvanced && (
							<div className={styles.advancedFields}>
								<label className={styles.checkboxRow}>
									<input
										checked={isolateBrain}
										onChange={(event) => setIsolateBrain(event.target.checked)}
										type="checkbox"
									/>
									<span>{t("cleanBrainLabel")}</span>
								</label>

								{effectiveSpace !== undefined && (
									<MachineSelect
										defaultLabel={t("machineDefault")}
										label={t("machineLabel")}
										onChange={setMachine}
										value={machine}
										workspace={effectiveSpace}
									/>
								)}

								<label className={styles.field}>
									<span className={styles.fieldLabel}>{t("folderLabel")}</span>
									<Input
										onValueChange={(value) => setFolder(value)}
										placeholder={t("folderPlaceholder")}
										value={folder}
									/>
								</label>
							</div>
						)}
					</div>
				)}

				{validationError !== undefined && <ErrorLine text={validationError} />}
				{action.error !== undefined && <ErrorLine text={action.error} />}

				<div className={styles.formActions}>
					<Button disabled={action.pending} onClick={props.onClose}>
						{t("cancel")}
					</Button>
					<Button
						disabled={action.pending || !canSubmit}
						hierarchy="primary"
						onClick={() => void submit()}
						pending={action.pending}
					>
						{props.mode === "promote" ? t("promoteToBot") : t("create")}
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}
