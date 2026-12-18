# Strangr — random anonymous chat

A small, fast website for chatting one-to-one with a random stranger. Nobody signs up and nothing is stored.

## Run it

```bash
npm install
npm start          # http://localhost:3000   (set PORT to change)
```

## Features
- Instant random 1-to-1 matching. The person who has waited longest gets matched first.
- **Next** button to skip. It asks "Sure?" once so you don't skip by accident. **Esc** also skips.
- After you skip someone, you won't be matched with them again unless nobody else is online.
- Typing indicator, live count of users online, photo sharing (photos are shrunk in the browser before sending).
- Reconnects on its own if the connection drops. The tab title shows unread messages.
- Works well on phones: full-screen layout, safe areas, and can be installed as an app.
- Protection against abuse: rate limit (8 messages per 4 s), 1000-character limit, image type and size checks, removal of dead connections.

## Deploy
You can deploy it to any host that runs Node and supports WebSockets, such as Render, Railway, Fly.io or a VPS behind nginx. Use HTTPS so that it uses `wss://`.
The server holds everyone in memory, so run **one** instance. One instance can handle thousands of users at once.
