import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	AutoAwesomeIcon,
	PersonIcon,
	thingPage,
	type ThingSettingsProps,
} from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { normalizeAvatar } from "./bot-status.ts";
import { BotProfileKind, BotsApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { BotsAppView } from "./web/app.tsx";
import { BotMascot } from "./web/bot-mascot.tsx";
import styles from "./web/bots.module.css";
import { ComposerVoiceControls, ComposerVoiceStatus } from "./web/composer-voice.tsx";
import { BotsTile } from "./web/home-tile.tsx";
import { ProfileSettingsSection } from "./web/profile-settings.tsx";
import { botsRoute, SETTINGS } from "./web/route.ts";
import { MicGlyph } from "./web/voice-icons.tsx";
import { VoiceSettingsSection } from "./web/voice-settings.tsx";

const PROFILE_READ = ["shape", "color", "expression", "role", "pinned"] as const;

function BotProfileSettings({ held }: ThingSettingsProps<typeof BotProfileKind, typeof PROFILE_READ>) {
	const { shape, color, expression, role } = held.data;
	return (
		<div className={styles.formPreview}>
			<BotMascot avatar={normalizeAvatar({ shape, color, expression })} size={48} />
			<div className={styles.formPreviewText}>
				<div className={styles.formPreviewName}>{`${shape} · ${color} · ${expression}`}</div>
				{role.length > 0 && <div className={styles.formPreviewRole}>{role}</div>}
			</div>
		</div>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, BotProfileKind, {
		title: messages.message("profileKind"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		settings: { component: BotProfileSettings, read: PROFILE_READ },
	});
	appView(self, {
		id: BotsApp,
		title: messages.message("app"),
		icon: AutoAwesomeIcon,
		component: BotsAppView,
		route: botsRoute,
		settingsPiece: SETTINGS,
	});
	homePart(self, { slot: "tile", part: botsPlugin.id("tile"), component: BotsTile });
	composerPart(self, {
		slot: "controls",
		part: botsPlugin.id("voice-controls"),
		component: ComposerVoiceControls,
	});
	composerPart(self, {
		slot: "below",
		part: botsPlugin.id("voice-status"),
		component: ComposerVoiceStatus,
	});
	preferenceSection(self, {
		name: "profile",
		title: messages.message("profileSectionTitle"),
		icon: PersonIcon,
		component: ProfileSettingsSection,
	});
	preferenceSection(self, {
		name: "voice",
		title: messages.message("voiceMode"),
		icon: MicGlyph,
		component: VoiceSettingsSection,
	});
});
