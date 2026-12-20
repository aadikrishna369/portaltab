# PortalTab (2-Window Edition) — Cross-Window Physics Handoff

Pure Vanilla HTML / CSS / JS. No libraries, no physics engines.

## Run / Setup
1. Open `index.html` (or the deployed link) in a browser window — the ball spawns automatically.
2. Open the **same URL** in a second window (same browser & origin; BroadcastChannel is same-origin).
3. Place the windows **side-by-side** (left/right). The facing edges glow when linked.
4. Flick the ball, or drag in empty space to launch it (the dashed line shows direction/speed). `R` or the button respawns the ball.
5. Close one window: its edge turns into a solid wall within ~1.5 s.

Deploy: push the folder to GitHub and import it on Vercel (static site, no build step).

> Screenshots / screen recording: _add here_

## Features
- BroadcastChannel peer discovery + HUD (window ID, link status, peers, portals, ball location)
- `requestAnimationFrame` loop with delta-time physics (frame-rate independent)
- Click-and-flick + aim-launch
- Local → shared screen coordinates using `screenX/screenY + (outerHeight − innerHeight)`
- Horizontal portal handoff preserving vertical position, velocity & angle; ghost preview for a seamless crossing
- Heartbeat (400 ms) with 1.5 s timeout; clean `beforeunload`/`pagehide` teardown

## Question 01 — Exact values sent on handoff
When the ball center crosses the portal edge, `handoff()` sends:
```js
{ type:'handoff', from:<senderId>, to:<peerId>, hid:<uuid>,
  ball:{ gx, gy, vx, vy } }
```
- `gx = myBounds.x + ball.x`, `gy = myBounds.y + ball.y` → **global screen coordinates**
- `vx, vy` → velocity in px/s (unchanged, so speed & angle are preserved)

If Window B is lower than A, the receiver does **not** reuse A's local `y`. It computes
`y = gy − B.y` where `B.y = screenY + (outerHeight − innerHeight)`. Example: A.y = 100, ball.y = 300 → gy = 400.
If B.y = 160, the ball appears at y = 240 in B — the same physical screen height, so it lines up.

## Question 02 — Frame of handoff & no duplicates
In `step()` each frame: after moving the ball, if its x passes the edge (`x < 0` or `x > width`) **and** its y lies inside the peer's vertical range, `handoff()` runs.
Duplicates are prevented by:
1. Setting `ball = null` *before* posting, so the sender can never send again.
2. The message is targeted (`to`) at one peer, and the receiver ignores any `hid` it has already seen.
3. A 250 ms portal lock on the receiver, and the ball arrives moving *inward*, so it can't instantly trigger the opposite edge.
While the ball is straddling the edge, only a visual `ghost` is broadcast (not ownership), giving a seamless crossing.
