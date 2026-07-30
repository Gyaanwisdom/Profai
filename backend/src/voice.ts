// Voice capture for traders who would never type a ledger.
//
// Two stages: Whisper transcribes the audio, then the language model turns that
// sentence into a structured record. Keeping them apart matters — the
// transcript is shown to the owner verbatim so they can see what was heard,
// and the extraction is a separate, checkable step rather than a black box
// that turns speech directly into money movements.
//
// Language support is what Whisper actually does, verified against the API:
// English, Yoruba and Hausa are supported outright. Nigerian Pidgin is not a
// Whisper language, but it is English-lexified so it transcribes usefully as
// English — that is offered honestly rather than as first-class support.
// Igbo is not supported by this model and is deliberately not offered.

const BASE_URL = 'https://api.groq.com/openai/v1';
const TRANSCRIBE_MODEL = 'whisper-large-v3';
const EXTRACT_MODEL = 'llama-3.3-70b-versatile';

export type SpokenLanguage = 'en' | 'yo' | 'ha' | 'pidgin';

export const LANGUAGES: Array<{ code: SpokenLanguage; label: string; note: string }> = [
  { code: 'en', label: 'English', note: 'Nigerian English works well.' },
  { code: 'pidgin', label: 'Pidgin', note: 'Transcribed as English — usually accurate, occasionally approximate.' },
  { code: 'yo', label: 'Yorùbá', note: 'Supported directly by the speech model.' },
  { code: 'ha', label: 'Hausa', note: 'Supported directly by the speech model.' }
];

// Pidgin has no Whisper language code; English is the closest usable model.
const whisperCode = (language: SpokenLanguage): string => (language === 'pidgin' ? 'en' : language);

export type VoiceEntry = {
  description: string;
  amount: number;
  direction: 'in' | 'out';
  confidence: number;
  needsReview: boolean;
};

export type VoiceResult = {
  transcript: string;
  language: SpokenLanguage;
  entry: VoiceEntry | null;
  reason?: string;
};

const apiKey = () => {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) {
    throw new Error('GROQ_API_KEY is not configured — voice needs it for transcription.');
  }
  return key;
};

export const transcribe = async (
  audio: Buffer,
  mimeType: string,
  language: SpokenLanguage
): Promise<string> => {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), 'note.webm');
  form.append('model', TRANSCRIBE_MODEL);
  form.append('language', whisperCode(language));
  // Nudges Whisper toward the vocabulary and number shapes it will actually hear.
  form.append(
    'prompt',
    'A Nigerian small business owner recording a sale or an expense. Amounts in naira, e.g. 1,500 or 20k.'
  );

  const response = await fetch(`${BASE_URL}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}` },
    body: form
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Transcription failed (${response.status}): ${raw.slice(0, 300)}`);
  }

  return (JSON.parse(raw) as { text?: string }).text?.trim() ?? '';
};

const EXTRACT_SYSTEM = `You turn a spoken sentence from a Nigerian small business owner into one bookkeeping record.

The speech may be English, Nigerian Pidgin, Yoruba or Hausa. Understand any of them; always write the description in English.

Read amounts the way they are spoken:
- "twenty k", "20k" and "twenty thousand" all mean 20000
- "one five" in the context of money usually means 1500
- ignore the naira symbol or the word naira

Decide direction from meaning, not keywords:
- money coming IN: sold, sales, customer paid, made, received
- money going OUT: bought, paid, spent, gave, restocked, fuel, transport

Direction is the field most often got wrong on Yoruba and Hausa, so use these:
- Yoruba: "ta" / "mo ta" = SOLD (in). "ra" / "mo ra" = BOUGHT (out).
  "owó" = money, "ọjà" = goods/market, "omi" = water, "ẹja" = fish.
- Hausa: "sayar" / "na sayar" = SOLD (in). "saya" / "na saya" = BOUGHT (out).
  "kuɗi" = money, "kaya" = goods.
- Yoruba numbers: "ẹgbẹ̀rún" = thousand, so "ẹgbẹ̀rún méjì" = 2000.
- Hausa numbers: "dubu" = thousand, so "dubu biyu" = 2000.

If the sentence is not English and you are not certain of the verb, lower your
confidence rather than guessing the direction.

Reply with JSON only:
{
  "description": "short English label, e.g. 'POS sales' or 'Supplier restock'",
  "amount": <number, no separators>,
  "direction": "in" | "out",
  "confidence": <0 to 1 — how sure you are you understood the amount and direction>
}

If you cannot make out an amount, set amount to 0 and confidence to 0.`;

export const extractEntry = async (
  transcript: string,
  language: SpokenLanguage = 'en'
): Promise<VoiceEntry | null> => {
  if (!transcript.trim()) return null;

  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: EXTRACT_MODEL,
      max_tokens: 300,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: EXTRACT_SYSTEM },
        { role: 'user', content: transcript }
      ]
    })
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Extraction failed (${response.status}): ${raw.slice(0, 300)}`);
  }

  const content = (JSON.parse(raw) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]
    ?.message?.content;
  if (!content) return null;

  let parsed: Partial<VoiceEntry>;
  try {
    parsed = JSON.parse(content) as Partial<VoiceEntry>;
  } catch {
    return null;
  }

  const amount = Math.abs(Number(parsed.amount ?? 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const confidence = Number(parsed.confidence ?? 0);

  return {
    description: String(parsed.description ?? 'Voice entry').slice(0, 80),
    amount,
    direction: parsed.direction === 'out' ? 'out' : 'in',
    confidence: Number.isFinite(confidence) ? Number(confidence.toFixed(2)) : 0,
    // Anything the model is unsure of is surfaced for confirmation rather than
    // saved quietly. Nothing spoken is ever recorded without the owner seeing it.
    // Measured, not assumed: on Yoruba and Hausa the model has been observed
    // inverting the sell/buy verb while reporting high confidence, so those
    // always go to the owner for confirmation regardless of what it claims.
    needsReview:
      language === 'yo' || language === 'ha' || !Number.isFinite(confidence) || confidence < 0.7
  };
};

export const processVoiceNote = async (
  audio: Buffer,
  mimeType: string,
  language: SpokenLanguage
): Promise<VoiceResult> => {
  const transcript = await transcribe(audio, mimeType, language);

  if (!transcript) {
    return { transcript: '', language, entry: null, reason: 'Nothing was picked up — try again closer to the mic.' };
  }

  const entry = await extractEntry(transcript, language);

  return {
    transcript,
    language,
    entry,
    reason: entry ? undefined : 'Heard you, but could not pick out an amount. Try "I sold drinks for 2,500".'
  };
};
