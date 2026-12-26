import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { COLORS, type ExpressionId, SHAPES, type ShapeId } from "@meowsora/bloub-core";
import { messages } from "../messages.ts";
import styles from "./bots.module.css";

const PICKER_EXPRESSIONS: readonly ExpressionId[] = [
	"curious",
	"neutral",
	"happy",
	"attentive",
	"excited",
	"proud",
	"shy",
	"sleepy",
];

export function AvatarPicker({
	shape,
	color,
	expression,
	onShape,
	onColor,
	onExpression,
}: {
	readonly shape: ShapeId;
	readonly color: string;
	readonly expression: ExpressionId;
	readonly onShape: (next: ShapeId) => void;
	readonly onColor: (next: string) => void;
	readonly onExpression: (next: ExpressionId) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<div className={styles.field}>
				<span className={styles.fieldLabel}>{t("shapeLabel")}</span>
				<div className={styles.chipGrid}>
					{SHAPES.map((item) => (
						<button
							aria-pressed={shape === item.id}
							className={shape === item.id ? styles.pickerChipActive : styles.pickerChip}
							key={item.id}
							onClick={() => onShape(item.id)}
							type="button"
						>
							{item.id}
						</button>
					))}
				</div>
			</div>
			<div className={styles.field}>
				<span className={styles.fieldLabel}>{t("colorLabel")}</span>
				<div className={styles.chipGrid}>
					{COLORS.map((item) => (
						<button
							aria-pressed={color === item.id}
							className={color === item.id ? styles.pickerChipActive : styles.pickerChip}
							key={item.id}
							onClick={() => onColor(item.id)}
							type="button"
						>
							<svg aria-hidden="true" className={styles.colorSwatch} viewBox="0 0 10 10">
								<circle cx="5" cy="5" fill={item.hex} r="4.5" />
							</svg>
							<span>{item.id}</span>
						</button>
					))}
				</div>
			</div>
			<div className={styles.field}>
				<span className={styles.fieldLabel}>{t("expressionLabel")}</span>
				<div className={styles.chipGrid}>
					{PICKER_EXPRESSIONS.map((id) => (
						<button
							aria-pressed={expression === id}
							className={expression === id ? styles.pickerChipActive : styles.pickerChip}
							key={id}
							onClick={() => onExpression(id)}
							type="button"
						>
							{id}
						</button>
					))}
				</div>
			</div>
		</>
	);
}
