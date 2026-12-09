// Emoji picker data (0.5 phase 4). A hand-picked set rendered with the
// device's own emoji font: nothing is downloaded. Names drive search and are
// the accessible labels.

export interface EmojiEntry {
  char: string;
  name: string;
  /** Extra search words people type for this emoji (not spoken). */
  keywords?: string;
}

export interface EmojiCategory {
  id: string;
  name: string;
  emoji: EmojiEntry[];
}

function list(pairs: string): EmojiEntry[] {
  // "😀 grinning|👋 waving hand;wave hi" → entries (";" starts keywords)
  return pairs.split("|").map((pair) => {
    const space = pair.indexOf(" ");
    const [name, keywords] = pair.slice(space + 1).split(";");
    return keywords ? { char: pair.slice(0, space), name: name!, keywords } : { char: pair.slice(0, space), name: name! };
  });
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: "smileys",
    name: "Smileys",
    emoji: list(
      "😀 grinning face|😃 smiling face with big eyes|😄 grinning face with smiling eyes|😁 beaming face|😆 laughing|😅 sweat smile|🤣 rolling on the floor laughing;rofl lol haha|😂 tears of joy;lol haha funny laugh|🙂 slightly smiling face|🙃 upside down face|😉 winking face|😊 smiling face with smiling eyes|😇 halo|🥰 smiling face with hearts|😍 heart eyes;love|🤩 star struck|😘 blowing a kiss|😋 yum|😛 tongue out|😜 winking with tongue|🤪 zany face|🤗 hugging face|🤭 hand over mouth|🤫 shushing face|🤔 thinking face;hmm|🤐 zipper mouth|🤨 raised eyebrow|😐 neutral face|😑 expressionless|😶 no mouth|😏 smirk|😒 unamused|🙄 rolling eyes|😬 grimacing|😌 relieved|😔 pensive|😪 sleepy face|😴 sleeping;tired zzz|😷 face with mask|🤒 thermometer face|🤧 sneezing|🥵 hot face|🥶 cold face|😵 dizzy face|🤯 exploding head|🥳 party face;birthday celebrate|😎 sunglasses;cool|🤓 nerd face|😕 confused|😟 worried|🙁 slightly frowning|😮 open mouth|😲 astonished|😳 flushed|🥺 pleading|😦 frowning open mouth|😨 fearful|😰 anxious with sweat|😢 crying;sad tear|😭 loudly crying|😱 screaming in fear|😖 confounded|😣 persevering|😞 disappointed|😓 downcast with sweat|😩 weary|😫 tired|🥱 yawning|😤 triumph|😡 pouting;angry mad|😠 angry|🤬 cursing|😈 smiling devil|💀 skull|💩 pile of poo|🤡 clown|👻 ghost|👽 alien|🤖 robot",
    ),
  },
  {
    id: "people",
    name: "Hands and people",
    emoji: list(
      "👋 waving hand;wave hi hello bye|🤚 raised back of hand|✋ raised hand|🖖 vulcan salute|👌 ok hand|🤌 pinched fingers|✌️ victory hand|🤞 crossed fingers|🤟 love you gesture|🤘 sign of the horns|🤙 call me hand|👈 pointing left|👉 pointing right|👆 pointing up|👇 pointing down|👍 thumbs up;like yes ok good agree|👎 thumbs down;dislike no bad|✊ raised fist|👊 oncoming fist|👏 clapping hands;clap applause bravo|🙌 raising hands;yay hooray|👐 open hands|🤲 palms up|🤝 handshake|🙏 folded hands;please thanks pray|✍️ writing hand|💪 flexed biceps;strong muscle|🧠 brain|👀 eyes|👁️ eye|👶 baby|🧒 child|🧑 person|👩 woman|👨 man|🧓 older person|🙋 person raising hand|🙆 person gesturing ok|🙅 person gesturing no|🤷 person shrugging;shrug dunno|🤦 person facepalming;facepalm|🧑‍💻 technologist|🧑‍🍳 cook|🧑‍🏫 teacher|🏃 person running|💃 woman dancing|🕺 man dancing",
    ),
  },
  {
    id: "nature",
    name: "Animals and nature",
    emoji: list(
      "🐶 dog face|🐱 cat face|🐭 mouse face|🐹 hamster|🐰 rabbit face|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger face|🦁 lion|🐮 cow face|🐷 pig face|🐸 frog|🐵 monkey face|🙈 see no evil monkey|🙉 hear no evil monkey|🙊 speak no evil monkey|🐔 chicken|🐧 penguin|🐦 bird|🦉 owl|🦋 butterfly|🐝 honeybee|🐢 turtle|🐍 snake|🐙 octopus|🐬 dolphin|🐳 whale|🦄 unicorn|🌵 cactus|🌲 evergreen tree|🌳 tree|🌴 palm tree|🌱 seedling|🍀 four leaf clover|🍁 maple leaf|🌸 cherry blossom|🌹 rose|🌻 sunflower|🌞 sun with face|🌙 crescent moon|⭐ star|🌈 rainbow|☁️ cloud|⛈️ storm|❄️ snowflake|🔥 fire;lit hot|💧 droplet|🌊 wave",
    ),
  },
  {
    id: "food",
    name: "Food and drink",
    emoji: list(
      "🍎 red apple|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🍒 cherries|🍑 peach|🥭 mango|🍍 pineapple|🥥 coconut|🥑 avocado|🍅 tomato|🌶️ hot pepper|🌽 corn|🥕 carrot|🥐 croissant|🍞 bread|🧀 cheese|🍳 cooking|🥞 pancakes|🍔 hamburger|🍟 fries|🍕 pizza|🌭 hot dog|🌮 taco|🌯 burrito|🥗 salad|🍝 spaghetti|🍜 noodles|🍛 curry rice|🍣 sushi|🍱 bento box|🥟 dumpling|🍦 ice cream|🍩 doughnut|🍪 cookie|🎂 birthday cake;birthday|🍰 cake|🍫 chocolate|🍿 popcorn|☕ hot drink;coffee|🍵 tea|🧃 juice box|🥤 cup with straw|🍺 beer;drinks cheers|🍷 wine|🥂 clinking glasses",
    ),
  },
  {
    id: "activities",
    name: "Activities",
    emoji: list(
      "⚽ soccer ball|🏀 basketball|🏈 american football|⚾ baseball|🎾 tennis|🏐 volleyball|🏏 cricket|🏓 ping pong|🏸 badminton|🥊 boxing glove|⛳ golf|🎯 bullseye|🎳 bowling|🎮 video game|🕹️ joystick|🎲 game die|🧩 puzzle piece|♟️ chess pawn|🎨 artist palette|🎬 clapper board|🎤 microphone|🎧 headphone|🎸 guitar|🎹 keyboard|🥁 drum|🎉 party popper;congrats celebrate tada|🎊 confetti ball|🎈 balloon|🎁 wrapped gift|🏆 trophy|🥇 first place medal|🏅 sports medal",
    ),
  },
  {
    id: "travel",
    name: "Travel and places",
    emoji: list(
      "🚗 car|🚕 taxi|🚌 bus|🚲 bicycle|🛵 motor scooter|🚆 train|🚇 metro|✈️ airplane|🚀 rocket;launch ship|🛸 flying saucer|⛵ sailboat|🚢 ship|🏠 house|🏢 office building|🏫 school|🏥 hospital|🏖️ beach|🏔️ mountain|🏕️ camping|🗺️ world map|🧭 compass|⏰ alarm clock|⌛ hourglass|📍 round pushpin",
    ),
  },
  {
    id: "objects",
    name: "Objects",
    emoji: list(
      "💻 laptop;computer work|🖥️ desktop computer|⌨️ keyboard|🖱️ computer mouse|📱 mobile phone|☎️ telephone|🔋 battery|🔌 electric plug|💡 light bulb|🔦 flashlight|📷 camera|🎥 movie camera|📺 television|📻 radio|📚 books|📖 open book|📝 memo|✏️ pencil|📌 pushpin|📎 paperclip|✂️ scissors|📁 file folder|📅 calendar|📊 bar chart|📈 chart increasing|🔒 locked|🔑 key|🔨 hammer|🛠️ tools|⚙️ gear|🧪 test tube|🔬 microscope|💊 pill|🛒 shopping cart|💰 money bag|💳 credit card|✉️ envelope|📦 package|🔔 bell|📣 megaphone",
    ),
  },
  {
    id: "symbols",
    name: "Symbols",
    emoji: list(
      "❤️ red heart;love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|💔 broken heart|💕 two hearts|💯 hundred points;perfect 100|💢 anger symbol|💥 collision|💫 dizzy|💬 speech balloon|💭 thought balloon|💤 zzz|✅ check mark button;done yes tick|☑️ check box|✔️ check mark|❌ cross mark;no wrong|❓ question mark|❗ exclamation mark|⚠️ warning|🚫 prohibited|⛔ no entry|♻️ recycling|✨ sparkles|⚡ high voltage|🎵 musical note|➕ plus|➖ minus|➡️ right arrow|⬅️ left arrow|⬆️ up arrow|⬇️ down arrow|🔄 counterclockwise arrows|🆗 ok button|🆕 new button|🆒 cool button|🔴 red circle|🟢 green circle|🔵 blue circle|🟡 yellow circle",
    ),
  },
];

export const ALL_EMOJI: EmojiEntry[] = EMOJI_CATEGORIES.flatMap((c) => c.emoji);

export function searchEmoji(query: string): EmojiEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return ALL_EMOJI.filter((e) => {
    const haystack = e.keywords ? `${e.name} ${e.keywords}` : e.name;
    return words.every((w) => haystack.includes(w));
  });
}

const RECENT_KEY = "lanchat.recentEmoji";
export const RECENT_MAX = 24;

type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Recently used emoji, most recent first; only characters from the picker. */
export function loadRecentEmoji(store: KeyValueStore | null = defaultStore()): string[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is string => typeof c === "string" && isKnownEmoji(c)).slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

export function rememberEmoji(char: string, store: KeyValueStore | null = defaultStore()): string[] {
  const next = [char, ...loadRecentEmoji(store).filter((c) => c !== char)].slice(0, RECENT_MAX);
  try {
    store?.setItem(RECENT_KEY, JSON.stringify(next));
    const counts = loadCounts(store);
    counts[char] = (counts[char] ?? 0) + 1;
    store?.setItem(COUNTS_KEY, JSON.stringify(pruneCounts(counts)));
  } catch {
    // Private mode or full storage: recents are a convenience only.
  }
  return next;
}

// Skin tones. An emoji takes a tone when its first code point is an emoji
// modifier base: hands, people, and people in a role (a ZWJ sequence takes
// the modifier right after its first person). The tone a person picks for
// an emoji is remembered for that emoji.

export interface SkinTone {
  id: string;
  name: string;
  modifier: string;
}

export const SKIN_TONES: SkinTone[] = [
  { id: "light", name: "light skin tone", modifier: "\u{1F3FB}" },
  { id: "medium-light", name: "medium-light skin tone", modifier: "\u{1F3FC}" },
  { id: "medium", name: "medium skin tone", modifier: "\u{1F3FD}" },
  { id: "medium-dark", name: "medium-dark skin tone", modifier: "\u{1F3FE}" },
  { id: "dark", name: "dark skin tone", modifier: "\u{1F3FF}" },
];

const TONE_BASE = /^\p{Emoji_Modifier_Base}/u;
const TONE_MODIFIERS = /[\u{1F3FB}-\u{1F3FF}]/gu;
const VARIATION_SELECTOR = /\uFE0F/g;

/** The skin-tone modifier inside `char`, or null. */
export function toneOf(char: string): string | null {
  return char.match(TONE_MODIFIERS)?.[0] ?? null;
}

/** True when `char` can be shown in a skin tone (with or without one now). */
export function supportsTone(char: string): boolean {
  return TONE_BASE.test(char);
}

/** `char` without any skin tone or variation selector: the key it is stored under. */
export function emojiKey(char: string): string {
  return char.replace(TONE_MODIFIERS, "").replace(VARIATION_SELECTOR, "");
}

/** `char` in the given skin tone (null for the default yellow). */
export function withTone(char: string, modifier: string | null): string {
  if (!supportsTone(char)) return char;
  const [first = "", ...rest] = Array.from(char.replace(TONE_MODIFIERS, ""));
  const tail = rest[0] === "\uFE0F" ? rest.slice(1) : rest;
  if (!modifier) return CATALOG_FORM.get(emojiKey(char)) ?? [first, ...rest].join("");
  return first + modifier + tail.join("");
}

const CATALOG_FORM = new Map(ALL_EMOJI.map((e) => [emojiKey(e.char), e.char]));
const CATALOG_NAME = new Map(ALL_EMOJI.map((e) => [emojiKey(e.char), e.name]));

/** True for a picker emoji, in any skin tone. */
export function isKnownEmoji(char: string): boolean {
  return CATALOG_FORM.has(emojiKey(char));
}

/** Spoken name: the emoji's name, plus its skin tone when it has one. */
export function emojiName(char: string): string {
  const name = CATALOG_NAME.get(emojiKey(char)) ?? char;
  const tone = SKIN_TONES.find((t) => t.modifier === toneOf(char));
  return tone ? `${name}: ${tone.name}` : name;
}

const TONES_KEY = "lanchat.emojiTones";

/** Chosen skin tone per emoji, keyed by `emojiKey`. */
export function loadTones(store: KeyValueStore | null = defaultStore()): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(TONES_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const valid = new Set(SKIN_TONES.map((t) => t.modifier));
    const tones: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (CATALOG_FORM.has(key) && typeof value === "string" && valid.has(value)) tones[key] = value;
    }
    return tones;
  } catch {
    return {};
  }
}

/** Remember (or with null, forget) the tone chosen for this emoji. */
export function rememberTone(char: string, modifier: string | null, store: KeyValueStore | null = defaultStore()): Record<string, string> {
  const tones = loadTones(store);
  const key = emojiKey(char);
  if (modifier && SKIN_TONES.some((t) => t.modifier === modifier)) tones[key] = modifier;
  else delete tones[key];
  try {
    store?.setItem(TONES_KEY, JSON.stringify(tones));
  } catch {
    // Not saved: the choice still applies to this message.
  }
  return tones;
}

// Frequently used: how often each emoji was picked.

const COUNTS_KEY = "lanchat.emojiCounts";
const COUNTS_MAX = 60;
export const FREQUENT_MAX = 16;

function loadCounts(store: KeyValueStore | null): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(COUNTS_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const counts: Record<string, number> = {};
    for (const [char, n] of Object.entries(parsed)) {
      if (isKnownEmoji(char) && typeof n === "number" && Number.isSafeInteger(n) && n > 0) counts[char] = n;
    }
    return counts;
  } catch {
    return {};
  }
}

function pruneCounts(counts: Record<string, number>): Record<string, number> {
  const kept = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, COUNTS_MAX);
  return Object.fromEntries(kept);
}

/**
 * The emoji picked most, most-picked first; ties go to the more recent.
 * Emoji used before counting began count once.
 */
export function loadFrequentEmoji(store: KeyValueStore | null = defaultStore()): string[] {
  const counts = loadCounts(store);
  const recent = loadRecentEmoji(store);
  for (const char of recent) counts[char] ??= 1;
  const age = (char: string): number => {
    const at = recent.indexOf(char);
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || age(a[0]) - age(b[0]))
    .slice(0, FREQUENT_MAX)
    .map(([char]) => char);
}

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const EMOJI_PART = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[‍️⃣#*0-9])+$/u;

/**
 * Number of emoji when the message is only emoji (1–3), else 0. Such
 * messages are shown large, like a sticker.
 */
export function emojiOnlyCount(text: string): number {
  const trimmed = text.replace(/\s+/g, "");
  if (trimmed.length === 0 || trimmed.length > 40) return 0;
  const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  const parts = segmenter ? [...segmenter.segment(trimmed)].map((s) => s.segment) : [...trimmed];
  if (parts.length > 3) return 0;
  for (const part of parts) {
    if (!EMOJI_PART.test(part) || !PICTOGRAPHIC.test(part)) return 0;
  }
  return parts.length;
}
