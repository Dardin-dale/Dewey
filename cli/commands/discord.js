'use strict';
/**
 * Discord setup helpers, adapted from gatekeeper's cli/commands/discord.js.
 * Everything here is per-bot: the active BotProfile decides which Discord
 * application and which CloudFormation stack we are talking about.
 */
const chalk = require('chalk');

// Permission bits from https://discord.com/developers/docs/topics/permissions
// Named so the grant is auditable; the integer is derived, never hand-typed.
const PERMISSION_FLAGS = {
  VIEW_CHANNEL: 1n << 10n,             // see the channel at all
  SEND_MESSAGES: 1n << 11n,            // reply to commands; poll messages
  EMBED_LINKS: 1n << 14n,              // book cards are embeds
  READ_MESSAGE_HISTORY: 1n << 16n,     // read the target of "Generate Synopses"
  USE_APPLICATION_COMMANDS: 1n << 31n, // slash and message commands
  CREATE_PUBLIC_THREADS: 1n << 35n,    // synopses threads under polls/batches
  SEND_MESSAGES_IN_THREADS: 1n << 38n, // post the synopses into those threads
};

function permissionsInteger(names = Object.keys(PERMISSION_FLAGS)) {
  return names.reduce((acc, n) => acc | PERMISSION_FLAGS[n], 0n);
}

function requireEnv(name, profile) {
  const value = process.env[name];
  if (!value || /your_|paste_|marian_app|FILL-ME/.test(value)) {
    const file = profile.id === 'dewey' ? '.env' : `.env.${profile.id}`;
    throw new Error(`${name} is not set for ${profile.name}. Fill it in ${file}.`);
  }
  return value;
}

/**
 * Print the OAuth2 install URL for this bot's app. Use it for the first
 * install AND to widen permissions later: same link, same flow.
 */
function inviteUrl(profile) {
  const appId = requireEnv('DISCORD_APP_ID', profile);
  const perms = permissionsInteger();
  const url =
    `https://discord.com/oauth2/authorize?client_id=${appId}` +
    `&scope=bot+applications.commands&permissions=${perms}`;

  console.log(chalk.bold(`Invite URL for ${profile.name} (app ${appId}):\n`));
  console.log(`  ${chalk.cyan(url)}\n`);
  console.log(`Permissions (${perms}):`);
  for (const [name, bit] of Object.entries(PERMISSION_FLAGS)) {
    console.log(`  ${name.padEnd(26)} 1 << ${String(bit.toString(2).length - 1).padStart(2)}  = ${bit}`);
  }
  console.log(`
Open it, pick the server, Authorize. Already added? Re-running the same link is
how you GRANT NEW PERMISSIONS; Discord has no "request more permissions" flow.
It will not kick the bot, change its token, or re-register commands.
${profile.id === 'marian' ? '\nReplacing Dewey in a server? Kick Dewey first so the identical slash command\nnames don\'t both show up in the picker.\n' : ''}`);
}

async function discordGet(path, auth) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: auth },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error(`${path} -> ${response.status} ${await response.text()}`);
  }
  return response.json();
}

/**
 * Verify the credentials in this bot's env file belong together: the token
 * is valid, it belongs to DISCORD_APP_ID, and the public key matches.
 * Read-only; makes two GET requests to Discord.
 */
async function checkCredentials(profile) {
  const appId = requireEnv('DISCORD_APP_ID', profile);
  const token = requireEnv('DISCORD_BOT_SECRET_TOKEN', profile);
  const publicKey = requireEnv('DISCORD_BOT_PUBLIC_KEY', profile);

  console.log(chalk.bold(`Checking Discord credentials for ${profile.name}...\n`));
  const me = await discordGet('/users/@me', `Bot ${token}`);
  console.log(`  ${chalk.green('✓')} token is valid: bot user ${chalk.cyan(me.username)} (${me.id})`);

  const app = await discordGet('/applications/@me', `Bot ${token}`);
  const problems = [];
  if (app.id !== appId) problems.push(`DISCORD_APP_ID is ${appId} but the token belongs to app ${app.id} (${app.name})`);
  else console.log(`  ${chalk.green('✓')} token belongs to app ${chalk.cyan(app.name)} (${app.id})`);
  if (app.verify_key !== publicKey) problems.push('DISCORD_BOT_PUBLIC_KEY does not match the application; copy it from General Information');
  else console.log(`  ${chalk.green('✓')} public key matches`);

  const endpoint = app.interactions_endpoint_url;
  console.log(`  ${endpoint ? chalk.green('✓') : chalk.yellow('○')} interactions endpoint: ${endpoint || chalk.gray('not set yet (run `cli endpoint` after deploy)')}`);

  const guildId = process.env.DISCORD_SERVER_ID;
  if (guildId) {
    try {
      const guild = await discordGet(`/guilds/${guildId}`, `Bot ${token}`);
      console.log(`  ${chalk.green('✓')} bot is in server ${chalk.cyan(guild.name)} (${guildId})`);
    } catch (error) {
      console.log(`  ${chalk.yellow('○')} bot is not in server ${guildId} yet (run \`cli invite\`)`);
    }
  }

  if (problems.length) {
    console.log();
    for (const p of problems) console.log(`  ${chalk.red('✗')} ${p}`);
    process.exitCode = 1;
  }
  console.log();
}

/**
 * Read the deployed stack's interactions URL and compare it with what
 * Discord has on file for this app.
 */
async function endpoint(profile) {
  const { CloudFormationClient, DescribeStacksCommand } = require('@aws-sdk/client-cloudformation');
  const region = process.env.AWS_REGION || 'us-west-2';
  const cfn = new CloudFormationClient({ region });

  let outputs;
  try {
    const result = await cfn.send(new DescribeStacksCommand({ StackName: profile.stackName }));
    outputs = result.Stacks?.[0]?.Outputs || [];
  } catch (error) {
    throw new Error(`Could not read ${profile.stackName} in ${region}: ${error.message}. Deployed yet?`);
  }
  const url = outputs.find((o) => o.OutputKey === 'DiscordInteractionsUrl')?.OutputValue;
  if (!url) throw new Error(`${profile.stackName} has no DiscordInteractionsUrl output`);

  console.log(chalk.bold(`${profile.name} (${profile.stackName}, ${region})\n`));
  console.log(`  Interactions URL: ${chalk.cyan(url)}\n`);

  try {
    const token = requireEnv('DISCORD_BOT_SECRET_TOKEN', profile);
    const app = await discordGet('/applications/@me', `Bot ${token}`);
    const current = app.interactions_endpoint_url;
    if (current === url) {
      console.log(`  ${chalk.green('✓')} Discord already points at this URL.\n`);
    } else {
      console.log(`  ${chalk.yellow('○')} Discord currently has: ${current || chalk.gray('(none)')}`);
      console.log(`\nPaste the URL above into Developer Portal → ${app.name} → General Information →`);
      console.log('Interactions Endpoint URL, then Save. Discord verifies it with a PING immediately.\n');
    }
  } catch (error) {
    console.log(chalk.gray(`  (could not compare with Discord: ${error.message})\n`));
  }
}

module.exports = { inviteUrl, checkCredentials, endpoint, permissionsInteger, PERMISSION_FLAGS };
