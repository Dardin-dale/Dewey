#!/usr/bin/env node
/**
 * Register Discord commands for the active bot (BOT=dewey|marian).
 */
import { loadBotEnv } from './bots';
import { registerCommands } from './discord/commands';

const profile = loadBotEnv();

const appId = process.env.DISCORD_APP_ID;
const token = process.env.DISCORD_BOT_SECRET_TOKEN;
const guildId = process.env.DISCORD_SERVER_ID;

if (!appId || !token) {
  console.error(`Error: DISCORD_APP_ID and DISCORD_BOT_SECRET_TOKEN must be set for ${profile.name}`);
  process.exit(1);
}

console.log(`Registering Discord commands for ${profile.name} (BOT=${profile.id})...`);
console.log(`App ID: ${appId}`);
console.log(`Guild ID: ${guildId || 'Global (no guild specified)'}\n`);

registerCommands(profile, appId, token, guildId)
  .then(() => {
    console.log('\n✅ Commands registered successfully!');
    if (guildId) {
      console.log('Commands should be available immediately in your Discord server.');
    } else {
      console.log('Global commands may take up to 1 hour to appear in Discord.');
      console.log('For instant registration during development, set DISCORD_SERVER_ID.');
    }
  })
  .catch((error) => {
    console.error('\n❌ Error registering commands:', error);
    process.exit(1);
  });
