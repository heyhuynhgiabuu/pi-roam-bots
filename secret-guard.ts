// Pure heuristic secret detector adapted from pot's secret-guard.
// Refuses passwords, PINs/OTPs/CVVs, private keys, API keys/tokens, JWTs, URL credentials, Luhn card numbers,
// and long high-entropy tokens so neither the bot nor accidental UI pastes persist secrets into memory.
// Ordinary household facts (phone numbers, addresses, birthdays, short dates/IDs) are NOT blocked.

const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/u;

const KEY_SHAPES: readonly RegExp[] = [
	/\bsk-[A-Za-z0-9_-]{16,}/u, // OpenAI / Anthropic style
	/\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/u, // Stripe
	/\bgh[pousr]_[A-Za-z0-9]{20,}/u, // GitHub
	/\bgithub_pat_[A-Za-z0-9_]{20,}/u,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/u, // Slack
	/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u, // AWS access key id
	/\bAIza[0-9A-Za-z_-]{35}\b/u, // Google API key
	/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/u, // JWT
];

const NOT_VALUES = "saved|stored|set|unset|none|n/?a|not set|in the vault|đã lưu";

const PASSWORD = new RegExp(
	`(?<![\\p{L}])(?:password|passwd|passcode|pw|mk|client[\\s_-]?secret|m[ậa]t kh[ẩa]u|mat khau)` +
		`(?:\\s+(?!(?:manager|hint|policy|prompt|rule)\\b)[^\\s:=]+){0,2}\\s*[:=]\\s*` +
		`(?!(?:${NOT_VALUES})\\b)\\S{4,}`,
	"iu",
);

const PASSWORD_IS = new RegExp(
	`(?<![\\p{L}])(?:password|passwd|passcode|pw|mk|client[\\s_-]?secret|m[ậa]t kh[ẩa]u|mat khau)(?:\\s+[^\\s:=>]+){0,2}\\s+(?:is|là)\\s+` +
		`(?!(?:${NOT_VALUES}|required|needed|optional|unknown|missing|expired|hashed|encrypted|correct|wrong|weak|strong)\\b)\\S{4,}`,
	"iu",
);

// Explicit PIN / OTP / CVV codes ("PIN: 1234", "mã OTP là 654321", "CVV: 842").
const PIN_OTP_CVV = new RegExp(
	`(?<![\\p{L}])(?:m[ãa]\\s+)?(?:pin|otp|cvv|cvc)(?:\\s+(?:code|number))?(?:\\s*[:=]|\\s+(?:is|là))\\s*\\d{3,8}\\b`,
	"iu",
);

const BEARER = /authorization:\s*bearer\s+[A-Za-z0-9._~+/=-]{20,}/iu;
const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@/]+:[^\s:@/]+@/iu;
const KEY_IS =
	/\b(?:api[\s_-]?(?:key|token)|(?:access|auth|secret)[\s_-]?(?:key|token)|token)\s*(?:is|là|:|=)\s*[A-Za-z0-9._~+/-]{16,}/iu;

function luhn(digits: string): boolean {
	let sum = 0;
	let double = false;
	for (let i = digits.length - 1; i >= 0; i--) {
		let n = digits.charCodeAt(i) - 48;
		if (double) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		sum += n;
		double = !double;
	}
	return sum % 10 === 0;
}

function hasCardNumber(text: string): boolean {
	for (const match of text.matchAll(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/gu)) {
		const digits = match[0].replace(/[ -]/gu, "");
		if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return true;
	}
	return false;
}

function entropy(token: string): number {
	const counts = new Map<string, number>();
	for (const ch of token) counts.set(ch, (counts.get(ch) ?? 0) + 1);
	let bits = 0;
	for (const n of counts.values()) bits -= (n / token.length) * Math.log2(n / token.length);
	return bits;
}

function hasHighEntropyToken(text: string): boolean {
	const withoutUrls = text.replace(/\bhttps?:\/\/\S+/giu, " ");
	for (const match of withoutUrls.matchAll(/[A-Za-z0-9_+=]{32,}/gu)) {
		const token = match[0];
		if (token.length <= 64 && /^[0-9a-f]+$/iu.test(token)) continue;
		if (/[A-Za-z]/u.test(token) && /\d/u.test(token) && entropy(token) >= 3.5) return true;
	}
	return false;
}

/** Returns a short kind label if `text` looks like a secret, or `undefined` when safe to store in memory. */
export function looksLikeSecret(raw: string): string | undefined {
	const text = raw.normalize("NFC");
	if (PRIVATE_KEY.test(text)) return "a private key";
	if (KEY_SHAPES.some((shape) => shape.test(text))) return "an API key or token";
	if (BEARER.test(text)) return "an API key or token";
	if (KEY_IS.test(text)) return "an API key or token";
	if (URL_CREDENTIALS.test(text)) return "a password";
	if (PIN_OTP_CVV.test(text)) return "a PIN or security code";
	if (PASSWORD.test(text)) return "a password";
	if (PASSWORD_IS.test(text)) return "a password";
	if (hasCardNumber(text)) return "a card number";
	if (hasHighEntropyToken(text)) return "a key or token";
	return undefined;
}

export function secretRefusalMessage(kind: string): string {
	return `Rejected: that note looks like ${kind}. Never store passwords, PINs, card numbers, keys, or tokens in bot memory.`;
}
