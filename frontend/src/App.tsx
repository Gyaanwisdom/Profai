import { useEffect, useMemo, useState } from 'react';
import { BalanceResponse, Transaction, getBalance, getPaymentStatus, getTransactions, initiatePayment, linkWallet } from './api';

const sampleTransactions: Transaction[] = [
  { id: 'txn-1', date: 'Today', description: 'Sale from retail counter', amount: 32500, type: 'credit' },
  { id: 'txn-2', date: 'Today', description: 'Transport cost', amount: 4600, type: 'debit' },
  { id: 'txn-3', date: 'Yesterday', description: 'Supplier payment', amount: 12500, type: 'debit' },
  { id: 'txn-4', date: 'Yesterday', description: 'Personal withdrawal', amount: 9000, type: 'debit' },
  { id: 'txn-5', date: '2 days ago', description: 'Bulk stock restock', amount: 78000, type: 'debit' },
  { id: 'txn-6', date: '3 days ago', description: 'Customer payment', amount: 18000, type: 'credit' }
];

function App() {
  const [balance, setBalance] = useState<BalanceResponse | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('Ready');
  const [isLoading, setIsLoading] = useState(false);
  const [recipient, setRecipient] = useState('sandbox-merchant');
  const [amount, setAmount] = useState(4200);
  const [walletConnected, setWalletConnected] = useState(false);
  const [assistantInput, setAssistantInput] = useState('What should I do today?');
  const [assistantReply, setAssistantReply] = useState('Ask the CFO layer about spend, stock, or credit risk.');
  const [scenarioAmount, setScenarioAmount] = useState(50000);
  const [scenarioDays, setScenarioDays] = useState(3);
  const [policyLimit, setPolicyLimit] = useState(10000);
  const [policyWithdrawalPercent, setPolicyWithdrawalPercent] = useState(20);
  const [policyOverdueDays, setPolicyOverdueDays] = useState(3);

  useEffect(() => {
    loadBalance();
  }, []);

  const visibleTransactions = transactions.length ? transactions : sampleTransactions;
  const currentBalance: BalanceResponse = balance ?? { currency: 'NGN', amount: 420000, available: 184500 };

  const insight = useMemo(() => {
    const totalDebit = visibleTransactions.filter((tx) => tx.type === 'debit').reduce((sum, tx) => sum + tx.amount, 0);
    const burnRate = totalDebit / Math.max(visibleTransactions.length, 1);
    const buffer = currentBalance.available - burnRate * 3;
    const daysToShortage = Math.max(0, Math.floor(currentBalance.available / Math.max(burnRate, 1)));
    const safeToSpend = Math.max(0, currentBalance.available - Math.max(1500, burnRate * 2));
    const healthScore = Math.max(55, Math.min(96, Math.round(85 + buffer / 200)));
    const restockAdvice = buffer < 0
      ? 'Restock earlier than usual to protect continuity and prevent stock-outs.'
      : 'Your runway supports a steady restock rhythm without overcommitting cash.';
    const leakageSignal = totalDebit > 3500
      ? 'A notable share of spending appears concentrated in recurring debits; review margin leakage.'
      : 'Spending is disciplined; leakage signals remain low.';
    const creditRisk = daysToShortage < 7
      ? 'Credit risk is rising; tighten customer terms and preserve liquidity.'
      : 'Credit exposure is manageable with current cashflow strength.';

    return {
      healthScore,
      daysToShortage,
      safeToSpend,
      recommendation: buffer < 0
        ? 'Cashflow alert: available funds may not cover the next operating cycle. Reduce discretionary spend and protect stock.'
        : 'Cashflow is healthy. Your current balance supports the next operating cycle with room to act.',
      restockAdvice,
      leakageSignal,
      creditRisk
    };
  }, [currentBalance.available, visibleTransactions]);

  const scenarioResult = useMemo(() => {
    const projectedBalance = currentBalance.available - scenarioAmount;
    const projectedRunway = projectedBalance / Math.max(1, currentBalance.available / Math.max(7, scenarioDays));
    const isSafe = projectedBalance > 0 && projectedBalance > 15000;

    return {
      projectedBalance,
      projectedRunway,
      status: isSafe ? 'Still workable' : 'Risky move',
      narrative: isSafe
        ? `This purchase would leave about NGN ${projectedBalance.toLocaleString()} available and still preserve flexibility for the next ${scenarioDays} days.`
        : `This purchase would compress liquidity quickly. Delay it or split it into smaller steps.`
    };
  }, [currentBalance.available, scenarioAmount, scenarioDays]);

  const bmoniFlow = useMemo(() => [
    {
      title: 'Create the sandbox user',
      detail: 'Register a unique test profile with email and phone so later BMONI requests can reference the returned user ID.',
      status: 'Ready'
    },
    {
      title: 'Create the wallet',
      detail: 'Use the owner-proof challenge and managed smart wallet flow with CNGN to prepare a self-custodied wallet.',
      status: walletConnected ? 'Connected' : 'Pending link'
    },
    {
      title: 'Complete KYC',
      detail: 'Follow the sandbox KYC flow with the test BVN and confirm onboarding status before any money movement.',
      status: 'Sandbox-ready'
    },
    {
      title: 'Activate the NGN rail',
      detail: 'Start Nigeria onboarding to enable wallet balances, deposits, withdrawals, and transfer activity in the demo.',
      status: 'Recommended'
    },
    {
      title: 'Request test funds',
      detail: 'Ask the hackathon team for CNGN test funds so the sandbox wallet can support a realistic live payment flow.',
      status: 'Needed for full demo'
    }
  ], [walletConnected]);

  const explainability = useMemo(() => [
    `The plan is based on ${visibleTransactions.length} recent operating transactions and current available cash.`,
    `Your runway is currently about ${insight.daysToShortage} days, so the AI is protecting the next operating cycle before recommending a move.`,
    `The restock suggestion is driven by the current burn rate and the buffer between cash on hand and expected outflows.`
  ], [visibleTransactions.length, insight.daysToShortage]);

  const policyAlerts = useMemo(() => {
    const alerts = [] as Array<{ title: string; detail: string; severity: 'High' | 'Medium' }>;

    if (scenarioAmount > policyLimit) {
      alerts.push({
        title: 'Large purchase guardrail',
        detail: `A purchase above NGN ${policyLimit.toLocaleString()} should be reviewed before it posts.`,
        severity: 'High'
      });
    }

    const personalWithdrawal = visibleTransactions.find((tx) => tx.description.toLowerCase().includes('withdrawal'));
    if (personalWithdrawal && (personalWithdrawal.amount / Math.max(currentBalance.available, 1)) * 100 > policyWithdrawalPercent) {
      alerts.push({
        title: 'Soft block for personal withdrawals',
        detail: `This withdrawal exceeds the ${policyWithdrawalPercent}% guardrail and should need approval.`,
        severity: 'Medium'
      });
    }

    if (policyOverdueDays <= 3) {
      alerts.push({
        title: 'Overdue payment reminder',
        detail: 'The policy is set to notify the owner if supplier payments become overdue within the next few days.',
        severity: 'Medium'
      });
    }

    return alerts;
  }, [currentBalance.available, policyLimit, policyOverdueDays, policyWithdrawalPercent, scenarioAmount, visibleTransactions]);

  const anomalySignals = useMemo(() => {
    const sorted = [...visibleTransactions].sort((a, b) => b.amount - a.amount);
    const highValue = sorted[0];
    const duplicateLike = visibleTransactions.filter((tx) => tx.description.toLowerCase().includes('payment')).length > 2;

    const signals = [] as Array<{ title: string; detail: string; confidence: string }>;

    if (highValue && highValue.amount > 60000) {
      signals.push({
        title: 'Unusual large outflow',
        detail: `${highValue.description} is unusually large relative to recent activity.`,
        confidence: 'High'
      });
    }

    if (duplicateLike) {
      signals.push({
        title: 'Repeated payment pattern',
        detail: 'Multiple similar payments were detected in a short window; review for copy-paste or duplicate submission.',
        confidence: 'Medium'
      });
    }

    if (!signals.length) {
      signals.push({
        title: 'No suspicious pattern detected',
        detail: 'Current activity looks normal, but the monitor stays active for unusual changes.',
        confidence: 'Low'
      });
    }

    return signals;
  }, [visibleTransactions]);

  const loadBalance = async () => {
    setIsLoading(true);
    try {
      const data = await getBalance();
      setBalance(data);
      setStatusMessage('Balance loaded');
    } catch {
      setStatusMessage('Balance fetch failed');
    } finally {
      setIsLoading(false);
    }
  };

  const loadTransactions = async () => {
    setIsLoading(true);
    try {
      const data = await getTransactions();
      setTransactions(data);
      setStatusMessage('Transactions loaded');
    } catch {
      setStatusMessage('Transactions fetch failed');
    } finally {
      setIsLoading(false);
    }
  };

  const connectWallet = async () => {
    try {
      const data = await linkWallet();
      const fallbackUrl = 'https://embedded-dev.bmoni.com/docs';
      const candidate = data?.loginUrl?.trim() || fallbackUrl;

      try {
        const url = new URL(candidate);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          throw new Error('Unsupported scheme');
        }

        const newWindow = window.open(url.toString(), '_blank', 'noopener,noreferrer');
        if (!newWindow) {
          window.location.assign(url.toString());
        }
        setWalletConnected(true);
        setStatusMessage('Sandbox wallet setup opened. Follow the BMONI flow in the new tab if needed.');
      } catch {
        const newWindow = window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
        if (!newWindow) {
          window.location.assign(fallbackUrl);
        }
        setStatusMessage('The sandbox link was unavailable, so the BMONI docs were opened instead.');
      }
    } catch {
      setStatusMessage('Wallet link failed');
    }
  };

  const handlePayment = async () => {
    if (!recipient.trim() || amount <= 0) {
      setStatusMessage('Enter a valid recipient and amount.');
      return;
    }

    setIsLoading(true);
    try {
      const payment = await initiatePayment({ recipient, amount });
      setPaymentId(payment.paymentId);
      setStatusMessage(payment.message);
    } catch {
      setStatusMessage('Payment initiation failed');
    } finally {
      setIsLoading(false);
    }
  };

  const refreshStatus = async () => {
    if (!paymentId) {
      setStatusMessage('No payment to refresh.');
      return;
    }

    try {
      const status = await getPaymentStatus(paymentId);
      setStatusMessage(`${status.message} (status: ${status.status})`);
    } catch {
      setStatusMessage('Payment status refresh failed');
    }
  };

  const askAssistant = () => {
    const input = assistantInput.toLowerCase();

    if (input.includes('restock')) {
      setAssistantReply(`Restock recommendation: ${insight.restockAdvice}`);
    } else if (input.includes('risk')) {
      setAssistantReply(`Credit view: ${insight.creditRisk}`);
    } else if (input.includes('leak')) {
      setAssistantReply(`Leakage signal: ${insight.leakageSignal}`);
    } else {
      setAssistantReply(`Daily brief: ${insight.recommendation} Safe to spend about NGN ${insight.safeToSpend.toLocaleString()} today.`);
    }
  };

  const balanceDisplay = balance
    ? `${balance.currency} ${balance.amount.toLocaleString()}`
    : 'Not loaded';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <div className="brand-mark">AI</div>
          <div>
            <div className="brand-name">ProFai</div>
            <div className="brand-subtitle">BMONI-powered AI CFO workspace</div>
          </div>
        </div>
        <nav>
          <a href="#overview">Home</a>
          <a href="#wallet">Wallet</a>
          <a href="#insights">Insights</a>
          <a href="#payments">Payments</a>
        </nav>
      </header>

      <main>
        <section className="hero" id="overview">
          <div className="hero-copy">
            <p className="hero-tag">BMONI sandbox + AI intelligence</p>
            <h1>Know what is about to happen, and what to do next.</h1>
            <p>
              ProFai turns BMONI sandbox wallet activity into a clear operating routine with cashflow forecasts, spend guidance, and one-tap payment execution.
            </p>
            <div className="hero-actions">
              <button onClick={connectWallet}>Connect wallet</button>
              <button className="secondary" onClick={loadTransactions}>View activity</button>
            </div>
            <div className="hero-meta">
              <span>What-if simulation</span>
              <span>Explainable AI</span>
              <span>Live sandbox flow</span>
            </div>
          </div>

          <aside className="hero-panel">
            <div className="status-card">
              <div>
                <span className="label">Workspace status</span>
                <h2>{walletConnected ? 'Connected' : 'Ready to connect'}</h2>
              </div>
              <div className="status-pill">AI briefing</div>
            </div>

            <div className="hero-stats">
              <div>
                <strong>Financial health</strong>
                <p>{insight.healthScore}/100</p>
              </div>
              <div>
                <strong>Days to shortage</strong>
                <p>{insight.daysToShortage} days</p>
              </div>
              <div>
                <strong>Safe to spend</strong>
                <p>NGN {insight.safeToSpend.toLocaleString()}</p>
              </div>
            </div>
          </aside>
        </section>

        <section className="command-center" id="insights">
          <div className="command-header">
            <div>
              <p className="section-label">AI CFO command center</p>
              <h2>Today&apos;s brief</h2>
            </div>
            <div className="command-badge">Auto-generated insight</div>
          </div>

          <div className="metric-grid">
            <article className="metric-card">
              <span className="metric-label">Financial health score</span>
              <strong>{insight.healthScore}/100</strong>
              <p>Built from runway, liquidity, and recent spend behaviour.</p>
            </article>
            <article className="metric-card">
              <span className="metric-label">Days to shortage</span>
              <strong>{insight.daysToShortage} days</strong>
              <p>Current runway based on observed outflow pace.</p>
            </article>
            <article className="metric-card">
              <span className="metric-label">Safe to spend</span>
              <strong>NGN {insight.safeToSpend.toLocaleString()}</strong>
              <p>Protecting the next operating cycle while staying responsive.</p>
            </article>
          </div>

          <div className="insight-strip">
            <div>
              <h3>Daily spending advisor</h3>
              <p>{insight.recommendation}</p>
            </div>
            <div>
              <h3>Restock intelligence</h3>
              <p>{insight.restockAdvice}</p>
            </div>
          </div>
        </section>

        <section className="bmoni-flow" id="wallet">
          <div className="command-header">
            <div>
              <p className="section-label">BMONI sandbox flow</p>
              <h2>Guided by the hackathon integration path</h2>
            </div>
            <div className="command-badge">Following the sandbox playbook</div>
          </div>

          <div className="flow-grid">
            {bmoniFlow.map((step) => (
              <article key={step.title} className="flow-card">
                <div className="flow-title-row">
                  <h3>{step.title}</h3>
                  <span className="flow-pill">{step.status}</span>
                </div>
                <p>{step.detail}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="feature-grid" id="wallet">
          <article>
            <h3>Smart transaction import</h3>
            <p>Import recent banking movement into a clear operating record without losing context.</p>
          </article>
          <article>
            <h3>Profit leakage detection</h3>
            <p>{insight.leakageSignal}</p>
          </article>
          <article>
            <h3>Credit risk analysis</h3>
            <p>{insight.creditRisk}</p>
          </article>
          <article>
            <h3>Cash flow prediction</h3>
            <p>This workspace forecasts near-term pressure points so teams can act before they become urgent.</p>
          </article>
        </section>

        <section className="assistant-panel" id="assistant">
          <div className="assistant-copy">
            <p className="section-label">AI assistant</p>
            <h2>Ask the CFO layer anything</h2>
            <p>Use it to understand safe spend, stock pressure, and the next best action in plain language.</p>
          </div>
          <div className="assistant-box">
            <textarea
              value={assistantInput}
              onChange={(event) => setAssistantInput(event.target.value)}
              rows={3}
            />
            <button onClick={askAssistant}>Ask AI CFO</button>
            <div className="assistant-response">{assistantReply}</div>
          </div>
        </section>

        <section className="experience-grid">
          <article className="experience-card">
            <div className="card-badge">Real-time scenario simulation</div>
            <h3>What-if planning in seconds</h3>
            <p>Instantly test whether a purchase, payroll move, or stock order will leave the business solvent for the next few days.</p>
            <div className="input-stack">
              <label>
                <span>Purchase amount (NGN)</span>
                <input
                  type="number"
                  value={scenarioAmount}
                  onChange={(event) => setScenarioAmount(Number(event.target.value))}
                  min={1000}
                />
              </label>
              <label>
                <span>Horizon (days)</span>
                <input
                  type="number"
                  value={scenarioDays}
                  onChange={(event) => setScenarioDays(Number(event.target.value))}
                  min={1}
                />
              </label>
            </div>
            <div className="scenario-result">
              <div>
                <span className="metric-label">Projected balance</span>
                <strong>NGN {scenarioResult.projectedBalance.toLocaleString()}</strong>
              </div>
              <div>
                <span className="metric-label">Signal</span>
                <strong>{scenarioResult.status}</strong>
              </div>
            </div>
            <p className="scenario-note">{scenarioResult.narrative}</p>
          </article>

          <article className="experience-card">
            <div className="card-badge">Explainable AI layer</div>
            <h3>Every recommendation has a reason</h3>
            <ul className="signal-list">
              {explainability.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </article>

          <article className="experience-card">
            <div className="card-badge">Autonomous expense policy</div>
            <h3>Guardrails that act before damage</h3>
            <div className="input-stack policy-grid">
              <label>
                <span>Flag purchases above (NGN)</span>
                <input
                  type="number"
                  value={policyLimit}
                  onChange={(event) => setPolicyLimit(Number(event.target.value))}
                  min={1000}
                />
              </label>
              <label>
                <span>Personal withdrawal cap (%)</span>
                <input
                  type="number"
                  value={policyWithdrawalPercent}
                  onChange={(event) => setPolicyWithdrawalPercent(Number(event.target.value))}
                  min={1}
                  max={100}
                />
              </label>
              <label>
                <span>Alert overdue payments in (days)</span>
                <input
                  type="number"
                  value={policyOverdueDays}
                  onChange={(event) => setPolicyOverdueDays(Number(event.target.value))}
                  min={1}
                />
              </label>
            </div>
            <ul className="signal-list">
              {policyAlerts.map((alert) => (
                <li key={alert.title}>
                  <strong>{alert.title}</strong>
                  <span>{alert.detail}</span>
                  <em>{alert.severity}</em>
                </li>
              ))}
            </ul>
          </article>

          <article className="experience-card">
            <div className="card-badge">Fraud & anomaly watch</div>
            <h3>Suspicious activity gets surfaced early</h3>
            <ul className="signal-list">
              {anomalySignals.map((signal) => (
                <li key={signal.title}>
                  <strong>{signal.title}</strong>
                  <span>{signal.detail}</span>
                  <em>{signal.confidence}</em>
                </li>
              ))}
            </ul>
          </article>
        </section>

        <section className="dashboard" id="payments">
          <div className="dashboard-card">
            <h3>Balance</h3>
            <div className="balance-value">
              {isLoading ? 'Loading...' : balanceDisplay}
            </div>
            <div className="balance-details">
              {balance ? `Available: ${balance.currency} ${balance.available.toLocaleString()}` : 'Connect wallet to fetch balance.'}
            </div>
            <button onClick={loadBalance}>Refresh balance</button>
          </div>

          <div className="dashboard-card">
            <h3>Transactions</h3>
            <div className="transactions-list">
              {visibleTransactions.length ? (
                visibleTransactions.map((tx) => (
                  <div key={tx.id} className="transaction-row">
                    <span>{tx.date}</span>
                    <span>{tx.description}</span>
                    <span className={tx.type}>{tx.type === 'debit' ? `- ${tx.amount}` : `+ ${tx.amount}`}</span>
                  </div>
                ))
              ) : (
                <div className="empty-state">No transactions loaded.</div>
              )}
            </div>
            <button onClick={loadTransactions}>Reload activity</button>
          </div>

          <div className="dashboard-card wide" id="insight">
            <h3>Cashflow insight</h3>
            <p>{insight.recommendation}</p>
          </div>

          <div className="dashboard-card wide">
            <h3>Sandbox payment workflow</h3>
            <div className="payment-grid">
              <label>
                <span>Recipient</span>
                <input value={recipient} onChange={(event) => setRecipient(event.target.value)} />
              </label>
              <label>
                <span>Amount (NGN)</span>
                <input
                  type="number"
                  value={amount}
                  onChange={(event) => setAmount(Number(event.target.value))}
                  min={100}
                />
              </label>
            </div>
            <div className="hero-actions">
              <button onClick={handlePayment}>Send payment</button>
              <button onClick={refreshStatus} disabled={!paymentId}>Refresh status</button>
            </div>
            <div className="status-box">{statusMessage}</div>
          </div>
        </section>
      </main>

      <footer>
        <p>ProFai — a secure, polished operating workspace for payments, visibility, and business cashflow confidence.</p>
      </footer>
    </div>
  );
}

export default App;
