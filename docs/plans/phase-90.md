# Phase 90 — The live site lets its database sleep (21 Dec 2026)

The hosted database (Neon, Free plan) stopped answering and nobody could sign in. Whether its monthly allowance ran out
is to be confirmed on Neon's page. What the app did that could use it up for nothing:

- A refresh or look-up cut off half way stayed "running" for ever, and an open page asked about it every 1.5 s (refresh)
  or 4 s (look-up) without end. A run silent for 5 minutes is now closed as cut off, and the page stops.
- Both kept asking in a tab nobody was looking at, and after a sign-out. They no longer do.
- The once-a-minute price-refresh timer was already set off on Vercel; it now cannot run there whatever the setting.
