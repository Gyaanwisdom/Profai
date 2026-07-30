# PilotAI — 3-minute backup demo

Recorded insurance against a dead sandbox, bad wifi, or a cold start on stage.
The hackathon brief explicitly suggests capturing API responses during
development for exactly this reason.

**Record before you need it.** A backup recorded calmly at 2am beats a live demo
that hangs while a judge watches.

---

## Before you press record

1. Open **https://profai-three.vercel.app** and load it once — clears the cold start.
2. **Create your account** (your name, `08147468266`). The header must read
   *"<name>'s wallet"*, not *"Shared demo wallet"*.
3. Click **Load a sample week**, then **Generate brief** once. Confirm the brief
   returns. Then **clear all** — you want to perform the fill, not arrive at it.
4. Close other tabs. Silence notifications. Full-screen the browser.
5. Screen record at 1080p. Phone camera pointed at a laptop screen reads as
   unprepared.
6. Have the wallet address visible at least once: `0x69bC2CAF…` proves it is real.

**Do not** speed up the brief in post. A real 1.3-second response is the point.

---

## The script

Total 3:00. Timings are cumulative. Narration is what you say, not what you read.

### 0:00 – 0:20 — The problem, in one face

> "This is Amaka. She runs a provision store in Lagos. She takes ₦40,000 on a
> good Saturday and nothing on a Sunday. Every tool she has been offered tells
> her what happened last week. None of them tell her whether she can afford to
> restock tomorrow."

**On screen:** the landing state, header showing the live BMONI wallet.

---

### 0:20 – 0:45 — Voice: the accessibility unlock

> "She would never type a ledger. So she doesn't."

**Do:** hold the mic button, say clearly:
**"I sold drinks for two thousand five hundred naira today."**

Let the transcript appear. Point at it.

> "That's Whisper transcribing, then a model turning the sentence into a record.
> English, Pidgin, Yorùbá and Hausa — tested, not claimed. She checks it, and
> only then is it saved."

**Do:** press Save.

*If the mic fails on the day: click **Load a sample week** instead and say
"here's a week of her records." Never fight hardware on camera.*

---

### 0:45 – 1:15 — The forecast is a forecast

**Do:** click **Load a sample week**. Let the chart draw.

> "Now the part that isn't bookkeeping. This is a projection with an uncertainty
> band — not a line, because a line implies precision this data doesn't support.
> It widens with the square root of time."

**Point at the weekday strip:**

> "It learned her week. Saturdays run about a thousand naira better than a
> typical day, Sundays worse. A flat average predicts a Saturday like a Tuesday
> — for a market trader that's the whole game."

**Point at Model accuracy:**

> "And it grades itself. Walk-forward backtest — predict each past day using
> only the days before it. Typical miss: twenty naira a day, 76% of days inside
> the band. We can tell you how wrong we've been. No bookkeeping app can."

---

### 1:15 – 1:40 — The brief

**Do:** click **Generate brief**. Let it land in real time.

> "One point three seconds."

Read the headline aloud, then:

> "The model writes the sentence. It does not do the arithmetic — every figure
> comes from the forecasting engine, so it can't hallucinate a number. And when
> there's too little history, it says so instead of guessing."

---

### 1:40 – 2:05 — Decision support

**Do:** type **12000** into the what-if box. Click **Simulate**.

> "This is the difference between predicting and advising. She's about to spend
> twelve thousand on stock."

Point at the dashed line and the verdict:

> "Risky — could put her four thousand eight hundred short within two weeks.
> She sees that *before* the money moves, not after."

---

### 2:05 – 2:30 — BMONI: the integration is real

**Do:** click **Act on this →** on a brief action. Scroll to the payment section.

> "The AI recommends. She confirms. Only then does her own wallet key sign."

**Do:** pick a bank, enter an account number, let it verify, press **Review**,
then **Confirm & sign**.

> "That's a real BMONI proposal, cryptographically signed by the key that owns
> her smart wallet. One of one approvals, one of one signatures."

**Say this next line — do not skip it:**

> "Settlement is blocked in the sandbox: the Safe isn't deployed on Base Sepolia
> and KYC is still in review. So the proposal signs and stops there. We're
> showing you the real status rather than a fake success screen."

*Judges trust a team that names its own blocker far more than one that hides it.*

---

### 2:30 – 2:50 — Protection and inclusion

**Do:** scroll to risk signals and guardrails.

> "It caught a duplicate payment at ninety percent confidence — the double-send
> that quietly drains a ten-thousand-naira business. It knows her supplier is
> due today and whether she can cover it. Her rules warn her; they never block
> her."

---

### 2:50 – 3:00 — Close

> "A market trader now has the three things only a funded business gets: an
> accountant who forecasts, a fraud desk that watches, and a CFO who says what
> to do tomorrow. Reachable by speaking Pidgin into a cheap phone. That's
> intelligent money for everyone."

---

## Rules for the take

- **Never say "as you can see."** Point instead.
- **Never apologise for the sandbox.** State the blocker once, plainly, move on.
- **Let silences sit** while something loads. Filling them sounds nervous.
- If something breaks mid-take, **stop and restart**. Do not narrate a recovery.
- Record **two takes**. Keep the second; you'll be looser.

## What to capture as stills, in case even the video fails

- `/api/status` showing all three flags true
- `/api/balance` showing the live ₦10,000
- The signed proposal JSON with `1/1 approvals, 1/1 signatures`
- The backtest line: `±₦20/day, 76% within band`
