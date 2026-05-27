# Korta Algorithm — Explained Like You're 10

Imagine Korta is a video game where every tennis player has a **score number** (like a level in Pokémon). When you win, your number goes up. When you lose, it goes down. The number is supposed to tell other players "this is how good I am" so they can find a fair match.

Right now the score system works pretty well, but there are some tricks people can pull and some weird situations where the math gets confused. Here are 8 ways to make it smarter.

---

## 1. Ask new players "How sure are you?" — not just "What level are you?"

**The problem:** When someone new joins, we ask "What's your level?" and they pick a number. But a lot of people honestly have no clue. One real player said *"I have no clue on my rating."* If we pretend they know, the score starts wrong and messes up everyone they play.

**The fix:** Ask people *how confident they are* about their level. Three choices:
- "I have proof" (they show a real tennis card) → we trust them a lot.
- "I picked a number" → we trust them a little.
- "I have no idea" → they answer fun questions like "how long do your rallies last?" and we guess for them.

For people who are unsure, the score moves **faster** at first — kind of like a wobbly bike with training wheels. The more matches they play, the more confident the system gets, and the score stops wobbling.

---

## 2. Let people search with fuzzy levels, not just exact ones

**The problem:** Players don't say "I'm a 3.5." They say weird stuff like *"3.5-low 4.0"* or *"3.5ish"* or *"maybe a 2.5 to 3.0."* If the app forces them to pick exactly 3.5 or exactly 4.0, it feels wrong.

**The fix:** Inside the computer, keep the exact score (like 3.62). On the screen, show fuzzy labels like "3.5-high" or "between 3.5 and 4.0." Let people search the same fuzzy way. The math stays clean; the labels just feel more human.

---

## 3. Reward people for actually showing up

**The problem:** Right now, when two players say "yeah we played, here's the score," we just believe them and update their rating. But what if they're lying? What if they played in their head? Also — a lot of people sneak off the app to text on WhatsApp, which means we never know if the match really happened.

**The fix:** A match counts **more** if there's proof. Like collecting gold stars:
- Both players checked in at the court? → Full gold star (rating changes a lot).
- Both said yes but no check-in? → Most of a star.
- They confirmed it three days late? → Half a star.
- Someone got hurt and quit? → Less than half a star.

It's like turning in homework: complete homework gets full credit, sloppy homework gets less.

---

## 4. Catch "sandbaggers" — people who pretend to be worse than they are

**The problem:** Some players lie and say they're a low level so they can play against weaker people and always win. It's like a 12-year-old joining the 7-year-old soccer team. Real players HATE this — it's the #1 thing they complain about.

**The fix:** After every match, the app asks one tiny question: *"Would you play this person again?"* If lots of people say "NO, that person was way too good for me," the app gets suspicious.

Important rule: **don't punish them, just re-check them.** The app says "huh, your level seems off — let's measure again." Their score goes back into "wobbly" mode (like #1) until the system figures out their real level. No yelling, no shaming — the math just quietly corrects itself.

This works better than punishing because sandbaggers are sneaky — if you punish them, they learn to hide better. If you just re-measure them, there's nothing to hide from.

---

## 7. Make sure people play different opponents, not the same 3 friends

**The problem:** If Alice, Bob, and Carol just play each other over and over, the scores can spin around in circles. Alice beats Bob, Bob beats Carol, Carol beats Alice... and the scores just keep wobbling forever without ever settling.

**The fix:** The app gently rewards you for playing **lots of different people**. If your last 20 matches are against 3 people, your matches count for less. If your last 20 matches are against 10+ different people, they count fully. This encourages everyone to mix it up, and the scores become more accurate.

---

## 8. Show people what's about to happen BEFORE they play

**The problem:** When you swipe to match with someone, you have no idea if you'll gain 30 points or lose 30. It's a surprise.

**The fix:** On every match card, show:
- "You have about a **60% chance to win**"
- "If you win: **+18**. If you lose: **−22**."
- For new players, show a wider range: "+15 to +25" — because the system is still figuring them out.

This way people *understand* what they're choosing. It also makes the "wobbly" badge from #1 visible — new players literally see a bigger range, which helps everyone trust the system.

---

## What we're NOT changing

- **The score is still fair.** Whatever points one player gains, the other player loses. No magic free points.
- **The math is still fast.** Every match updates instantly — no waiting.
- **The basic shape of the math stays the same.** We're adding side rules, not throwing it out and starting over.

---

## What order to build it

1. **First (easy):** Add the "confidence" idea, the gold-star match weights, and soften the strong-vs-weak penalty. None of this needs new screens.
2. **Second (needs screens):** The "I have no clue" onboarding lane. Separate singles/doubles scores. Fuzzy level labels.
3. **Third (needs data first):** The "would you play again?" sandbagger detector. The "play more different people" rule.
4. **Most important rule:** Don't ship ANY of this until enough people are actually using the app in one neighborhood. A perfect score system in a ghost town is still a ghost town.
