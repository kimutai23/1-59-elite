# 1:159 Elite — Roadmap

These are the slides-only ideas from the brief. None of them are built in the
MVP; this file explains what each one is, why it matters for Kenyan coaches, and
what it would take to ship it.

The MVP deliberately proves one loop: **film → measure → compare with the
athlete's own baseline → flag the coach**. Everything below extends that loop
rather than replacing it.

---

## 1. Training log via USSD / SMS (Africa's Talking)

**Problem.** Many athletes in a training group have a feature phone, no
smartphone and no data bundle. Today only the coach can enter the daily log, so
logs are skipped exactly when the athlete is most at risk.

**Proposal.** A USSD menu and an SMS keyword flow on Africa's Talking:

```
*159# → 1 Today's run  2 How do I feel?  3 My last check-in
1 → distance? → type (easy/tempo/intervals/long/rest) → effort 1-10
2 → sleep hours → pain yes/no → where → mood 1-5
```

A session-initiated USSD flow works on any handset with no app and no data.
Replies are parsed into the same `training_logs` table the dashboard already
reads, so the traffic-light logic needs no change.

**What it takes.** An Africa's Talking shortcode/account, a `/api/logs/sms`
webhook that maps the phone number to an athlete, input validation for
free-text Swahili, and per-athlete phone numbers. Roughly 2–3 days.

**Risks.** USSD costs per session; SMS parsing needs tolerant handling of
Swahili/English mixes and typos; athletes may share phones.

---

## 2. Offline recording and on-device analysis on low-end Android

**Problem.** Venues have patchy connectivity, and uploading video costs money.
Coaches want an answer while the athlete is still standing there.

**Proposal.** An Android app that records the clip and runs pose estimation
on-device (MediaPipe Tasks / TFLite pose landmarker), applying the same
`metrics.py` maths on the phone. Results queue locally and sync when the phone
reaches wifi.

**What it takes.** Port the metric code to Kotlin or run it through a small
cross-platform layer (Kotlin Multiplatform / Flutter FFI). Swap the FastAPI
analysis for TFLite GPU delegate, keep the same JSON schema so the server
accepts both. Benchmark on a 3 GB Android Go device: target under 15 s per 10 s
clip at 480p.

**Risks.** Low-end CPUs will need a lighter model and lower resolution; accuracy
should be validated against the server pipeline before mixing the two.

---

## 3. Machine-learning injury-risk model on real longitudinal data

**Problem.** Today's traffic light is transparent rule-based logic on a handful
of metrics plus the log. It cannot weigh combinations the way real data can.

**Proposal.** Once the system has months of sessions, logs and (with consent)
coach-confirmed "athlete had to stop training" events, train a survival or
gradient-boosted model that predicts **time to a training interruption** — not
"injury". Keep it explainable: SHAP values per athlete so the coach still gets
"why".

**What it takes.** A data licence and consent flow, at least 6–12 months of
longitudinal data with outcome labels, careful handling of class imbalance, and
a prospective validation period before it can influence a flag. The
`athletes`/`sessions`/`training_logs` schema is already the right shape to
collect this.

**Risks.** Labels are sparse and biased (only some injuries get reported);
small clubs produce tiny datasets; a black-box risk score conflicts with the
"coach decides" principle unless it stays explainable.

---

## 4. Athlete wellbeing check-ins and counselling referrals

**Problem.** Form drift is often a symptom — poor sleep, life stress, food
insecurity, menstrual cycle, mental health. A coach is not a clinician.

**Proposal.** A weekly 30-second wellbeing check-in from the athlete (mood,
sleep, pain, stress, "anything you want to talk about"), visible to the coach
only as a trend. When several signals coincide, the app offers a **directory of
local counselling and sports-medicine contacts** rather than advice, with an
opt-in referral the athlete controls.

**What it takes.** Safeguarding policy, consent and data-minimisation review,
a curated referral directory for Uasin Gishu county, and a trained contact at
each partner clinic. Ideally built with a local health partner.

**Risks.** Sensitive data on shared devices; language and stigma; the system
must never appear to diagnose or to share private answers without consent.

---

## 5. Swahili / Kalenjin voice-note feedback

**Problem.** Text cues assume literacy in English and are easy to ignore. Many
athletes respond far better to a 15-second voice note in their first language.

**Proposal.** Turn each cue into a short spoken clip in Swahili and Kalenjin —
either recorded once by a coach (template library) or generated with an
on-device TTS voice — played from the athlete's session page and shareable over
WhatsApp.

**What it takes.** A cue-to-audio template library (record 20–30 clips with a
coach), an audio player in the mobile UI, and Kalenjin translations reviewed by
native speakers. Deliberately **not** generative advice: fixed, coach-approved
phrases only.

**Risks.** Kalenjin TTS quality is poor or unavailable, so recorded templates
are the realistic path; dialect differences within the region; file size on slow
networks (keep clips under 200 KB).

---

## Sequencing (post-hackathon)

1. **USSD log** — biggest reach per week of work; unblocks athletes without
   smartphones.
2. **Voice-note cues** — cheap, high emotional impact, no new infrastructure.
3. **Android app with offline analysis** — removes the cost and latency of
   uploads at the track.
4. **Wellbeing check-ins + referral directory** — needs a health partner first.
5. **ML risk model** — only once a year of clean longitudinal data exists;
   rules stay the default until the model beats them in prospective validation.

Every step keeps the same contract: the system flags and explains in careful
language, and the coach makes the decision.
