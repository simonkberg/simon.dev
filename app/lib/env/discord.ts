import z from "zod";

import { defineEnv } from "./define";

export const discordEnv = defineEnv(
  {
    DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
    DISCORD_GUILD_ID: z.string().min(1, "DISCORD_GUILD_ID is required"),
    DISCORD_CHANNEL_ID: z.string().min(1, "DISCORD_CHANNEL_ID is required"),
  },
  {
    DISCORD_BOT_TOKEN: process.env["DISCORD_BOT_TOKEN"],
    DISCORD_GUILD_ID: process.env["DISCORD_GUILD_ID"],
    DISCORD_CHANNEL_ID: process.env["DISCORD_CHANNEL_ID"],
  },
);
