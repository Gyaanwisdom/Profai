import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { naira } from './api';

// Voice entry for owners who would not type a ledger — the accessibility case
// that matters most for informal traders.
//
// Nothing spoken is ever saved silently. The transcript is shown verbatim so
// the owner can see what was heard, and the extracted record is editable before
// it is added. Speech is a fast way to fill a form, not a way to skip consent.

const MAX_SECONDS = 20;

type Props = {
  onConfirm: (entry: { description: string; amount: number; direction: 'in' | 'out' }) => void;
};

export function VoiceRecorder({ onConfirm }: Props) {
  const [languages, setLanguages] = useState<api.VoiceLanguage[]>([]);
  const [language, setLanguage] = useState<string>('en');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<api.VoiceResult | null>(null);

  // Editable copies — the owner corrects before anything is stored.
  const [draft, setDraft] = useState<{ description: string; amount: string; direction: 'in' | 'out' } | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const supported =
    typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && 'MediaRecorder' in window;

  useEffect(() => {
    api.getVoiceLanguages()
      .then((r) => setLanguages(r.languages))
      .catch(() => setLanguages([]));

    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stop = () => {
    recorderRef.current?.state === 'recording' && recorderRef.current.stop();
    if (timerRef.current) window.clearInterval(timerRef.current);
    setRecording(false);
  };

  const start = async () => {
    setError(null);
    setResult(null);
    setDraft(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });

        if (blob.size < 1200) {
          setError('That was too short to hear. Hold the button while you speak.');
          return;
        }

        setBusy(true);
        try {
          const base64 = await blobToBase64(blob);
          const response = await api.sendVoice(base64, blob.type, language);
          setResult(response);
          if (response.entry) {
            setDraft({
              description: response.entry.description,
              amount: String(response.entry.amount),
              direction: response.entry.direction
            });
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not process that recording.');
        } finally {
          setBusy(false);
        }
      };

      recorder.start();
      setRecording(true);
      setSeconds(0);

      timerRef.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS) stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      setError('Microphone permission was refused. Allow it in your browser to use voice.');
    }
  };

  const confirm = () => {
    if (!draft) return;
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) return;

    onConfirm({ description: draft.description.trim() || 'Voice entry', amount, direction: draft.direction });
    setResult(null);
    setDraft(null);
  };

  if (!supported) {
    return (
      <p className="empty">
        Voice needs a browser with microphone recording. Chrome or Edge on Android and desktop both work.
      </p>
    );
  }

  const active = languages.find((l) => l.code === language);

  return (
    <div className="voice">
      <div className="lang-row">
        {(languages.length ? languages : [{ code: 'en', label: 'English', note: '' }]).map((l) => (
          <button
            key={l.code}
            className={`lang ${language === l.code ? 'on' : ''}`}
            onClick={() => setLanguage(l.code)}
            disabled={recording || busy}
          >
            {l.label}
          </button>
        ))}
      </div>
      {active?.note && <p className="lang-note">{active.note}</p>}

      <button
        className={`mic ${recording ? 'rec' : ''}`}
        onMouseDown={start}
        onMouseUp={stop}
        onTouchStart={(e) => { e.preventDefault(); void start(); }}
        onTouchEnd={(e) => { e.preventDefault(); stop(); }}
        disabled={busy}
      >
        {busy ? 'Listening…' : recording ? `Recording ${seconds}s — release to stop` : 'Hold to speak'}
      </button>

      <p className="note">
        Try: &ldquo;I sold drinks for two thousand five hundred&rdquo; or &ldquo;na 20k I take buy goods&rdquo;.
      </p>

      {error && <p className="error">{error}</p>}

      {result && (
        <div className="heard">
          <span className="metric-label">What we heard</span>
          <p className="transcript">&ldquo;{result.transcript}&rdquo;</p>

          {result.entry && draft ? (
            <>
              {result.entry.needsReview && (
                <p className="review-flag">
                  Please check this before saving — {Math.round(result.entry.confidence * 100)}% confident
                  {(result.language === 'yo' || result.language === 'ha') &&
                    ', and sell/buy is easy to mishear in this language'}
                  .
                </p>
              )}

              <div className="draft">
                <input
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  aria-label="Description"
                />
                <input
                  type="number"
                  value={draft.amount}
                  onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                  aria-label="Amount"
                />
                <div className="toggle">
                  <button
                    type="button"
                    className={draft.direction === 'in' ? 'on' : ''}
                    onClick={() => setDraft({ ...draft, direction: 'in' })}
                  >
                    Money in
                  </button>
                  <button
                    type="button"
                    className={draft.direction === 'out' ? 'on' : ''}
                    onClick={() => setDraft({ ...draft, direction: 'out' })}
                  >
                    Money out
                  </button>
                </div>
              </div>

              <div className="draft-actions">
                <button className="ghost" onClick={() => { setResult(null); setDraft(null); }}>
                  Discard
                </button>
                <button className="primary" onClick={confirm}>
                  Save {naira(Number(draft.amount) || 0)}
                </button>
              </div>
            </>
          ) : (
            <p className="empty">{result.reason}</p>
          )}
        </div>
      )}
    </div>
  );
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the recording.'));
    reader.readAsDataURL(blob);
  });
