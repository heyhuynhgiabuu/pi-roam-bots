import {
	arr,
	bool,
	defineSummary,
	editor,
	type IdOf,
	int,
	type KindName,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelChoiceOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The Bots app id (`work.bots.app`). */
export const BotsApp = botsPlugin.app("app");

export const MAX_MEMORY_BYTES = 16_384;
export const MAX_INLINE_MEMORY_BYTES = 4_096;

export const MAX_BOT_MEMORY_NOTES = 50;
export const MAX_PERSON_MEMORY_NOTES = 30;
export const MAX_MEMORY_NOTE_CHARS = 240;
export const MAX_MEMORY_PROMPT_BYTES = 4_096;
export const MAX_PERSONAL_PROMPT_BYTES = 2_048;

/**
 * Per-person tri-state pin mark on a BotProfileKind row:
 * 1 = pinned, 0 = unset (inherits legacy shared pin), -1 = explicitly unpinned by this person.
 */
export const BotPinned = botsPlugin.mark("pinned", int({ min: -1, max: 1 }), 0);

export const BotProfileSummary = defineSummary({
	version: 1,
	schema: obj({
		shape: str(),
		color: str(),
		expression: str(),
		role: str(),
		pinned: int(),
	}),
	fields: ["pinned"],
});

export type BotProfileSummary = Static<typeof BotProfileSummary.schema>;

export const BotProfileUpdate = obj({
	shape: opt(str({ max: 32 })),
	color: opt(str({ max: 32 })),
	expression: opt(str({ max: 32 })),
	role: opt(str({ max: 160 })),
	pinned: opt(bool()),
});

export type BotProfileUpdate = Static<typeof BotProfileUpdate>;

/** Metadata turning any SessionWorkspace into a Bot with a Bloub mascot, role, and legacy pin state. */
export const BotProfileKind = botsPlugin.thing("profile", {
	version: 1,
	make: { atLeast: editor },
	state: {
		shape: str(),
		color: str(),
		expression: str(),
		role: str(),
		pinned: bool(),
	},
	methods: {
		update: method(BotProfileUpdate, nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["shape", "color", "expression", "role", "pinned"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "update"],
			atLeast: editor,
		},
	},
	input: BotProfileUpdate,
	summary: BotProfileSummary,
});

export type BotProfileId = IdOf<typeof BotProfileKind>;
export const BotProfileId = str<BotProfileId>();

export const CreateBotInput = obj({
	name: str({ min: 1, max: 80 }),
	role: opt(str({ max: 160 })),
	persona: opt(str({ max: 20_000 })),
	shape: opt(str({ max: 32 })),
	color: opt(str({ max: 32 })),
	expression: opt(str({ max: 32 })),
	machine: opt(MachineId),
	folder: opt(str({ max: 1_024 })),
	pinned: opt(bool()),
	targetWorkspace: opt(WorkspaceId),
	isolateBrain: opt(bool()),
	voiceId: opt(str({ max: 80 })),
	model: opt(ModelChoiceOrNull),
});

export type CreateBotInput = Static<typeof CreateBotInput>;

export const AttachProfileInput = obj({
	session: WorkspaceId,
	role: opt(str({ max: 160 })),
	shape: opt(str({ max: 32 })),
	color: opt(str({ max: 32 })),
	expression: opt(str({ max: 32 })),
	pinned: opt(bool()),
});

export type AttachProfileInput = Static<typeof AttachProfileInput>;

export const SavePersonaInput = obj({
	session: WorkspaceId,
	text: str({ max: 20_000 }),
});

export const DuplicateBotInput = obj({
	session: WorkspaceId,
	name: opt(str({ min: 1, max: 80 })),
	targetWorkspace: opt(WorkspaceId),
});

/** Person-only helper for creating, promoting, duplicating bots, and saving Persona instructions. */
export const BotCreator = botsPlugin.remote("creator", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {},
	methods: {
		createBot: method(CreateBotInput, obj({ session: SessionId, profile: BotProfileId })),
		attachProfile: method(AttachProfileInput, obj({ profile: BotProfileId })),
		savePersona: method(SavePersonaInput, nul()),
		duplicateBot: method(DuplicateBotInput, obj({ session: SessionId, profile: BotProfileId })),
	},
});

/** Cross-device synced voice choice per bot session (replaces localStorage-only voice selection). */
export const BotVoice = botsPlugin.remote("voice-choice", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ canEdit: bool() }),
	state: {
		voiceId: str(),
		canEdit: bool(),
	},
	methods: {
		set: method(obj({ voiceId: str({ max: 80 }) }), nul()),
	},
});

export const MemoryNote = obj({
	id: str(),
	text: str(),
	createdAt: int(),
	byName: str(),
	until: opt(str()),
});

export type MemoryNote = Static<typeof MemoryNote>;

export const PersonNote = obj({
	id: str(),
	text: str(),
	createdAt: int(),
});

export type PersonNote = Static<typeof PersonNote>;

export const BotPromptBundle = obj({
	botNotes: arr(MemoryNote),
	personalNotes: arr(PersonNote),
	isShared: bool(),
	botName: str(),
});

export type BotPromptBundle = Static<typeof BotPromptBundle>;

/**
 * Consumer-grade structured memory notes per bot (SQLite-backed, works on both Mac and sandboxed Gondolin bots).
 * Admitted to persons with access to the session AND to the session's own worker.
 */
export const BotMemoryNotes = botsPlugin.remote("memory-notes", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({
		canEdit: bool(),
		isWorker: bool(),
		person: opt(PersonId),
	}),
	state: {
		notes: arr(MemoryNote),
		usePersonalProfile: bool(),
		canEdit: bool(),
	},
	methods: {
		add: method(
			obj({
				text: str({ min: 1, max: MAX_MEMORY_NOTE_CHARS }),
				until: opt(str({ max: 16 })),
			}),
			MemoryNote,
		),
		forget: method(
			obj({
				id: opt(str({ max: 80 })),
				match: opt(str({ min: 3, max: 160 })),
			}),
			obj({
				removed: int(),
				ambiguous: opt(arr(obj({ id: str(), text: str() }))),
			}),
		),
		setUsePersonalProfile: method(obj({ enabled: bool() }), nul()),
		status: method(obj({}), obj({ isShared: bool(), usePersonalProfile: bool(), personalProfileActive: bool() })),
		promptBundle: method(obj({}), BotPromptBundle),
	},
});

/** Per-person profile notes ("What bots know about me") injected ONLY into single-person private bots. */
export const PersonMemoryNotes = botsPlugin.remote("person-memory", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		notes: arr(PersonNote),
	},
	methods: {
		add: method(obj({ text: str({ min: 1, max: MAX_MEMORY_NOTE_CHARS }) }), PersonNote),
		remove: method(obj({ id: str({ min: 1, max: 80 }) }), obj({ removed: int() })),
	},
});

export const BotMemoryRead = union([
	obj({
		available: lit(true),
		content: str(),
		bytes: int(),
		maxInlineBytes: int(),
		path: str(),
	}),
	obj({
		available: lit(false),
		reason: oneOf("remote-machine", "no-folder"),
	}),
]);

export type BotMemoryRead = Static<typeof BotMemoryRead>;

/** Legacy confined person-only reader/writer for a ThisDevice bot's `<folder>/.pi/MEMORY.md`. */
export const BotMemory = botsPlugin.remote("memory", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {},
	methods: {
		read: method(obj({ session: WorkspaceId }), BotMemoryRead),
		write: method(
			obj({ session: WorkspaceId, content: str({ max: MAX_MEMORY_BYTES }) }),
			obj({ bytes: int(), maxInlineBytes: int() }),
		),
	},
});

export const AllBots = botsPlugin.selection("all-bots", {
	kinds: [BotProfileKind],
	depth: "everything",
	sort: [
		{ by: "mark", mark: BotPinned.name, dir: "desc" },
		{ by: "summary", field: "pinned", dir: "desc" },
		{ by: "name", dir: "asc" },
	],
});

export const AllSessions = botsPlugin.selection("all-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const AUTOMATION_KIND = "badlogic.automation.schedule" as KindName;

export const AllAutomations = botsPlugin.selection("all-automations", {
	kinds: [{ name: AUTOMATION_KIND }],
	depth: "everything",
	sort: [
		{ by: "summary", field: "rank", dir: "asc" },
		{ by: "summary", field: "nextAt", dir: "asc" },
		{ by: "name", dir: "asc" },
	],
});

export const VoiceLanguage = str({ min: 2, max: 20, pattern: "^(auto|[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3})$" });

/**
 * Per-hold voice mode switch on a session's worker: while at least one caller holds it ON,
 * the conversation prompt includes concise spoken-style instructions. Automatically clears
 * on disconnect or tab close when the Chord hold ends.
 */
export const VoiceMode = botsPlugin.remote(
	"voice-mode",
	{
		version: 1,
		params: { session: SessionId, conversation: ConversationKey },
		hostAddress: ({ session }) => Session({ session }),
		admission: obj({}),
		state: { on: bool() },
		methods: {
			set: method(obj({ on: bool(), language: opt(VoiceLanguage) }), nul()),
		},
		ticks: {
			read: { gives: ["on"] },
			send: { gives: ["on", "set"] },
		},
	},
	// Never linger page holds (default 30s) so stopping Realtime Voice clears VOICE_PROMPT immediately.
	{ linger: false },
);

export const VOICE_STATUS_PATH = botsPlugin.route("voice/status");
export const VOICE_TTS_PATH = botsPlugin.route("voice/tts");
export const VOICE_STT_PATH = botsPlugin.route("voice/stt");
