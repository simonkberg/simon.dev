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

- [Bun](https://bun.com), in the version package.json pins

```bash
# Install Bun if not already installed
curl -fsSL https://bun.com/install | bash

# Install dependencies
bun install

# Start development server
bun dev

# Run tests
bun run test

# Lint and format (bun check, bun lint and bun fmt)
bun lint

# Auto-fix lint and formatting issues
bun lint:fix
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
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres
```

For local development, `docker run -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:18`
serves that database. The app makes its tables when it starts.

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
