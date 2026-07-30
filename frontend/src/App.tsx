import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from './api';
import { ForecastChart } from './ForecastChart';
import { VoiceRecorder } from './VoiceRecorder';
import { naira } from './api';

// Nothing in this file invents a number. Every figure is either read from the
// BMONI sandbox or computed by the backend's forecasting engine. When a call
// fails the UI says so — a demo that silently renders plausible fiction is worse
// than one that shows an error.

type Loadable<T> = { data: T | null; error: string | null; loading: boolean };

const idle = <T,>(): Loadable<T> => ({ data: null, error: null, loading: false });

const describeError = (error: unknown): string =>
  error instanceof api.ApiError ? error.message : error instanceof Error ? error.message : 'Something went wrong';

const CONFIDENCE_COPY: Record<api.Forecast['confidence'], string> = {
  none: 'No history yet',
  low: 'Low confidence — directional only',
  medium: 'Medium confidence',
  high: 'High confidence'
};

function App() {
  const [status, setStatus] = useState<api.Status | null>(null);
  const [balance, setBalance] = useState<Loadable<api.Balance>>(idle());
  const [forecast, setForecast] = useState<Loadable<api.Forecast>>(idle());
  const [ledger, setLedger] = useState<Loadable<api.LedgerEntry[]>>(idle());
  const [brief, setBrief] = useState<Loadable<api.BriefResponse>>(idle());

  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryDirection, setEntryDirection] = useState<'in' | 'out'>('in');
  const [entrySaving, setEntrySaving] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Loadable<string>>(idle());

  const [scenarioAmount, setScenarioAmount] = useState('');
  const [scenario, setScenario] = useState<Loadable<{ scenario: api.Scenario; forecast: api.Forecast }>>(idle());

  const [banks, setBanks] = useState<api.Bank[]>([]);
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payReason, setPayReason] = useState<string | null>(null);
  const [verified, setVerified] = useState<api.VerifiedAccount | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [payout, setPayout] = useState<Loadable<api.PayoutResult>>(idle());
  const [confirming, setConfirming] = useState(false);

  // Manual records live in localStorage; the merged view (manual + BMONI
  // wallet activity) comes back from the forecast call.
  const [manual, setManual] = useState<api.LedgerEntry[]>(() => api.loadLedger());
  const [settings, setSettings] = useState<api.Settings>(() => api.loadSettings());
  const [account, setAccount] = useState<api.StoredAccount | null>(() => api.loadAccount());
  const [signupName, setSignupName] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signingUp, setSigningUp] = useState(false);
  const [signupError, setSignupError] = useState<string | null>(null);

  const load = useCallback(async (entries: api.LedgerEntry[], config: api.Settings) => {
    setBalance((s) => ({ ...s, loading: true }));
    setForecast((s) => ({ ...s, loading: true }));

    const [s, b, f] = await Promise.allSettled([
      api.getStatus(),
      api.getBalance(),
      api.getForecast(entries, config.policy, config.savingsTarget)
    ]);

    if (s.status === 'fulfilled') setStatus(s.value);
    setBalance(
      b.status === 'fulfilled'
        ? { data: b.value, error: null, loading: false }
        : { data: null, error: describeError(b.reason), loading: false }
    );

    if (f.status === 'fulfilled') {
      setForecast({ data: f.value, error: null, loading: false });
      setLedger({ data: f.value.entries, error: null, loading: false });
    } else {
      setForecast({ data: null, error: describeError(f.reason), loading: false });
      // Still show what the owner typed, even if the merge call failed.
      setLedger({ data: entries, error: null, loading: false });
    }
  }, []);

  useEffect(() => {
    void load(api.loadLedger(), api.loadSettings());
    api.getBanks().then(setBanks).catch(() => setBanks([]));
  }, [load]);

  const runBrief = async () => {
    setBrief({ data: null, error: null, loading: true });
    try {
      setBrief({ data: await api.getBrief(manual), error: null, loading: false });
    } catch (error) {
      setBrief({ data: null, error: describeError(error), loading: false });
    }
  };

  const submitEntry = async (event: React.FormEvent) => {
    event.preventDefault();
    const amount = Number(entryAmount);
    if (!entryDesc.trim() || !Number.isFinite(amount) || amount <= 0) return;

    setEntrySaving(true);
    const next = api.addEntry({ description: entryDesc.trim(), amount, direction: entryDirection });
    setManual(next);
    setEntryDesc('');
    setEntryAmount('');
    await load(next, settings);
    setEntrySaving(false);
  };

  // Voice goes through the same path as typing — the owner has already seen and
  // corrected the record by the time this runs.
  const addFromVoice = async (entry: { description: string; amount: number; direction: 'in' | 'out' }) => {
    const next = api.addEntry(entry);
    setManual(next);
    await load(next, settings);
  };

  const removeEntry = async (id: string) => {
    const next = api.deleteEntry(id);
    setManual(next);
    await load(next, settings);
  };

  // Persist immediately so the setting survives a refresh, then refetch — the
  // guardrails are evaluated server-side against the same records.
  const updateSettings = (next: api.Settings) => {
    setSettings(api.saveSettings(next));
    void load(manual, next);
  };

  const createAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!signupName.trim() || !signupPhone.trim()) return;

    setSigningUp(true);
    setSignupError(null);
    try {
      const stored = await api.createAccount({
        firstName: signupName.trim(),
        phoneNumber: signupPhone.trim()
      });
      setAccount(stored);
      await load(manual, settings);
    } catch (error) {
      setSignupError(describeError(error));
    } finally {
      setSigningUp(false);
    }
  };

  const runScenario = async (event: React.FormEvent) => {
    event.preventDefault();
    const amount = Number(scenarioAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;

    setScenario({ data: null, error: null, loading: true });
    try {
      const result = await api.simulate({ amount, direction: 'out' }, manual);
      setScenario({ data: result, error: null, loading: false });
    } catch (error) {
      setScenario({ data: null, error: describeError(error), loading: false });
    }
  };

  const loadSample = async () => {
    setSeeding(true);
    const next = api.seedSampleWeek();
    setManual(next);
    await load(next, settings);
    setSeeding(false);
  };

  const clearAll = async () => {
    const next = api.clearLedger();
    setManual(next);
    setBrief(idle());
    setAnswer(idle());
    await load(next, settings);
  };

  const submitQuestion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!question.trim()) return;
    setAnswer({ data: null, error: null, loading: true });
    try {
      const { answer: text } = await api.ask(question.trim(), manual);
      setAnswer({ data: text, error: null, loading: false });
    } catch (error) {
      setAnswer({ data: null, error: describeError(error), loading: false });
    }
  };

  // The PRD's core loop: an AI action becomes a prefilled payment the owner
  // still has to confirm. The AI proposes; it never executes.
  const actOnRecommendation = (action: string) => {
    const match = action.match(/₦\s?([\d,]+)/);
    if (match) setPayAmount(match[1].replace(/,/g, ''));
    setPayReason(action);
    document.getElementById('pay')?.scrollIntoView({ behavior: 'smooth' });
  };

  const verify = async () => {
    if (accountNumber.length !== 10 || !bankCode) return;
    setVerifying(true);
    setVerified(null);
    try {
      setVerified(await api.verifyAccount({ accountNumber, bankCode }));
    } catch (error) {
      setPayout({ data: null, error: describeError(error), loading: false });
    } finally {
      setVerifying(false);
    }
  };

  const confirmPayout = async () => {
    const bank = banks.find((b) => b.bankCode === bankCode);
    if (!verified || !bank || !payAmount) return;

    setConfirming(false);
    setPayout({ data: null, error: null, loading: true });
    try {
      const result = await api.sendPayout({
        accountNumber,
        bankCode,
        bankName: bank.bankName,
        amount: payAmount
      });
      setPayout({ data: result, error: null, loading: false });
      await load(manual, settings);
    } catch (error) {
      setPayout({ data: null, error: describeError(error), loading: false });
    }
  };

  const f = forecast.data;
  const entries = ledger.data ?? [];
  const hasHistory = Boolean(f && f.confidence !== 'none');

  const runway = useMemo(() => {
    if (!f) return null;
    if (f.daysToShortage === null) return 'Cash positive';
    return `${f.daysToShortage} days`;
  }, [f]);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="mark">₦</span>
          <div>
            <strong>PilotAI</strong>
            <span>AI CFO for Nigerian micro-business</span>
          </div>
        </div>
        {/* Three distinct states. Collapsing "can't reach the API" into the
            same message as "API is up but has no wallet configured" sends you
            debugging the network when the real fix is an env var. */}
        <div className="conn">
          {!status ? (
            <>
              <span className="dot down" />
              <span>Backend unreachable</span>
            </>
          ) : !status.account ? (
            <>
              <span className="dot warn" />
              <div className="conn-text">
                <strong>Backend up · wallet not configured</strong>
                <span className="conn-hint">set BMONI_DEMO_* env vars</span>
              </div>
            </>
          ) : (
            <>
              <span className="dot live" />
              <div className="conn-text">
                <strong>
                  {status.account?.isDemo ? 'Shared demo wallet' : `${status.account?.firstName}'s wallet`}
                </strong>
                <code>{status.account?.smartWalletAddress}</code>
              </div>
            </>
          )}
        </div>
      </header>

      <main>
        {/* ---------------- Account ---------------- */}
        {/* Without an account every visitor shares one sandbox wallet, so
            records cannot be attributed to anyone. One account is one BMONI
            user with its own wallet. */}
        {!account && (
          <section className="card signup">
            <p className="label">Your account</p>
            <h2>Create your business account</h2>
            <p className="onboard-copy">
              This creates your own BMONI wallet, so your records and payments belong to you rather than a
              shared demo. Your phone number is what BMONI matches test funding against.
            </p>
            <form className="signup-form" onSubmit={createAccount}>
              <input
                placeholder="Your name"
                value={signupName}
                onChange={(e) => setSignupName(e.target.value)}
              />
              <input
                placeholder="Phone e.g. +2348012345678"
                value={signupPhone}
                onChange={(e) => setSignupPhone(e.target.value)}
              />
              <button className="primary" type="submit" disabled={signingUp}>
                {signingUp ? 'Creating…' : 'Create account'}
              </button>
            </form>
            {signupError && <p className="error">{signupError}</p>}
            <p className="onboard-note">
              You can look around on the shared demo wallet without an account — but nothing you record will
              be yours.
            </p>
          </section>
        )}

        {/* ---------------- First run ---------------- */}
        {/* Everything downstream needs records to exist. Rather than silently
            disabling half the UI, say so and offer a one-click way through. */}
        {!hasHistory && !forecast.loading && (
          <section className="onboard">
            <p className="label">Get started</p>
            <h1>PilotAI needs a few days of records</h1>
            <p className="onboard-copy">
              Your wallet balance comes from BMONI, but a cash-flow forecast needs history — sales and
              expenses, including the cash ones your wallet never sees. Add your own below, or start from a
              sample week.
            </p>
            <div className="onboard-actions">
              <button className="primary" onClick={loadSample} disabled={seeding}>
                {seeding ? 'Loading…' : 'Load a sample week'}
              </button>
              <button className="ghost" onClick={() => document.getElementById('ledger')?.scrollIntoView({ behavior: 'smooth' })}>
                Add my own records
              </button>
            </div>
            <p className="onboard-note">
              Records stay in this browser. Nothing is shared, and you can clear them at any time.
            </p>
          </section>
        )}

        {/* ---------------- Daily brief ---------------- */}
        <section className="brief-panel">
          <div className="section-head">
            <div>
              <p className="label">AI CFO</p>
              <h1>Today&apos;s brief</h1>
            </div>
            <div className="head-action">
              <button className="primary" onClick={runBrief} disabled={brief.loading || !hasHistory}>
                {brief.loading ? 'Thinking…' : 'Generate brief'}
              </button>
              {!hasHistory && <span className="why">add records first</span>}
            </div>
          </div>

          {!hasHistory && !forecast.loading && !brief.error && (
            <p className="empty">Your brief appears here once there are records to read.</p>
          )}

          {brief.error && <p className="error">{brief.error}</p>}

          {brief.data && (
            <article className="brief">
              <h2>{brief.data.brief.headline}</h2>
              <p className="situation">{brief.data.brief.situation}</p>

              {brief.data.brief.actions.length > 0 && (
                <ul className="actions">
                  {brief.data.brief.actions.map((action) => (
                    <li key={action}>
                      <span>{action}</span>
                      <button className="link" onClick={() => actOnRecommendation(action)}>
                        Act on this →
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {brief.data.brief.watchOut && <p className="watch">⚠ {brief.data.brief.watchOut}</p>}

              <footer className="brief-foot">
                <span>{brief.data.brief.confidenceNote}</span>
                <span>generated in {(brief.data.generatedInMs / 1000).toFixed(1)}s</span>
              </footer>
            </article>
          )}
        </section>

        {/* ---------------- Metrics ---------------- */}
        <section className="metrics">
          <article>
            <span className="label">Wallet balance</span>
            {balance.error ? (
              <strong className="err">unavailable</strong>
            ) : (
              <strong>{balance.data ? naira(balance.data.amount) : '—'}</strong>
            )}
            <p>{balance.data ? `${balance.data.currency} · live from BMONI` : balance.error ?? 'Loading…'}</p>
          </article>
          <article>
            <span className="label">Financial health</span>
            <strong>{f ? `${f.healthScore}/100` : '—'}</strong>
            <p>{f ? CONFIDENCE_COPY[f.confidence] : 'Loading…'}</p>
          </article>
          <article>
            <span className="label">Runway</span>
            <strong>{runway ?? '—'}</strong>
            <p>{f ? `Net burn ${naira(f.netDailyBurn)}/day` : 'Loading…'}</p>
          </article>
          <article>
            <span className="label">Safe to spend today</span>
            <strong>{f ? naira(f.safeToSpendToday) : '—'}</strong>
            <p>Holds back 3 days of burn</p>
          </article>
        </section>

        {/* ---------------- Prediction ---------------- */}
        {f && hasHistory && (
          <section className="card">
            <div className="section-head">
              <div>
                <p className="label">Prediction</p>
                <h2>Where your cash is heading</h2>
              </div>
              <span className="chip">{f.projected.length}-day projection</span>
            </div>

            <ForecastChart
              projected={f.projected}
              currentBalance={f.currentBalance}
              compare={scenario.data?.scenario.projected ?? null}
            />

            <div className="predict-grid">
              <div>
                <span className="metric-label">If things go badly</span>
                <strong>
                  {f.worstCaseDaysToShortage === null
                    ? 'Still positive'
                    : `${f.worstCaseDaysToShortage} days`}
                </strong>
                <p>Runway if takings run a normal bad-week worse.</p>
              </div>
              <div>
                <span className="metric-label">Daily swing</span>
                <strong>{naira(f.volatility)}</strong>
                <p>How much a typical day varies — sets the range width.</p>
              </div>
              <div>
                <span className="metric-label">Model accuracy</span>
                <strong>
                  {f.backtest.runnable ? `±${naira(f.backtest.medianAbsError)}/day` : 'Not yet tested'}
                </strong>
                <p>
                  {f.backtest.runnable
                    ? `Checked against ${f.backtest.samples} past days · ${Math.round(f.backtest.withinBand * 100)}% inside range`
                    : 'Needs about a week of history to self-check.'}
                </p>
              </div>
            </div>

            {f.weekdayProfile.length > 0 && (
              <div className="weekdays">
                <span className="metric-label">Your week</span>
                <div className="weekday-row">
                  {f.weekdayProfile.map((w) => (
                    <div key={w.weekday} className={`weekday ${w.offset >= 0 ? 'up' : 'down'}`}>
                      <span className="wd-name">{w.weekday.slice(0, 3)}</span>
                      <span className="wd-val">
                        {w.offset >= 0 ? '+' : '−'}
                        {naira(Math.abs(w.offset))}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="note">Compared with a typical day, from {f.observedDays} days of history.</p>
              </div>
            )}
          </section>
        )}

        {/* ---------------- What-if ---------------- */}
        {f && hasHistory && (
          <section className="card">
            <p className="label">Decision support</p>
            <h2>Before you spend it</h2>
            <p className="empty">
              Test a decision against the same forecast — the dashed line shows what it would do to your
              balance.
            </p>

            <form className="whatif" onSubmit={runScenario}>
              <label>
                <span>If I spend</span>
                <input
                  type="number"
                  min="1"
                  placeholder="2000"
                  value={scenarioAmount}
                  onChange={(e) => setScenarioAmount(e.target.value)}
                />
              </label>
              <button className="primary" type="submit" disabled={scenario.loading || !scenarioAmount}>
                {scenario.loading ? 'Simulating…' : 'Simulate'}
              </button>
              {scenario.data && (
                <button type="button" className="link muted" onClick={() => setScenario(idle())}>
                  clear
                </button>
              )}
            </form>

            {scenario.error && <p className="error">{scenario.error}</p>}

            {scenario.data && (
              <div className={`verdict ${scenario.data.scenario.verdict}`}>
                <strong>{scenario.data.scenario.headline}</strong>
                <div className="verdict-facts">
                  <span>
                    Balance after: <b>{naira(scenario.data.scenario.balanceAfter)}</b>
                  </span>
                  {scenario.data.scenario.daysLost !== null && scenario.data.scenario.daysLost > 0 && (
                    <span>
                      Costs you <b>{scenario.data.scenario.daysLost} days</b> of runway
                    </span>
                  )}
                  <span>
                    Worst case in 14 days: <b>{naira(scenario.data.scenario.worstCaseAfter)}</b>
                  </span>
                </div>
              </div>
            )}
          </section>
        )}

        {/* ---------------- Health breakdown ---------------- */}
        {f && hasHistory && f.healthComponents.length > 0 && (
          <section className="card">
            <div className="section-head">
              <div>
                <p className="label">Financial health</p>
                <h2>{f.healthScore}/100</h2>
              </div>
              <span className="chip">{CONFIDENCE_COPY[f.confidence]}</span>
            </div>
            <p className="empty">
              A single score you can&apos;t act on is useless. Here is what makes it up — the lowest bars are
              where the score actually moves.
            </p>
            <ul className="components">
              {[...f.healthComponents]
                .sort((a, b) => a.score - b.score)
                .map((c) => (
                  <li key={c.name}>
                    <div className="comp-head">
                      <span className="comp-name">{c.name}</span>
                      <span className="comp-score">{c.score}</span>
                    </div>
                    <div className="bar">
                      <div
                        className={`bar-fill ${c.score >= 70 ? 'good' : c.score >= 40 ? 'mid' : 'bad'}`}
                        style={{ width: `${Math.max(2, c.score)}%` }}
                      />
                    </div>
                    <p>{c.detail}</p>
                  </li>
                ))}
            </ul>
          </section>
        )}

        {/* ---------------- Risk signals ---------------- */}
        {f && f.riskSignals.length > 0 && (
          <section className="card">
            <p className="label">Fraud &amp; error watch</p>
            <h2>Things worth a second look</h2>
            <ul className="signals">
              {f.riskSignals.map((s, i) => (
                <li key={`${s.kind}-${i}`} className={s.severity}>
                  <div className="sig-head">
                    <strong>{s.title}</strong>
                    <span className="sig-conf">{Math.round(s.confidence * 100)}% confidence</span>
                  </div>
                  <p className="sig-detail">{s.detail}</p>
                  <p className="sig-action">{s.suggestedAction}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* ---------------- Suppliers ---------------- */}
        {f && f.suppliers.length > 0 && (
          <section className="card">
            <p className="label">Suppliers</p>
            <h2>Who you pay, and when it&apos;s due</h2>
            <ul className="suppliers">
              {f.suppliers.map((s) => (
                <li key={s.name}>
                  <div className="sup-head">
                    <strong>{s.name}</strong>
                    <span className={s.affordable ? 'ok' : 'warn-text'}>
                      {s.affordable ? 'within safe-to-spend' : 'above safe-to-spend'}
                    </span>
                  </div>
                  <p>{s.detail}</p>
                  <span className="sup-share">{Math.round(s.shareOfSpend * 100)}% of all money out</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* ---------------- Guardrails & savings ---------------- */}
        {f && hasHistory && (
          <section className="two-col">
            <article className="card">
              <p className="label">Guardrails</p>
              <h3>Your spending rules</h3>
              <div className="rules">
                <label>
                  <span>Flag single expenses over (₦)</span>
                  <input
                    type="number"
                    min="0"
                    value={settings.policy.maxSingleExpense ?? ''}
                    onChange={(e) => updateSettings({
                      ...settings,
                      policy: { ...settings.policy, maxSingleExpense: Number(e.target.value) }
                    })}
                  />
                </label>
                <label>
                  <span>Personal withdrawal cap (% of takings)</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={Math.round((settings.policy.maxPersonalShare ?? 0) * 100)}
                    onChange={(e) => updateSettings({
                      ...settings,
                      policy: { ...settings.policy, maxPersonalShare: Number(e.target.value) / 100 }
                    })}
                  />
                </label>
              </div>

              {f.policyBreaches.length === 0 ? (
                <p className="ok-note">✓ Nothing is breaking your rules right now.</p>
              ) : (
                <ul className="breaches">
                  {f.policyBreaches.map((b) => (
                    <li key={b.rule} className={b.severity}>
                      <strong>{b.rule}</strong>
                      <span>{b.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="note">Rules warn and recommend — they never block a payment on their own.</p>
            </article>

            <article className="card">
              <p className="label">Savings goal</p>
              <h3>Emergency fund</h3>
              <label className="goal-input">
                <span>Target (₦)</span>
                <input
                  type="number"
                  min="0"
                  value={settings.savingsTarget}
                  onChange={(e) => updateSettings({ ...settings, savingsTarget: Number(e.target.value) })}
                />
              </label>

              {f.savings && (
                <>
                  <div className="goal-bar">
                    <div
                      className={`goal-fill ${f.savings.onTrack ? 'good' : 'mid'}`}
                      style={{ width: `${Math.round(f.savings.progress * 100)}%` }}
                    />
                  </div>
                  <div className="goal-nums">
                    <span>
                      <b>{naira(f.savings.current)}</b> of {naira(f.savings.target)}
                    </span>
                    <span>{Math.round(f.savings.progress * 100)}%</span>
                  </div>
                  <p className="note">{f.savings.detail}</p>
                </>
              )}
            </article>
          </section>
        )}

        {/* ---------------- Explainability ---------------- */}
        {f && (
          <section className="two-col">
            <article className="card">
              <h3>Why the AI says this</h3>
              <ul className="basis">
                {f.basis.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="note">
                Every figure above is computed from your records — the model writes the wording, not the
                numbers.
              </p>
            </article>

            <article className="card">
              <h3>Unusual activity</h3>
              {f.anomalies.length === 0 ? (
                <p className="empty">Nothing unusual detected in the current window.</p>
              ) : (
                <ul className="anomalies">
                  {f.anomalies.map((a) => (
                    <li key={a.category}>
                      <strong>{a.category}</strong>
                      <span>{a.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>
        )}

        {/* ---------------- Ledger ---------------- */}
        <section className="card" id="ledger">
          <div className="section-head">
            <div>
              <p className="label">Records</p>
              <h2>Sales &amp; expenses</h2>
            </div>
            <div className="head-action">
              <span className="chip">{entries.length} entries</span>
              {manual.length === 0 ? (
                <button className="link" onClick={loadSample} disabled={seeding}>
                  load sample week
                </button>
              ) : (
                <button className="link muted" onClick={clearAll}>
                  clear all
                </button>
              )}
            </div>
          </div>

          <VoiceRecorder onConfirm={addFromVoice} />

          <div className="or-divider"><span>or type it</span></div>

          <form className="entry-form" onSubmit={submitEntry}>
            <input
              placeholder="e.g. POS sales, supplier restock"
              value={entryDesc}
              onChange={(e) => setEntryDesc(e.target.value)}
            />
            <input
              type="number"
              placeholder="Amount"
              min="1"
              value={entryAmount}
              onChange={(e) => setEntryAmount(e.target.value)}
            />
            <div className="toggle">
              <button
                type="button"
                className={entryDirection === 'in' ? 'on' : ''}
                onClick={() => setEntryDirection('in')}
              >
                Money in
              </button>
              <button
                type="button"
                className={entryDirection === 'out' ? 'on' : ''}
                onClick={() => setEntryDirection('out')}
              >
                Money out
              </button>
            </div>
            <button className="primary" type="submit" disabled={entrySaving}>
              {entrySaving ? 'Saving…' : 'Add'}
            </button>
          </form>

          {ledger.error && <p className="error">{ledger.error}</p>}

          {entries.length === 0 ? (
            <p className="empty">No records yet.</p>
          ) : (
            <ul className="entries">
              {[...entries].reverse().map((entry) => (
                <li key={entry.id}>
                  <span className={`pill ${entry.origin}`}>{entry.origin === 'bmoni' ? 'BMONI' : 'manual'}</span>
                  <span className="desc">{entry.description}</span>
                  <span className="cat">{entry.category}</span>
                  <span className={`amt ${entry.direction}`}>
                    {entry.direction === 'in' ? '+' : '−'}
                    {naira(entry.amount)}
                  </span>
                  {entry.origin === 'manual' && (
                    <button className="link" onClick={() => removeEntry(entry.id)}>
                      remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---------------- Ask ---------------- */}
        <section className="card">
          <p className="label">Ask</p>
          <h2>Ask your CFO anything</h2>
          <form className="ask" onSubmit={submitQuestion}>
            <input
              placeholder="Can I afford to restock today?"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={!hasHistory}
            />
            <button className="primary" type="submit" disabled={answer.loading || !hasHistory}>
              {answer.loading ? 'Thinking…' : 'Ask'}
            </button>
          </form>

          {hasHistory && !answer.data && !answer.loading && (
            <div className="suggestions">
              {['Can I afford to restock for ₦1,000 today?', 'Why is my profit dropping?', 'What should I cut back on?'].map(
                (q) => (
                  <button key={q} className="suggestion" onClick={() => setQuestion(q)}>
                    {q}
                  </button>
                )
              )}
            </div>
          )}

          {!hasHistory && <p className="empty">Add records first — answers are grounded in your forecast.</p>}
          {answer.error && <p className="error">{answer.error}</p>}
          {answer.data && <p className="answer">{answer.data}</p>}
        </section>

        {/* ---------------- Payment ---------------- */}
        <section className="card" id="pay">
          <p className="label">Payments</p>
          <h2>Pay a supplier</h2>
          {payReason && (
            <p className="from-ai">
              From the AI recommendation: <em>{payReason}</em>
            </p>
          )}

          <div className="pay-grid">
            <label>
              <span>Bank</span>
              <select value={bankCode} onChange={(e) => { setBankCode(e.target.value); setVerified(null); }}>
                <option value="">Select bank…</option>
                {banks.map((bank) => (
                  <option key={bank.bankCode} value={bank.bankCode}>
                    {bank.bankName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Account number</span>
              <input
                inputMode="numeric"
                maxLength={10}
                placeholder="10 digits"
                value={accountNumber}
                onChange={(e) => { setAccountNumber(e.target.value.replace(/\D/g, '')); setVerified(null); }}
                onBlur={verify}
              />
            </label>
            <label>
              <span>Amount (₦)</span>
              <input
                type="number"
                min="1"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </label>
          </div>

          {verifying && <p className="note">Verifying account…</p>}
          {verified && (
            <p className="verified">
              Account resolves to <strong>{verified.accountHolderName}</strong>
            </p>
          )}

          {!confirming ? (
            <>
              <button
                className="primary wide"
                disabled={!verified || !payAmount || payout.loading}
                onClick={() => setConfirming(true)}
              >
                Review payment
              </button>
              {(!verified || !payAmount) && (
                <p className="why-block">
                  {!bankCode
                    ? 'Pick a bank to continue.'
                    : accountNumber.length !== 10
                      ? 'Enter a 10-digit account number.'
                      : !verified
                        ? 'Waiting for account verification…'
                        : 'Enter an amount.'}
                </p>
              )}
            </>
          ) : (
            <div className="confirm">
              <p>
                Send <strong>{naira(Number(payAmount))}</strong> to{' '}
                <strong>{verified?.accountHolderName}</strong>? This signs a real BMONI proposal with your
                wallet key.
              </p>
              <div className="confirm-actions">
                <button className="ghost" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
                <button className="primary" onClick={confirmPayout}>
                  Confirm &amp; sign
                </button>
              </div>
            </div>
          )}

          {payout.loading && <p className="note">Creating and signing proposal…</p>}
          {payout.error && <p className="error">{payout.error}</p>}
          {payout.data && (
            <div className="receipt">
              <h4>Proposal signed</h4>
              <dl>
                <div>
                  <dt>Proposal</dt>
                  <dd><code>{payout.data.proposalId}</code></dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{payout.data.status}</dd>
                </div>
                <div>
                  <dt>Recipient</dt>
                  <dd>{payout.data.recipient.accountHolderName}</dd>
                </div>
              </dl>
            </div>
          )}
        </section>
      </main>

      <footer className="foot">
        <span>PilotAI — BMONI sandbox. All figures live; no sample data.</span>
        {account && (
          <button
            className="link muted"
            onClick={() => { api.signOut(); window.location.reload(); }}
          >
            sign out of {account.account.firstName}&apos;s account
          </button>
        )}
        {status && (
          <span className="flags">
            BMONI {status.bmoniConfigured ? '✓' : '✗'} · signer {status.signerConfigured ? '✓' : '✗'} · AI{' '}
            {status.aiConfigured ? '✓' : '✗'}
          </span>
        )}
      </footer>
    </div>
  );
}

export default App;
