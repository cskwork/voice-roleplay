# Features

The app's interface is in Korean because it is built for Korean learners. The conversation is in English.
Every screenshot below is real app output; for the captures, the learner's lines were spoken by macOS `say`.

<p align="center">
  <img src="../site/img/desktop-talk.webp" width="860" alt="Realtime roleplay in the cafe scenario: conversation goals ticked off on the left, the learner and the AI barista taking turns on the right, and a barge-in button lit while the AI speaks.">
</p>

## Realtime roleplay

- **Live captions.** Your words appear while you speak and settle into the final transcript when you pause.
- **A natural voice.** Replies stream sentence by sentence through CosyVoice3, so the AI starts talking before the whole answer exists.
- **Barge-in.** Start talking while the AI speaks and it stops, marks where it stopped and listens. Only the words it actually said stay in the history.
- **Hint ladder.** Stuck? Take one step at a time: the Korean meaning of the AI's last line, then key words, then a full example sentence.
- **Goals and a session summary.** Each scenario has goals that tick off as you reach them. Afterwards you see what you said and a more natural way to say a line, with a "say it again" drill. An unsaved summary stays available for 15 minutes, also after reloading the page.
- **Type instead.** No microphone, or a quiet room? Start without one, or switch between talking and typing in the middle of a conversation. The AI still answers out loud, and typed lines are marked as typed.

## A call with Haemjji

The home screen starts a short video-style call with Haemjji, a cartoon hamster, about an everyday topic. Press one button to speak, press it again to send; your words appear while you talk. Calls are never graded, give no expression suggestions and are not stored. For suggestions on your own sentences, talk through one of the situations.

## Recorded practice

- Read a sentence, shadow the model voice, answer freely, or roleplay turn by turn. You get a transcript and written feedback on grammar and phrasing.
- With the optional word-timing worker: tap any word to hear your take next to the model voice, and compare pitch contours. This is a reference for your ear. There is **no pronunciation score**.

| Live captions | Barge-in | Summary and "say it again" | My take vs model voice |
|---|---|---|---|
| <img src="../site/img/phone-t2-partial.webp" width="200" alt="A live caption 'Could I…' shown as a dashed line while the learner is still talking."> | <img src="../site/img/phone-barge-cancelled.webp" width="200" alt="The AI's line marked 'stopped while speaking' with a 'stopped here' marker, and the learner's new line being recognised."> | <img src="../site/img/phone-summary-feedback.webp" width="200" alt="Session summary with three goals reached and a suggestion to say 'I'd like to pay with my phone.'"> | <img src="../site/img/phone-result-pron.webp" width="200" alt="Recorded-practice result with per-word 'my take' and 'model voice' buttons and a pitch contour labelled reference only, not a score."> |

## Review

With history on, suggested expressions come back after 1, 3, 7 and 14 days. You see only first letters, say the sentence, then check it. The same screen keeps every saved expression and the full script of past conversations, each of which can be deleted on its own, and downloads the history as Markdown or JSON.

Eight situations so far: ordering at a cafe, asking for directions, hotel check-in, a job interview, meeting a new friend, choosing snacks, making weekend plans and finding a lost item. Their sentences and translations are drafts that still need native-speaker review ([`content/README.md`](../content/README.md)).

## Roadmap

From [`docs/TRIAGE.md`](TRIAGE.md) (Korean):

- [ ] A consented Korean-learner speech set (target: 20+ speakers, 400 utterances) with human ratings from at least two raters, to validate pronunciation feedback before any score or band is shown
- [ ] Faster reply start (currently p50 3.26 s against a 2 s target) and fewer TTS stalls in long replies
- [ ] Native-speaker and translator review of every scenario, translation and model expression
- [ ] Short articulation guides for sounds Korean speakers often find hard (r/l, f/p, v/b, th), after review
- [ ] A test run on Linux with an NVIDIA GPU
- [ ] Real microphone and speaker device smoke tests
