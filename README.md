# simon.dev

My personal website built with Next.js 16.

## Features

- Real-time chat powered by Discord
- AI-powered chat bot (simon-bot) using Claude
- Coding stats from WakaTime
- Recently played music from Last.fm
- Listening statistics (top tracks, artists, albums) from Last.fm
- Server-Sent Events for live updates

## Development

Requirements:

- pnpm, which installs the Node version in package.json
- Go 1.24 or newer, for the Go route handler

```bash
# Install pnpm if not already installed
curl -fsSL https://get.pnpm.io/install.sh | sh -

# Install dependencies
pnpm install

# Start development server
pnpm dev

# Run tests
pnpm test

# Lint and format (Oxlint + Oxfmt)
pnpm lint

# Auto-fix lint and formatting issues
pnpm lint:fix
```

## Environment Variables

Create a `.env.local` file with:

```
SESSION_SECRET=your-secret-key
DISCORD_BOT_TOKEN=your-bot-token
DISCORD_GUILD_ID=your-guild-id
DISCORD_CHANNEL_ID=your-channel-id
LAST_FM_API_KEY=your-lastfm-api-key
ANTHROPIC_API_KEY=your-anthropic-api-key
TURSO_DATABASE_URL=libsql://your-db.turso.io
TURSO_AUTH_TOKEN=your-turso-token
```

For local development, `turso dev` serves the same HTTP API on
`http://127.0.0.1:8080` and ignores the token.

## Deployment

The site is containerized and deployed to Railway:

```bash
# Build Docker image
docker build -t simon.dev .

# Run locally
docker run -p 3000:3000 simon.dev
```

## License

MIT
